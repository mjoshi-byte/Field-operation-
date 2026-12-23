import { Router, type IRouter, type Request, type Response } from "express";
import { and, desc, eq, gte, ilike, inArray, isNotNull, lte, or, type SQL } from "drizzle-orm";
import { db, rigMediaTable, usersTable, type RigMediaRow } from "@workspace/db";
import { CreateRigMediaBody, RejectRigMediaBody, RequestRigMediaUploadUrlBody } from "@workspace/api-zod";
import { HttpError, getMe, getStaff, intParam, logActivity, parseBody } from "../lib/http";
import { ObjectStorageService } from "../lib/objectStorage";
import { sendObject } from "./storage";
import {
  BANGALORE_IC_NAMES, rigTargets, MAX_PHOTO_BYTES, MAX_VIDEO_BYTES, MEDIA_ORDER, MEDIA_TYPES, RIG_CITIES,
  PENALTY_PER_ITEM, PENALTY_START_DAY, dayBefore, fileProblem, itemsForDay, matchRigCity, rigDayEnd, rigDayFor, sentTypes, mediaDef, normalizeIc, rejectCleanup, resetStuckSaving, saveApproved,
} from "../lib/rig-media";

const router: IRouter = Router();
const storage = new ObjectStorageService();

/** Who can check uploads. **Why:** the user chose QA; admins keep access to everything. */
const REVIEWERS = ["qa", "admin"];
/** Can look at rig media (GET only) but not approve or send back. **Why:** the user asked supervisors to check rig media and Drive (December 2026). */
const WATCHERS = ["supervisor", "viewer"];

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
    status: r.status as "pending" | "saving" | "approved" | "rejected",
    reviewNote: r.reviewNote, reviewedByName: r.reviewedByName, reviewedAt: r.reviewedAt?.toISOString() ?? null,
    driveLink: r.driveLink, driveError: r.driveError, hasFile: !!r.objectPath, createdAt: r.createdAt.toISOString(),
  };
}

/** "  mohit   kumar " → "Mohit Kumar"; no slashes, so it is a safe Drive folder name. */
const cleanIcName = (v: string) => v.replace(/[\\/]/g, " ").replace(/\s+/g, " ").trim().slice(0, 40).replace(/\b\p{L}/gu, (c) => c.toUpperCase());

const str = (v: unknown) => (typeof v === "string" ? v : "");

router.get("/rig-media/config", async (req, res) => {
  const me = getMe(req);
  if (!(me.role === "fo" && me.stage === "production") && !REVIEWERS.includes(me.role) && !WATCHERS.includes(me.role)) throw new HttpError(403, "Rig media is for Production FOs");
  const used = await db.selectDistinct({ city: rigMediaTable.city, icName: rigMediaTable.icName }).from(rigMediaTable).where(isNotNull(rigMediaTable.icName));
  const icNames: Record<string, string[]> = Object.fromEntries(Object.keys(RIG_CITIES).map((c) => [c, c === "Bangalore" ? BANGALORE_IC_NAMES : []]));
  for (const u of used) if (u.icName && u.city !== "Bangalore" && icNames[u.city] && !icNames[u.city].includes(u.icName)) icNames[u.city].push(u.icName);
  for (const c of Object.keys(icNames)) if (c !== "Bangalore") icNames[c].sort((a, b) => a.localeCompare(b));
  const t = await rigTargets();
  res.json({
    cities: Object.entries(t.cities).map(([name, id]) => ({ name, driveFolderUrl: `https://drive.google.com/drive/folders/${id}` })),
    driveRootUrl: `https://drive.google.com/drive/folders/${t.rootId}`,
    bangaloreIcNames: BANGALORE_IC_NAMES,
    icNames,
    mediaTypes: MEDIA_TYPES,
    maxVideoBytes: MAX_VIDEO_BYTES,
    maxPhotoBytes: MAX_PHOTO_BYTES,
    sheetUrl: `https://docs.google.com/spreadsheets/d/${t.sheetId}/edit`,
    defaultCity: matchRigCity(me.city),
  });
});

router.post("/rig-media/upload-url", async (req, res): Promise<void> => {
  requireProductionFo(req);
  const body = parseBody(RequestRigMediaUploadUrlBody, req.body);
  const problem = fileProblem(body.mediaType, body.name, body.contentType, body.size);
  if (problem) throw new HttpError(400, problem);
  const uploadURL = await storage.getObjectEntityUploadURL();
  res.json({ uploadURL, objectPath: storage.normalizeObjectEntityPath(uploadURL) });
});

/** One IC's uploads in one rig day (9 AM to 9 AM), both shifts. */
async function dayRows(city: string, icNumber: string, rigDay: string) {
  return db.select().from(rigMediaTable)
    .where(and(eq(rigMediaTable.city, city), eq(rigMediaTable.icNumber, icNumber), eq(rigMediaTable.dateFolder, rigDay)))
    .orderBy(desc(rigMediaTable.createdAt)).limit(200);
}

/** Missing item labels and penalty for one IC's rig day. */
function dayResult(rows: Pick<RigMediaRow, "mediaType" | "status">[], rigDay: string) {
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
  // Every city needs an IC name (Drive: City / IC name / date / IC-###). **Why:** the user asked for this layout for all cities.
  const icName = cleanIcName(body.icName ?? "");
  if (t.city === "Bangalore" ? !BANGALORE_IC_NAMES.includes(icName) : icName.length < 2) throw new HttpError(400, "Pick or type the IC name");

  const now = new Date();
  const rigDay = rigDayFor(now);
  const rows = await dayRows(t.city, t.icNumber, rigDay);
  const idx = MEDIA_ORDER.indexOf(def.key);
  if (idx > 0) {
    const prev = MEDIA_ORDER[idx - 1];
    if (!rows.some((r) => r.mediaType === prev && r.status !== "rejected")) {
      throw new HttpError(400, `Upload ${mediaDef(prev)?.label} first, then ${def.label}.`);
    }
  }
  if (rows.some((r) => r.mediaType === def.key && r.status !== "rejected")) {
    throw new HttpError(400, `${def.label} for ${t.icNumber} is already sent today (rig day until 9 AM).`);
  }

  const objectPath = storage.normalizeObjectEntityPath(body.objectPath);
  if (!objectPath.startsWith("/objects/")) throw new HttpError(400, "The file was not uploaded");
  let size = 0;
  try {
    const [meta] = await (await storage.getObjectEntityFile(objectPath)).getMetadata();
    size = Number(meta.size ?? 0);
  } catch {
    throw new HttpError(400, "The file did not finish uploading. Try again.");
  }
  const problem = fileProblem(body.mediaType, body.fileName, body.contentType, size);
  if (problem) throw new HttpError(400, problem);
  if (!size) throw new HttpError(400, "The file is empty");

  const [row] = await db.insert(rigMediaTable).values({
    userId: me.id, foName: me.name, city: t.city, shift: t.shift, icNumber: t.icNumber, icName: icName || null,
    mediaType: def.key, dateFolder: rigDay, fileName: body.fileName.slice(0, 200),
    contentType: body.contentType || "application/octet-stream", fileSize: size, objectPath, createdAt: now,
  }).returning();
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
  if (icName) base.push(eq(rigMediaTable.icName, icName));
  if (search) {
    const ic = normalizeIc(search);
    base.push(or(ilike(rigMediaTable.foName, `%${search}%`), ilike(rigMediaTable.icNumber, `%${ic || search}%`), ilike(rigMediaTable.icName, `%${search}%`))!);
  }
  const all = await db.select().from(rigMediaTable).where(base.length ? and(...base) : undefined).orderBy(desc(rigMediaTable.createdAt)).limit(2000);
  const isPending = (r: RigMediaRow) => r.status === "pending" || r.status === "saving";
  const items = all.filter((r) => status === "all" || (status === "pending" ? isPending(r) : r.status === status));
  // An IC is "done" when every item for its rig day is approved.
  const ics = new Map<string, Set<string>>();
  for (const r of all) {
    const k = `${r.dateFolder}|${r.city}|${r.icNumber}`;
    const s = ics.get(k) ?? new Set<string>();
    if (r.status === "approved") s.add(r.mediaType);
    ics.set(k, s);
  }
  res.json({
    items: items.slice(0, 300).map(toItem),
    counts: {
      pending: all.filter(isPending).length,
      approved: all.filter((r) => r.status === "approved").length,
      rejected: all.filter((r) => r.status === "rejected").length,
      all: all.length,
      icsDone: [...ics.entries()].filter(([k, s]) => itemsForDay(k.split("|")[0]).every((t) => s.has(t))).length,
      icsTotal: ics.size,
    },
  });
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
  await sendObject(req, res, row.objectPath, row.fileName, false);
});

router.post("/rig-media/:itemId/approve", async (req, res): Promise<void> => {
  const me = requireReviewer(req);
  const id = intParam(req, "itemId");
  const [row] = await db.update(rigMediaTable)
    .set({ status: "saving", reviewedById: me.id, reviewedByName: me.name, reviewedAt: new Date(), reviewNote: null, driveError: null })
    .where(and(eq(rigMediaTable.id, id), eq(rigMediaTable.status, "pending")))
    .returning();
  if (!row) throw new HttpError(409, "This upload was already reviewed");
  await logActivity(me.name, "rig_media_approve", `Approved ${mediaDef(row.mediaType)?.label} for ${row.icNumber} (${row.city})`);
  // The copy to Drive runs inside this request so the server keeps working on it until it is done.
  // **Why:** in the background, the published app could pause or stop the server mid-copy ("Saving to Google Drive was interrupted").
  await saveApproved(row.id).catch((err) => req.log.error({ err, id }, "Rig media approve failed"));
  const [after] = await db.select().from(rigMediaTable).where(eq(rigMediaTable.id, id));
  res.json(toItem(after ?? row));
});

router.post("/rig-media/:itemId/reject", async (req, res): Promise<void> => {
  const me = requireReviewer(req);
  const id = intParam(req, "itemId");
  const body = parseBody(RejectRigMediaBody, req.body);
  const reason = body.reason.trim().slice(0, 300);
  if (!reason) throw new HttpError(400, "Write why it is rejected");
  const [before] = await db.select().from(rigMediaTable).where(eq(rigMediaTable.id, id));
  const [row] = await db.update(rigMediaTable)
    .set({ status: "rejected", reviewNote: reason, reviewedById: me.id, reviewedByName: me.name, reviewedAt: new Date(), objectPath: null, driveError: null })
    .where(and(eq(rigMediaTable.id, id), eq(rigMediaTable.status, "pending")))
    .returning();
  if (!row || !before) throw new HttpError(409, "This upload was already reviewed");
  await logActivity(me.name, "rig_media_reject", `Rejected ${mediaDef(row.mediaType)?.label} for ${row.icNumber} (${row.city}): ${reason}`);
  void rejectCleanup(before).catch((err) => req.log.error({ err, id }, "Rig media reject cleanup failed"));
  res.json(toItem(row));
});

export default router;
