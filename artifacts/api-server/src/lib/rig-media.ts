import { queueRemoval } from "./upload-quota";
import { deleteStored, references } from "./stored-files";
import { photos, videos } from "./media-types";
import { getConnection, googleFetch, integrationDriveFetch } from "./google";
import { and, eq, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { db, rigMediaTable, type RigMediaRow } from "@workspace/db";
import { ObjectStorageService } from "./objectStorage";

import { logger } from "./logger";

/**
 * Rig media: the logic from the user's "Rig Media Portal" app, moved into this app.
 * Files go to App Storage first; on approval they are copied into the city's Google Drive folder
 * (City / IC name / YYYY-MM-DD / IC-### / [Night Shift /] <Item>.ext) and the city's Sheet tab is rebuilt for that date.
 */

// City folders inside the new Drive folder "Rig Media - Instawork Learn" (1ucZWBANOdn9BbrQLOP2089RnQnw0Pm5t).
// **Why:** the user asked for new Drive folders for all cities (December 2026) instead of the old portal's folders.
export const RIG_DRIVE_ROOT = "1ucZWBANOdn9BbrQLOP2089RnQnw0Pm5t";
export const RIG_CITIES: Record<string, string> = {
  Mangalore: "1oAwWhz8bVmse_RM8ZaYZ4zllPc0mp3Qf",
  Kolhapur: "1aDx1YUZlgRWW1NU1l4EJ_7jU3ILl88Nv",
  Bangalore: "1Bn9aJ2pf8GeHxSlkYTKFTUxaP6VT2dUN",
  Pune: "1Wihl5eIbKvwdqz3Lp0yjaNTa-MOn77Jn",
  Bhopal: "1S11yPFAmdAXezLwMK7d8mQS-AV8Y-HH9",
  Indore: "1NBPpEHhvat-okDbjwCUp0YK2UnJ-QNRi",
  Nagpur: "1eWZ2D2FnqYT3QqJCu54gpDCzySmR7uf-",
  Rajampat: "1gfyUnbpq_LEXk82zAl60uPwA2GpL9qLG",
  Salem: "1EK4OyulYXZEETWo_YH_BbfhnJJZLDRmz",
  Hyderabad: "1tkcPWi9vFf6LeVyNCR4sg_q5os5nql9A",
};
export const RIG_SHEET_ID = "1tgWwf9iyGBJQWVvxrT154gkfzJRMmrc_8DSvk-HsLoY";
// Keep the existing connected account's reporting sheet independent of media storage.
const INTEGRATION_SHEET_ID = "1FylhQxR2lEV_B2-qXdyLp2XIBNezQyAImUjmB8Ndz1g";
export type RigTargets = { rootId: string; cities: Record<string, string>; sheetId: string };

// Config must stay available to FOs even when Drive is down. Never reuse a
// previous account's personal media folders, including saved rigFolders.
export async function rigTargets(): Promise<RigTargets> {
  const conn = await getConnection();
  const sheetId = conn ? conn.rigFolders?.sheetId ?? RIG_SHEET_ID : INTEGRATION_SHEET_ID;
  return { rootId: RIG_DRIVE_ROOT, cities: RIG_CITIES, sheetId };
}

type DriveFolder = { mimeType?: string; trashed?: boolean; capabilities?: { canAddChildren?: boolean }; parents?: string[] };
export class InvalidRigFolder extends Error {}
export async function checkFolder(id: string, parent: string | undefined, client: typeof sharedDrive) {
  const response = await client(`/drive/v3/files/${encodeURIComponent(id)}?supportsAllDrives=true&fields=mimeType,trashed,parents,capabilities(canAddChildren)`);
  const folder = response.ok ? await response.json() as DriveFolder : null;
  if (folder?.mimeType !== "application/vnd.google-apps.folder" || folder.trashed !== false ||
      folder.capabilities?.canAddChildren !== true || (parent && !folder.parents?.includes(parent))) {
    logger.warn({ status: response.status, levelName: parent ? "city" : "root" }, "Rig Drive destination unavailable");
    throw new InvalidRigFolder("Cannot write to the designated rig Drive folder. Check the connected Google account’s Editor access and retry approval.");
  }
}

export async function setupRigFolders(): Promise<RigTargets> {
  await checkFolder(RIG_DRIVE_ROOT, undefined, await rigDriveClient());
  return rigTargets();
}

export const MEDIA_TYPES = [
  { key: "pre_check", label: "Pre-check", kind: "video" },
  { key: "pre_pack", label: "Pre-pack", kind: "video" },
  // Added after Pre-pack at the user's request (December 2026).
  { key: "data_collector", label: "Data Collector", kind: "photo" },
  { key: "environment", label: "Environment", kind: "video" },
  { key: "installation", label: "Installation", kind: "video" },
  { key: "armband", label: "Armband", kind: "photo" },
  { key: "rig_preview", label: "Rig Preview", kind: "video" },
  { key: "post_check", label: "Post-check", kind: "video" },
  { key: "post_pack", label: "Post-pack", kind: "video" },
  { key: "sd_card_image", label: "SD Card Image", kind: "photo" },
] as const;
export type MediaKey = (typeof MEDIA_TYPES)[number]["key"];
export const MEDIA_ORDER = MEDIA_TYPES.map((m) => m.key) as MediaKey[];
export const mediaDef = (key: string) => MEDIA_TYPES.find((m) => m.key === key);

/** First rig day on which Data Collector and Environment are required (and charged for). Earlier days count the old 8 items. */
export const NEW_ITEMS_START_DAY = "2026-12-23";
const NEW_ITEMS: string[] = ["data_collector", "environment"];
/** Items an IC needs for one rig day. */
export const itemsForDay = (rigDay: string): MediaKey[] => (rigDay < NEW_ITEMS_START_DAY ? MEDIA_ORDER.filter((k) => !NEW_ITEMS.includes(k)) : MEDIA_ORDER);

// Bound individual transfers as well as the shared outstanding-byte quota.
export const MAX_VIDEO_BYTES = 2 * 1024 ** 3;
export const MAX_PHOTO_BYTES = 25 * 1024 ** 2;
const VIDEO_EXT = new Set([".mp4", ".mov", ".m4v", ".webm", ".avi", ".mkv", ".3gp"]);
const PHOTO_EXT = new Set([".jpg", ".jpeg", ".png", ".webp", ".heic", ".heif"]);

export function extOf(name: string) {
  const m = /\.[^.]+$/.exec(name.trim().toLowerCase());
  return m ? m[0] : "";
}

/** null when fine, otherwise the message to show. */
export function fileProblem(mediaType: string, name: string, contentType: string, size: number): string | null {
  const def = mediaDef(mediaType);
  if (!def) return "Unknown media item";
  const ext = extOf(name);
  const mime = contentType.toLowerCase();
  if (def.kind === "video") {
    if (!VIDEO_EXT.has(ext) || !videos.has(mime)) return `${def.label} needs a video (MP4, MOV, M4V, WEBM, AVI, MKV or 3GP).`;
    if (size > MAX_VIDEO_BYTES) return `${def.label} video is larger than 2 GB.`;
  } else {
    if (!PHOTO_EXT.has(ext) || !photos.has(mime)) return `${def.label} needs a photo (JPG, PNG, WEBP or HEIC).`;
    if (size > MAX_PHOTO_BYTES) return `${def.label} photo is larger than 25 MB.`;
  }
  return null;
}

/** Accepts "121", "ic 121", "IC-121" → "IC-121". Empty string when not valid. */
export function normalizeIc(value: string): string {
  const compact = String(value || "").trim().toUpperCase().replace(/[\s_-]/g, "");
  const digits = compact.startsWith("IC") ? compact.slice(2) : compact;
  if (!/^\d{1,6}$/.test(digits)) return "";
  return `IC-${Number(digits)}`;
}

/** Matches a free-text city (e.g. a person's city "Bengaluru") to a rig city. */
export function matchRigCity(value: string | null | undefined): string | null {
  const v = String(value || "").trim().toLowerCase();
  if (!v) return null;
  if (v === "bengaluru" || v === "bangalore") return "Bangalore";
  if (v === "mangaluru") return "Mangalore";
  return Object.keys(RIG_CITIES).find((c) => c.toLowerCase() === v) ?? null;
}

const TZ = "Asia/Kolkata";
export function indiaDate(d: Date): string {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(d).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}
function indiaHour(d: Date): number {
  return Number(new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", hourCycle: "h23" }).format(d));
}
function dayBefore(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10);
}

/**
 * Rig day: 9:00 AM to 9:00 AM India time, named by the date it starts. Every IC needs all items (10 from 2026-12-23, 8 before) in each rig day
 * (the same IC goes out every day), and the rig day is also the Drive date folder. Before 9 AM → previous day.
 * **Why:** the user asked for 9–9 (changed from 8–8 on 2026-12-22); it replaced the old 6 pm / 10 am rules.
 */
export const RIG_DAY_START_HOUR = 9;
export function rigDayFor(when: Date): string {
  const today = indiaDate(when);
  return indiaHour(when) < RIG_DAY_START_HOUR ? dayBefore(today) : today;
}
/** The moment a rig day ends: 9:00 AM India time (UTC+5:30) the next day. */
export function rigDayEnd(rigDay: string): Date {
  const [y, m, d] = rigDay.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + 1, RIG_DAY_START_HOUR, 0) - 330 * 60_000);
}
export { dayBefore };

/** ₹ charged for each item not sent (or sent back and not sent again) when a rig day ends. **Why:** the user set ₹250 for every item, photos too. */
export const PENALTY_PER_ITEM = 250;
/** First rig day penalties count for; earlier days used the old date rules. */
export const PENALTY_START_DAY = "2026-12-18";

/** Item types that count as sent for one IC in one rig day: waiting for review, saving, approved or expired without review (not rejected). */
export function sentTypes(rows: Pick<RigMediaRow, "mediaType" | "status">[]): Set<string> {
  return new Set(rows.filter((r) => r.status !== "rejected").map((r) => r.mediaType));
}

// ---------- Google Drive / Sheets (through the connected Google accounts) ----------

const storage = new ObjectStorageService();
const CHUNK = 8 * 1024 * 1024; // multiple of 256 KB, as Drive's resumable upload requires

export class SharedDriveUnavailable extends Error {
  constructor() { super("Ask an admin to connect Google Drive as mjoshi@ailabs.instawork.com, then retry."); }
}

// Verify the actual integration identity afresh before each approval or access check.
export async function rigDriveClient() {
  const response = await integrationDriveFetch("/drive/v3/about?fields=user(emailAddress)");
  const info = response.ok ? await response.json() as { user?: { emailAddress?: string } } : null;
  if (info?.user?.emailAddress?.toLowerCase() !== "mjoshi@ailabs.instawork.com") throw new SharedDriveUnavailable();
  return sharedDrive;
}

async function sharedDrive(path: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}) {
  const res = await integrationDriveFetch(path, init);
  if (res.status === 401) throw new SharedDriveUnavailable();
  if (res.status === 403 || res.status === 404) throw new InvalidRigFolder("Check the shared Drive account’s Editor access and available storage, then retry.");
  if (!res.ok) throw new Error(`Google Drive returned ${res.status}. Try again later.`);
  return res;
}

const q = (s: string) => s.replace(/\\/g, "\\\\").replace(/'/g, "\\'");

async function findOrCreateFolder(drive: typeof sharedDrive, name: string, parentId: string): Promise<string> {
  const query = `'${q(parentId)}' in parents and name = '${q(name)}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`;
  const list = await (await drive(`/drive/v3/files?q=${encodeURIComponent(query)}&fields=files(id)&supportsAllDrives=true&includeItemsFromAllDrives=true&corpora=allDrives&pageSize=1`)).json() as { files?: { id: string }[] };
  if (list.files?.[0]) return list.files[0].id;
  const made = await (await drive("/drive/v3/files?supportsAllDrives=true&fields=id", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name, mimeType: "application/vnd.google-apps.folder", parents: [parentId] }),
  })).json() as { id: string };
  return made.id;
}

async function freeName(drive: typeof sharedDrive, parentId: string, label: string, ext: string): Promise<string> {
  const query = `'${q(parentId)}' in parents and trashed = false`;
  const list = await (await drive(`/drive/v3/files?q=${encodeURIComponent(query)}&fields=files(name)&supportsAllDrives=true&includeItemsFromAllDrives=true&corpora=allDrives&pageSize=1000`)).json() as { files?: { name: string }[] };
  const names = new Set((list.files ?? []).map((f) => f.name));
  let n = `${label}${ext}`;
  for (let i = 2; names.has(n); i++) n = `${label}-${i}${ext}`;
  return n;
}

let folderLock: Promise<unknown> = Promise.resolve();
function withFolderLock<T>(fn: () => Promise<T>): Promise<T> {
  const run = folderLock.catch(() => {}).then(fn);
  folderLock = run;
  return run;
}

type DriveCopy = { id: string; webViewLink: string };

// The last PUT may have committed even if the worker never recorded its response.
async function existingCopy(drive: typeof sharedDrive, target: string, id: number, size: number) {
  const query = `'${q(target)}' in parents and trashed = false and appProperties has { key='rigMediaId' and value='${id}' }`;
  const params = new URLSearchParams({
    q: query, fields: "nextPageToken,incompleteSearch,files(id,webViewLink,size)",
    supportsAllDrives: "true", includeItemsFromAllDrives: "true", corpora: "allDrives",
  });
  for (;;) {
    const list = await (await drive(`/drive/v3/files?${params}`)).json() as {
      files: (DriveCopy & { size: string })[]; nextPageToken?: string; incompleteSearch?: boolean;
    };
    const file = list.files[0];
    if (file?.id && file.webViewLink && Number(file.size) === size) return file;
    if (file || list.incompleteSearch) throw new Error("Could not verify the existing Drive copy. Check Drive and retry approval.");
    if (!list.nextPageToken) return null;
    params.set("pageToken", list.nextPageToken);
  }
}

/** Copies the App Storage file into Drive in 8 MB pieces (resumable upload), so 1 GB videos never sit in memory. */
async function uploadToDrive(row: RigMediaRow, drive: typeof sharedDrive, renew: () => Promise<void>, signal: AbortSignal): Promise<DriveCopy> {
  if (!row.objectPath) throw new Error("The uploaded file is missing. Ask the FO to upload it again.");
  if (!Object.hasOwn(RIG_CITIES, row.city)) throw new Error("Unknown rig city");
  const file = await storage.getObjectEntityFile(row.objectPath);
  const [meta] = await file.getMetadata();
  if (meta.contentEncoding) throw new Error("Encoded files are not supported. Ask the FO to upload the original photo or video.");
  const size = Number(meta.size ?? 0);
  if (!Number.isSafeInteger(size) || size <= 0) throw new Error("The uploaded file is empty");

  const root = RIG_CITIES[row.city];
  await checkFolder(RIG_DRIVE_ROOT, undefined, drive);
  await checkFolder(root, RIG_DRIVE_ROOT, drive);
  const label = mediaDef(row.mediaType)?.label ?? row.mediaType;
  // Folders are found or made one approve at a time. **Why:** QA approving several items quickly made
  // duplicate "Mohit" / "IC-0" folders when approvals ran side by side (December 2026).
  const { target, name } = await withFolderLock(async () => {
    // IC name first, then date. **Why:** the user asked for City / IC name / date / IC-### (December 2026). Older uploads without a name go under "No IC name".
    const nameId = await findOrCreateFolder(drive, row.icName || "No IC name", root);
    const dateId = await findOrCreateFolder(drive, row.dateFolder, nameId);
    const icId = await findOrCreateFolder(drive, row.icNumber, dateId);
    const t = row.shift === "night" ? await findOrCreateFolder(drive, "Night Shift", icId) : icId;
    return { target: t, name: await freeName(drive, t, label, extOf(row.fileName)) };
  });

  const existing = await existingCopy(drive, target, row.id, size);
  if (existing) return existing;
  await renew();
  const start = await drive("/upload/drive/v3/files?uploadType=resumable&supportsAllDrives=true&fields=id,webViewLink", {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=UTF-8", "X-Upload-Content-Type": row.contentType || "application/octet-stream", "X-Upload-Content-Length": String(size) },
    body: JSON.stringify({
      name,
      parents: [target],
      description: `Approved ${row.city} rig media; IC ${row.icNumber}${row.icName ? ` (${row.icName})` : ""}; ${label}; ${row.shift} shift; submitted by ${row.foName}; approved by ${row.reviewedByName}`,
      appProperties: { rigMediaId: String(row.id) },
    }),
  });
  const session = start.headers.get("location");
  if (!session || !/^https:\/\/([a-z0-9-]+\.)*googleapis\.com\//i.test(session)) throw new Error("Google Drive did not start the upload");

  // The session URL carries its own upload id, so pieces go straight to Google.
  let offset = 0;
  let parts: Buffer[] = [];
  let have = 0;
  const send = async (buf: Buffer, last: boolean) => {
    const end = offset + buf.length - 1;
    for (let attempt = 0; ; attempt++) {
      if (last) await renew();
      const res = await fetch(session, { method: "PUT", signal, redirect: "manual", headers: { "Content-Range": `bytes ${offset}-${end}/${size}` }, body: buf });
      if (res.status === 308 || res.ok) {
        offset = end + 1;
        return last ? ((await res.json()) as { id: string; webViewLink: string }) : null;
      }
      if (attempt >= 2 || (res.status < 500 && res.status !== 429)) throw new Error(`Google Drive upload stopped (${res.status}). Check folder access and retry approval.`);
      await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
    }
  };
  // Pieces are collected in a list and joined once per 8 MB, so memory stays near 16 MB per file.
  for await (const chunk of file.createReadStream({ decompress: false })) {
    if (offset + have + chunk.length > size) throw new Error("Uploaded file exceeds its recorded size");
    parts.push(chunk as Buffer);
    have += (chunk as Buffer).length;
    while (have >= CHUNK && offset + CHUNK < size) {
      const all = Buffer.concat(parts, have);
      await send(all.subarray(0, CHUNK), false);
      const rest = all.subarray(CHUNK);
      parts = rest.length ? [rest] : [];
      have = rest.length;
    }
  }
  if (offset + have !== size) throw new Error("Uploaded file is shorter than its recorded size");
  const done = await send(Buffer.concat(parts, have), true);
  if (!done?.id) throw new Error("Google Drive did not confirm the file");
  return done;
}

/** Runs after an approve click: copy to Drive, mark approved, drop the stored copy, update the Sheet. */
export async function saveApproved(row: RigMediaRow): Promise<void> {
  const { id } = row;
  if (row.status !== "saving" || !row.reviewedById || !row.reviewedAt) return;
  const claim = and(eq(rigMediaTable.id, id), eq(rigMediaTable.status, "saving"),
    eq(rigMediaTable.reviewedById, row.reviewedById), eq(rigMediaTable.reviewedAt, row.reviewedAt));
  const controller = new AbortController();
  const renew = async () => {
    controller.signal.throwIfAborted();
    const [held] = await db.update(rigMediaTable).set({ savingHeartbeatAt: new Date() })
      .where(claim).returning({ id: rigMediaTable.id });
    if (!held) throw new Error("This approval is no longer active.");
  };
  // Renew during slow reads and PUTs too, not just between chunks.
  const heartbeat = setInterval(() => {
    void renew().catch(err => controller.abort(err));
  }, 60_000);
  try {
    const kind = mediaDef(row.mediaType)?.kind;
    if (!kind) throw new Error("Unknown rig media type");
    if (row.objectPath) {
      const refs = await references(row.objectPath);
      if (refs.items.length || refs.media.some(r => r.id !== id)) throw new Error("This file is shared with another record. Request a fresh upload.");
    }
    const f = await uploadToDrive(row, await rigDriveClient(), renew, controller.signal);
    const saved = await db.transaction(async tx => {
      const [saved] = await tx.update(rigMediaTable).set({ status: "approved", savingHeartbeatAt: null, driveFileId: f.id, driveLink: f.webViewLink, driveError: null, objectPath: null }).where(claim).returning({ id: rigMediaTable.id });
      if (saved && row.objectPath?.startsWith("/objects/accepted/rig/"))
        await queueRemoval(tx, row.objectPath, row.userId ?? 0, row.fileSize);
      return saved;
    });
    if (!saved) return;
    await deleteStored(row.objectPath);
    logger.info({ id, city: row.city, ic: row.icNumber }, "Rig media saved to Google Drive");
  } catch (err) {
    logger.error({ err, id }, "Rig media Drive save failed");
    await db.update(rigMediaTable).set({ status: "pending", savingHeartbeatAt: null, driveError: err instanceof Error ? err.message.slice(0, 400) : "Could not save to Google Drive", reviewedAt: null, reviewedById: null, reviewedByName: null }).where(claim);
    return;
  } finally {
    clearInterval(heartbeat);
  }
  await syncSheet(row.city, row.dateFolder).catch((err) => logger.error({ err, city: row.city }, "Rig media Sheet update failed"));
}

export async function rejectCleanup(row: RigMediaRow) {
  await deleteStored(row.objectPath);
  await syncSheet(row.city, row.dateFolder).catch((err) => logger.error({ err, city: row.city }, "Rig media Sheet update failed"));
}

/** Expire only idle claims. Pre-heartbeat rows use the original claim time. */
export async function resetStuckSaving() {
  const cutoff = new Date(Date.now() - 30 * 60_000);
  await db.update(rigMediaTable).set({ status: "pending", savingHeartbeatAt: null, reviewedAt: null,
    reviewedById: null, reviewedByName: null, driveError: "Saving to Google Drive was interrupted. Approve it again." })
    .where(and(eq(rigMediaTable.status, "saving"), or(lt(rigMediaTable.savingHeartbeatAt, cutoff),
      and(isNull(rigMediaTable.savingHeartbeatAt), lt(rigMediaTable.reviewedAt, cutoff)))));
}

async function sheets(path: string, init: { method?: string; body?: string } = {}) {
  const res = await googleFetch("google-sheet", path, { ...init, headers: init.body ? { "Content-Type": "application/json" } : undefined });
  if (!res.ok) throw new Error(`Google Sheets said ${res.status}: ${(await res.text().catch(() => "")).slice(0, 300)}`);
  return res;
}

// Queue local bursts before taking pool connections. PostgreSQL, not this
// queue, protects the read/merge/write across autoscale instances.
const sheetLocks = new Map<string, Promise<void>>();

/** Rebuilds the city's tab rows for one date (other dates are kept), like the original app. */
export function syncSheet(city: string, date: string): Promise<void> {
  const key = city;
  const prev = sheetLocks.get(key) ?? Promise.resolve();
  const run = prev.catch(() => {}).then(async () => {
    for (let attempt = 1; ; attempt++) {
      try {
        await db.transaction(async tx => {
          await tx.execute(sql`select pg_advisory_xact_lock(-2, hashtext(${city}))`);
          await doSyncSheet(city, date, tx);
        });
        return;
      } catch (err) {
        if (attempt >= 3) throw err;
        // Release the lock before backing off. A lost response may mean the
        // write succeeded, so always re-read both sources on the next attempt.
        logger.warn({ city, date, attempt }, "Retrying rig media Sheet update");
        await new Promise(resolve => setTimeout(resolve, 250 * 2 ** (attempt - 1)));
      }
    }
  });
  sheetLocks.set(key, run);
  void run.finally(() => { if (sheetLocks.get(key) === run) sheetLocks.delete(key); }).catch(() => {});
  return run;
}

async function doSyncSheet(city: string, date: string, tx: Pick<typeof db, "select">) {
  const base = `/v4/spreadsheets/${(await rigTargets()).sheetId}`;
  const meta = await (await sheets(`${base}?fields=sheets.properties.title`)).json() as { sheets?: { properties: { title: string } }[] };
  if (!meta.sheets?.some((s) => s.properties.title === city)) {
    await sheets(`${base}:batchUpdate`, { method: "POST", body: JSON.stringify({ requests: [{ addSheet: { properties: { title: city } } }] }) });
  }
  const rows = await tx.select().from(rigMediaTable).where(and(eq(rigMediaTable.city, city), eq(rigMediaTable.dateFolder, date), inArray(rigMediaTable.status, ["pending", "saving", "approved", "rejected", "expired"])));
  const byIc = new Map<string, { ic: string; name: string; st: Record<string, string> }>();
  for (const r of rows.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())) {
    const e = byIc.get(r.icNumber) ?? { ic: r.icNumber, name: "", st: {} };
    if (r.icName) e.name = r.icName;
    if (e.st[r.mediaType] !== "approved") e.st[r.mediaType] = r.status;
    byIc.set(r.icNumber, e);
  }
  const word = (s?: string) => (s === "approved" ? "Approved" : s === "rejected" ? "Rejected" : s === "expired" ? "Expired" : s ? "Pending" : "");
  // Every city's tab has an IC Name column. **Why:** the user asked for the same IC-name logic in every city.
  const header = ["Date", "IC Number", "IC Name", ...MEDIA_TYPES.map((m) => m.label)];
  const fresh = [...byIc.values()]
    .sort((a, b) => a.ic.localeCompare(b.ic, undefined, { numeric: true }))
    .map((e) => [date, e.ic, e.name].concat(MEDIA_ORDER.map((k) => word(e.st[k]))));
  const range = encodeURIComponent(`'${city}'!A:Z`);
  const existing = await (await sheets(`${base}/values/${range}`)).json() as { values?: string[][] };
  // Old tabs (written before IC Name was added) get an empty IC Name cell so their columns line up.
  const oldHeader = (existing.values?.[0] ?? []).map((c) => String(c ?? "").trim());
  const hadName = oldHeader[2] === "IC Name";
  // Tabs written before Data Collector / Environment existed get two empty cells after Pre-pack.
  const hadNewItems = oldHeader.includes("Data Collector");
  // Keep every other row, including rows for this date whose IC this app has no uploads for (e.g. written by the old portal).
  const ours = new Set(byIc.keys());
  const others = (existing.values ?? []).slice(1)
    .filter((r) => !(String(r[0]).trim() === date && ours.has(String(r[1] ?? "").trim())))
    .map((r) => (hadName ? r : [r[0], r[1] ?? "", "", ...r.slice(2)]))
    .map((r) => (hadNewItems ? r : [...r.slice(0, 5), "", "", ...r.slice(5)]));
  // Sheets skips omitted cells. Explicit empty strings remove stale cells
  // (including obsolete trailing rows) atomically with the replacement.
  const values = [header, ...fresh, ...others];
  const prior = existing.values ?? [];
  for (let i = 0; i < prior.length; i++) {
    const row = values[i] ??= [];
    while (row.length < prior[i].length) row.push("");
  }
  // Keep ISO dates and legacy text literal rather than parsing them as
  // locale-dependent dates, numbers or formulas on every retry.
  await sheets(`${base}/values/${encodeURIComponent(`'${city}'!A1`)}?valueInputOption=RAW`, { method: "PUT", body: JSON.stringify({ values }) });
}
