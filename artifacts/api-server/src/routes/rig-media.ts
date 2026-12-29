import { REVIEWERS, WATCHERS, canRead, deleteStored, references, uploadOrigin } from "../lib/stored-files";
import { rigDriveClient, SharedDriveUnavailable } from "../lib/rig-media";
import { CheckRigDriveAccessBody, CheckRigDriveAccessResponse, type RigCityAccess } from "@workspace/api-zod";
import { Router, type IRouter, type Request, type Response } from "express";
import { and, count, sql, desc, eq, gte, ilike, inArray, isNotNull, lte, or, type SQL } from "drizzle-orm";
import { db, rigMediaTable, usersTable, type RigMediaRow } from "@workspace/db";
import { GetMyRigHistoryQueryParams, CreateRigMediaBody, RejectRigMediaBody, RequestRigMediaUploadUrlBody } from "@workspace/api-zod";
import { HttpError, getMe, getStaff, intParam, logActivity, parseBody } from "../lib/http";
import { ObjectStorageService } from "../lib/objectStorage";
import { checkRetention, publishCopy, queueRemoval } from "../lib/upload-quota";
import { watchRigUploads } from "../lib/rig-events";
import { sendObject } from "./storage";
import {
  checkFolder, InvalidRigFolder, RIG_DRIVE_ROOT,
  rigTargets, MAX_PHOTO_BYTES, MAX_VIDEO_BYTES, MEDIA_ORDER, MEDIA_TYPES, RIG_CITIES,
  PENALTY_PER_ITEM, PENALTY_START_DAY, dayBefore, fileProblem, itemsForDay, matchRigCity, rigDayEnd, rigDayFor, sentTypes, mediaDef, normalizeIc, rejectCleanup, resetStuckSaving, saveApproved,
} from "../lib/rig-media";

const router: IRouter = Router();
const storage = new ObjectStorageService();

function requireProductionFo(req: Request) {
  const me = getMe(req);
  if (me.role !== "fo" || me.stage !== "production") throw new HttpError(403, "Rig media is for Production FOs");
  return me;
}
function requireReviewer(req: Request) {
  const me = getMe(req);
  if (!REVIEWERS.includes(me.role) && !(WATCHERS.includes(me.role) && req.method === "GET")) throw new HttpError(403, "Only QA and admins can review rig media");
  return me;
}

function toItem(r: RigMediaRow) {
  const def = mediaDef(r.mediaType);
  return {
    id: r.id, foName: r.foName, city: r.city, shift: r.shift as "day" | "night", icNumber: r.icNumber, icName: r.icName,
    mediaType: r.mediaType, mediaLabel: def?.label ?? r.mediaType, kind: (def?.kind ?? "video") as "video" | "photo",
    dateFolder: r.dateFolder, fileName: r.fileName, contentType: r.contentType, fileSize: r.fileSize,
    status: r.status as "pending" | "saving" | "approved" | "rejected" | "expired",
    reviewNote: r.reviewNote, reviewedByName: r.reviewedByName, reviewedAt: r.reviewedAt?.toISOString() ?? null,
    driveLink: r.driveLink, driveError: r.driveError, hasFile: !!r.objectPath, createdAt: r.createdAt.toISOString(),
  };
}

// Use the People directory, not the name history of previous uploads.
const cleanName = (name: string) => name.replace(/\s+/g, " ").trim();
const nameKey = (name: string) => cleanName(name).toLowerCase();

// The same supervisors cover all rig cities. Keep the registered spelling for Drive.
async function activeSupervisorNames() {
  const rows = await db.selectDistinct({ name: usersTable.name }).from(usersTable)
    .where(and(eq(usersTable.role, "supervisor"), eq(usersTable.status, "active")));
  const names = rows.map(({ name }) => name.replace(/[\\/]/g, " ").replace(/\s+/g, " ").trim()).filter(Boolean);
  const unique = new Map<string, string>();
  for (const name of names.sort((a, b) => a.localeCompare(b))) {
    if (!unique.has(nameKey(name))) unique.set(nameKey(name), name);
  }
  return [...unique.values()];
}

async function requireSupervisorName(value: string) {
  const name = (await activeSupervisorNames()).find(n => nameKey(n) === nameKey(value));
  if (!name) throw new HttpError(400, "Select an active supervisor from the IC name list. Refresh the page if the list changed.");
  return name;
}

const str = (v: unknown) => (typeof v === "string" ? v : "");

router.get("/rig-media/config", async (req, res) => {
  const me = getMe(req);
  if (!(me.role === "fo" && me.stage === "production") && !REVIEWERS.includes(me.role) && !WATCHERS.includes(me.role)) throw new HttpError(403, "Rig media is for Production FOs");
  const supervisors = await activeSupervisorNames();
  const icNames: Record<string, string[]> = Object.fromEntries(Object.keys(RIG_CITIES).map(c => [c, [...supervisors]]));
  if (me.role !== "fo") {
    // Staff can still filter old submissions by the names saved at the time.
    const used = await db.selectDistinct({ city: rigMediaTable.city, icName: rigMediaTable.icName }).from(rigMediaTable).where(isNotNull(rigMediaTable.icName));
    // Choose one spelling across cities, prioritizing active supervisors.
    const labels = new Map(supervisors.map(name => [nameKey(name), name]));
    for (const { city, icName } of used.sort((a, b) => (a.icName ?? "").localeCompare(b.icName ?? ""))) {
      if (!icName || !Object.hasOwn(icNames, city)) continue;
      const key = nameKey(icName);
      if (!key) continue;
      const label = labels.get(key) ?? cleanName(icName);
      labels.set(key, label);
      if (!icNames[city].includes(label)) icNames[city].push(label);
    }
  }
  res.set("Cache-Control", "private, no-store");
  const t = await rigTargets();
  res.json({
    cities: Object.entries(t.cities).map(([name, id]) => ({ name, driveFolderUrl: `https://drive.google.com/drive/folders/${id}` })),
    driveRootUrl: `https://drive.google.com/drive/folders/${t.rootId}`,
    bangaloreIcNames: supervisors,
    icNames,
    mediaTypes: MEDIA_TYPES,
    maxVideoBytes: MAX_VIDEO_BYTES,
    maxPhotoBytes: MAX_PHOTO_BYTES,
    sheetUrl: `https://docs.google.com/spreadsheets/d/${t.sheetId}/edit`,
    defaultCity: matchRigCity(me.city),
  });
});

async function checkCityFolders(drive: Awaited<ReturnType<typeof rigDriveClient>>) {
  const cities = Object.entries(RIG_CITIES);
  const results: RigCityAccess[] = [];
  const batchSize = 3;
  for (let i = 0; i < cities.length; i += batchSize) {
    const batch = cities.slice(i, i + batchSize);
    results.push(...await Promise.all(batch.map(async ([city, id]): Promise<RigCityAccess> => {
      try {
        await checkFolder(id, RIG_DRIVE_ROOT, drive);
        return { city, status: "writable" };
      } catch (err) {
        if (err instanceof SharedDriveUnavailable) return { city, status: "reconnect" };
        if (err instanceof InvalidRigFolder) return { city, status: "denied" };
        return { city, status: "unavailable" };
      }
    })));
  }
  return results;
}

router.post("/rig-media/check-access", async (req, res): Promise<void> => {
  requireReviewer(req);
  const { city, allCities } = parseBody(CheckRigDriveAccessBody, req.body);
  if (allCities && city !== undefined) throw new HttpError(400, "Choose one city or all cities, not both");
  if (city !== undefined && !Object.hasOwn(RIG_CITIES, city)) throw new HttpError(400, "Unknown rig city");

  let checkingCity = false;
  let results: RigCityAccess[] | undefined;
  try {
    const drive = await rigDriveClient();
    await checkFolder(RIG_DRIVE_ROOT, undefined, drive);
    if (city) {
      checkingCity = true;
      await checkFolder(RIG_CITIES[city], RIG_DRIVE_ROOT, drive);
    } else if (allCities) {
      results = await checkCityFolders(drive);
    }
  } catch (err) {
    if (err instanceof SharedDriveUnavailable) {
      throw new HttpError(403, "Ask an admin to reconnect the shared Drive account and check again.");
    }
    if (err instanceof InvalidRigFolder) {
      const folder = checkingCity ? `${city} folder` : "company folder";
      const location = checkingCity ? " inside the company folder" : "";
      throw new HttpError(403, `Cannot add files to the ${folder}. Ask the owner to confirm the folder exists${location} and give the shared account Editor access.`);
    }
    throw new HttpError(502, "Could not reach Google Drive to verify access. Try again later.");
  }
  res.set("Cache-Control", "private, no-store");
  res.json(CheckRigDriveAccessResponse.parse({ city: city ?? null, results }));
});

router.get("/rig-media/events", (req, res) => {
  watchRigUploads(res, requireReviewer(req).id);
});

router.post("/rig-media/upload-url", async (req, res): Promise<void> => {
  const me = requireProductionFo(req);
  const body = parseBody(RequestRigMediaUploadUrlBody, req.body);
  const problem = fileProblem(body.mediaType, body.name, body.contentType, body.size);
  if (problem) throw new HttpError(400, problem);
  await requireSupervisorName(body.icName);
  // Older clients do not supply a target until registration.
  const target = body.city !== undefined || body.icNumber !== undefined
    ? readTarget(body.city ?? "", "day", body.icNumber ?? "") : undefined;
  await db.transaction(tx => checkRetention(tx, me.id, body.size, target && {
    kind: "rig", city: target.city, icNumber: target.icNumber, dateFolder: rigDayFor(new Date()),
  }));
  res.set("Cache-Control", "private, no-store");
  res.json(await storage.startTransfer("rig", me.id, body.contentType, body.size, uploadOrigin(req.get("origin"))));
});

/** One IC's uploads in one rig day (9 AM to 9 AM), both shifts. */
async function dayRows(city: string, icNumber: string, rigDay: string) {
  return db.select().from(rigMediaTable)
    .where(and(eq(rigMediaTable.city, city), eq(rigMediaTable.icNumber, icNumber), eq(rigMediaTable.dateFolder, rigDay)))
    .orderBy(desc(rigMediaTable.createdAt)).limit(200);
}

/** Missing item labels and penalty for one IC's rig day. */
export function dayResult(rows: Pick<RigMediaRow, "mediaType" | "status">[], rigDay: string) {
  const sent = sentTypes(rows);
  const need = itemsForDay(rigDay);
  const missing = need.filter((k) => !sent.has(k));
  return { sent: need.length - missing.length, missing: missing.map((k) => mediaDef(k)?.label ?? k), penalty: missing.length * PENALTY_PER_ITEM };
}

function readTarget(cityRaw: string, shiftRaw: string, icRaw: string) {
  const city = matchRigCity(cityRaw);
  if (!city) throw new HttpError(400, "Pick your city");
  if (shiftRaw !== "day" && shiftRaw !== "night") throw new HttpError(400, "Pick your shift");
  const icNumber = normalizeIc(icRaw);
  if (!icNumber) throw new HttpError(400, "Enter a valid rig IC number, like 121 or IC-121");
  return { city, shift: shiftRaw, icNumber };
}

router.get("/rig-media/status", async (req, res): Promise<void> => {
  requireProductionFo(req);
  const t = readTarget(str(req.query.city), str(req.query.shift), str(req.query.icNumber));
  const rigDay = rigDayFor(new Date());
  const rows = await dayRows(t.city, t.icNumber, rigDay);
  const prevDay = dayBefore(rigDay);
  const prevRows = await dayRows(t.city, t.icNumber, prevDay);
  res.json({
    icNumber: t.icNumber, items: rows.map(toItem), rigDay, closesAt: rigDayEnd(rigDay).toISOString(), penaltyPerItem: PENALTY_PER_ITEM,
    previous: prevRows.length && prevDay >= PENALTY_START_DAY ? { rigDay: prevDay, ...dayResult(prevRows, prevDay) } : null,
  });
});

// History is read-only and uploader-specific, even when two FOs shared an IC.
router.get("/rig-media/history", async (req, res): Promise<void> => {
  const me = requireProductionFo(req);
  const parsed = GetMyRigHistoryQueryParams.safeParse(req.query);
  if (!parsed.success) throw new HttpError(400, "Invalid history filters");
  const { date, offset = 0 } = parsed.data;
  if (offset > 2147483647 || (date && (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0,10) !== date))) {
    throw new HttpError(400, "Invalid history date or page");
  }
  const rows = await db.select().from(rigMediaTable).where(and(
    eq(rigMediaTable.userId, me.id), date ? eq(rigMediaTable.dateFolder, date) : undefined,
  )).orderBy(desc(rigMediaTable.createdAt), desc(rigMediaTable.id)).limit(31).offset(offset);
  res.set("Cache-Control", "private, no-store");
  res.json({ items: rows.slice(0, 30).map(toItem), hasMore: rows.length > 30 });
});

/** "My rigs today": every IC this FO uploaded for in the current rig day, with all uploads for each (any FO). **Why:** the user asked FOs to see each rig and its item status (December 2026). */
router.get("/rig-media/mine", async (req, res): Promise<void> => {
  const me = requireProductionFo(req);
  const rigDay = rigDayFor(new Date());
  const mine = await db.select({ city: rigMediaTable.city, icNumber: rigMediaTable.icNumber }).from(rigMediaTable)
    .where(and(eq(rigMediaTable.userId, me.id), eq(rigMediaTable.dateFolder, rigDay)));
  const keys = [...new Map(mine.map((m) => [`${m.city}|${m.icNumber}`, m])).values()];
  const rigs = await Promise.all(keys.map(async (k) => {
    const rows = await dayRows(k.city, k.icNumber, rigDay);
    return {
      city: k.city, icNumber: k.icNumber, icName: rows.find((r) => r.icName)?.icName ?? null,
      shift: rows[0].shift as "day" | "night", lastAt: rows[0].createdAt.toISOString(), items: rows.map(toItem),
    };
  }));
  res.json({ rigDay, rigs: rigs.sort((a, b) => b.lastAt.localeCompare(a.lastAt)) });
});

router.post("/rig-media", async (req, res): Promise<void> => {
  const me = requireProductionFo(req);
  const body = parseBody(CreateRigMediaBody, req.body);
  const t = readTarget(body.city, body.shift, body.icNumber);
  const def = mediaDef(body.mediaType);
  if (!def) throw new HttpError(400, "Unknown media item");
  const now = new Date();
  const rigDay = rigDayFor(now);
  const [icName, rows] = await Promise.all([requireSupervisorName(body.icName), dayRows(t.city, t.icNumber, rigDay)]);
  const idx = MEDIA_ORDER.indexOf(def.key);
  if (idx > 0) {
    const prev = MEDIA_ORDER[idx - 1];
    if (!rows.some((r) => r.mediaType === prev && r.status !== "rejected")) {
      throw new HttpError(400, `Upload ${mediaDef(prev)?.label} first, then ${def.label}.`);
    }
  }
  const duplicate = () => new HttpError(400, `${def.label} for ${t.icNumber} is already sent today (rig day until 9 AM).`);
  if (rows.some((r) => r.mediaType === def.key && r.status !== "rejected")) throw duplicate();

  const problem = fileProblem(body.mediaType, body.fileName, body.contentType, 0);
  if (problem) throw new HttpError(400, problem);
  const { objectPath, size } = await storage.consumeUpload(body.objectPath, "rig", me.id, body.contentType,
    def.kind === "video" ? MAX_VIDEO_BYTES : MAX_PHOTO_BYTES);

  const row = await db.transaction(async tx => {
    await checkRetention(tx, me.id, size, { kind: "rig", dateFolder: rigDay, city: t.city, icNumber: t.icNumber });
    await publishCopy(tx, objectPath, me.id);
    const [saved] = await tx.insert(rigMediaTable).values({
      userId: me.id, foName: me.name, city: t.city, shift: t.shift, icNumber: t.icNumber, icName: icName || null,
      mediaType: def.key, dateFolder: rigDay, fileName: body.fileName.slice(0, 200),
      contentType: body.contentType || "application/octet-stream", fileSize: size, objectPath, createdAt: now,
    }).onConflictDoNothing().returning();
    if (!saved) throw duplicate();
    return saved;
  }).catch(async err => {
    await deleteStored(objectPath);
    // A registration failure after consumption requires fresh bytes. A 429
    // before consumption leaves the incoming path usable for manual retry.
    if (err instanceof HttpError && err.status === 429) throw new HttpError(410, err.message);
    if (err instanceof HttpError) throw err;
    req.log.error({ err }, "Could not register rig upload");
    throw new HttpError(410, "Could not register this file. Check your checklist before retrying the upload.");
  });
  res.status(201).json(toItem(row));
});

router.get("/rig-media", async (req, res): Promise<void> => {
  requireReviewer(req);
  await resetStuckSaving().catch((err) => req.log.error({ err }, "Could not reset stuck rig media"));
  const city = matchRigCity(str(req.query.city));
  const date = /^\d{4}-\d{2}-\d{2}$/.test(str(req.query.date)) ? str(req.query.date) : null;
  const status = str(req.query.status) || "pending";
  const search = str(req.query.search).trim();
  const base: SQL[] = [];
  if (city) base.push(eq(rigMediaTable.city, city));
  if (date) base.push(eq(rigMediaTable.dateFolder, date));
  const icName = str(req.query.icName).trim();
  if (icName) base.push(sql`lower(trim(regexp_replace(${rigMediaTable.icName}, '[[:space:]]+', ' ', 'g'))) = ${nameKey(icName)}`);
  if (search) {
    const ic = normalizeIc(search);
    base.push(or(ilike(rigMediaTable.foName, `%${search}%`), ilike(rigMediaTable.icNumber, `%${ic || search}%`), ilike(rigMediaTable.icName, `%${search}%`))!);
  }
  const offset = Number(str(req.query.offset) || 0);
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > 2147483647) throw new HttpError(400, "Invalid review page");
  const table = rigMediaTable;
  const matches = status === "all" ? undefined : status === "pending"
    ? inArray(table.status, ["pending", "saving"]) : eq(table.status, status);
  // Count across all matching rig days, but fetch full file details only for the requested page.
  const [groups, page] = await Promise.all([
    db.select({ day: table.dateFolder, total: count(),
      pending: sql<number>`count(*) filter (where ${table.status} in ('pending','saving'))`.mapWith(Number),
      approved: sql<number>`count(*) filter (where ${table.status} = 'approved')`.mapWith(Number),
      rejected: sql<number>`count(*) filter (where ${table.status} = 'rejected')`.mapWith(Number),
      done: sql<string[]>`array_agg(distinct ${table.mediaType}) filter (where ${table.status} = 'approved')`,
    }).from(table).where(and(...base)).groupBy(table.dateFolder, table.city, table.icNumber),
    db.select().from(table).where(and(...base, matches)).orderBy(desc(table.createdAt), desc(table.id)).limit(300).offset(offset),
  ]);
  const counts = { pending: 0, approved: 0, rejected: 0, all: 0, icsDone: 0, icsTotal: groups.length };
  for (const group of groups) {
    counts.pending += group.pending;
    counts.approved += group.approved;
    counts.rejected += group.rejected;
    counts.all += group.total;
    if (itemsForDay(group.day).every(key => group.done?.includes(key))) counts.icsDone++;
  }
  res.json({ items: page.map(toItem), counts });
});

/**
 * Penalties: each IC that sent anything in a finished rig day is charged ₹250 per item not sent (or sent back and not sent again).
 * Charged to the FO who last uploaded for it. Admins and viewers only. **Why:** the user asked for this dashboard (December 2026).
 */
router.get("/rig-media/penalties", async (req, res): Promise<void> => {
  await getStaff(req, ["admin"]);
  const isDay = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v);
  const current = rigDayFor(new Date());
  let to = isDay(str(req.query.to)) ? str(req.query.to) : current;
  if (to > current) to = current;
  let from = isDay(str(req.query.from)) ? str(req.query.from) : to;
  if (from < PENALTY_START_DAY) from = PENALTY_START_DAY;
  const city = matchRigCity(str(req.query.city));
  const search = str(req.query.search).trim();
  const where: SQL[] = [gte(rigMediaTable.dateFolder, from), lte(rigMediaTable.dateFolder, to)];
  if (city) where.push(eq(rigMediaTable.city, city));
  if (search) {
    const ic = normalizeIc(search);
    where.push(or(ilike(rigMediaTable.foName, `%${search}%`), ilike(rigMediaTable.icNumber, `%${ic || search}%`), ilike(rigMediaTable.icName, `%${search}%`))!);
  }
  const rows = from > to ? [] : await db.select().from(rigMediaTable).where(and(...where)).orderBy(desc(rigMediaTable.createdAt));
  const groups = new Map<string, RigMediaRow[]>();
  for (const r of rows) {
    const k = `${r.dateFolder}|${r.city}|${r.icNumber}`;
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  const userIds = [...new Set(rows.map((r) => r.userId).filter((v): v is number => v != null))];
  const codes = new Map((userIds.length ? await db.select({ id: usersTable.id, foCode: usersTable.foCode }).from(usersTable).where(inArray(usersTable.id, userIds)) : []).map((u) => [u.id, u.foCode]));
  const days = [...groups.values()].map((g) => {
    const last = g[0];
    const open = last.dateFolder >= current;
    const r = dayResult(g, last.dateFolder);
    return {
      rigDay: last.dateFolder, city: last.city, icNumber: last.icNumber, icName: g.find((x) => x.icName)?.icName ?? null,
      foName: last.foName, foCode: last.userId != null ? codes.get(last.userId) ?? null : null, userId: last.userId,
      sent: r.sent, missing: r.missing, penalty: open ? 0 : r.penalty, open,
    };
  }).sort((a, b) => b.rigDay.localeCompare(a.rigDay) || b.penalty - a.penalty || a.icNumber.localeCompare(b.icNumber));
  const closed = days.filter((d) => !d.open);
  const fos = new Map<string, { foName: string; foCode: string | null; city: string; rigDays: number; incomplete: number; missingItems: number; penalty: number }>();
  for (const d of closed) {
    const k = d.userId != null ? `u${d.userId}` : `n${d.foName}`;
    const f = fos.get(k) ?? { foName: d.foName, foCode: d.foCode, city: d.city, rigDays: 0, incomplete: 0, missingItems: 0, penalty: 0 };
    f.rigDays++;
    if (d.missing.length) f.incomplete++;
    f.missingItems += d.missing.length;
    f.penalty += d.penalty;
    fos.set(k, f);
  }
  res.json({
    from, to, startDay: PENALTY_START_DAY, penaltyPerItem: PENALTY_PER_ITEM,
    totals: {
      icsStarted: closed.length, icsComplete: closed.filter((d) => !d.missing.length).length,
      missingItems: closed.reduce((n, d) => n + d.missing.length, 0), penalty: closed.reduce((n, d) => n + d.penalty, 0),
    },
    byFo: [...fos.values()].sort((a, b) => b.penalty - a.penalty || a.foName.localeCompare(b.foName)),
    days: days.map(({ userId: _u, ...d }) => d),
  });
});

/** Plays/opens the stored file inside the app (until it moves to Drive). */
router.get("/rig-media/:itemId/file", async (req: Request, res: Response): Promise<void> => {
  const me = getMe(req);
  const id = intParam(req, "itemId");
  const [row] = await db.select().from(rigMediaTable).where(eq(rigMediaTable.id, id));
  if (!row) throw new HttpError(404, "Not found");
  if (!REVIEWERS.includes(me.role) && !WATCHERS.includes(me.role) && row.userId !== me.id) throw new HttpError(403, "You cannot open this file");
  if (!row.objectPath) throw new HttpError(404, "This file has moved to Google Drive or was removed");
  const refs = await references(row.objectPath);
  if (!refs.media.some(r => r.id === id) || !canRead(me, refs)) throw new HttpError(404, "File not found");
  await sendObject(req, res, row.objectPath, row.fileName, false);
});

router.post("/rig-media/:itemId/approve", async (req, res): Promise<void> => {
  const me = requireReviewer(req);
  const id = intParam(req, "itemId");
  const [row] = await db.update(rigMediaTable)
    .set({ status: "saving", reviewedById: me.id, reviewedByName: me.name, reviewedAt: new Date(), savingHeartbeatAt: new Date(), reviewNote: null, driveError: null })
    .where(and(eq(rigMediaTable.id, id), eq(rigMediaTable.status, "pending")))
    .returning();
  if (!row) throw new HttpError(409, "This upload was already reviewed");
  // The copy to Drive runs inside this request so the server keeps working on it until it is done.
  // **Why:** in the background, the published app could pause or stop the server mid-copy ("Saving to Google Drive was interrupted").
  await saveApproved(row);
  const [after] = await db.select().from(rigMediaTable).where(eq(rigMediaTable.id, id));
  if (after?.status === "approved") await logActivity(me.name, "rig_media_approve", `Approved ${mediaDef(row.mediaType)?.label} for ${row.icNumber} (${row.city})`);
  res.json(toItem(after ?? row));
});

router.post("/rig-media/:itemId/reject", async (req, res): Promise<void> => {
  const me = requireReviewer(req);
  const id = intParam(req, "itemId");
  const body = parseBody(RejectRigMediaBody, req.body);
  const reason = body.reason.trim().slice(0, 300);
  if (!reason) throw new HttpError(400, "Write why it is rejected");
  const [before] = await db.select().from(rigMediaTable).where(eq(rigMediaTable.id, id));
  const row = await db.transaction(async tx => {
    const [row] = await tx.update(rigMediaTable)
      .set({ status: "rejected", reviewNote: reason, reviewedById: me.id, reviewedByName: me.name, reviewedAt: new Date(), objectPath: null, driveError: null })
      .where(and(eq(rigMediaTable.id, id), eq(rigMediaTable.status, "pending")))
      .returning();
    if (row && before?.objectPath?.startsWith("/objects/accepted/rig/"))
      await queueRemoval(tx, before.objectPath, before.userId ?? 0, before.fileSize);
    return row;
  });
  if (!row || !before) throw new HttpError(409, "This upload was already reviewed");
  await logActivity(me.name, "rig_media_reject", `Rejected ${mediaDef(row.mediaType)?.label} for ${row.icNumber} (${row.city}): ${reason}`);
  void rejectCleanup(before).catch((err) => req.log.error({ err, id }, "Rig media reject cleanup failed"));
  res.json(toItem(row));
});

export default router;
