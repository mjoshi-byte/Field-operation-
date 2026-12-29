import { deleteStored } from "./stored-files";
import { execFile } from "child_process";
import { createWriteStream } from "fs";
import { mkdtemp, readdir, rm } from "fs/promises";
import os from "os";
import path from "path";
import { addAbortSignal } from "stream";
import { pipeline } from "stream/promises";
import { promisify } from "util";
import { claimPreview, finishPreview } from "./preview-jobs";
import { eq, sql } from "drizzle-orm";
import { db, libraryItemsTable } from "@workspace/db";
import { ObjectStorageService } from "./objectStorage";
import { logger } from "./logger";
import { convertOffline } from "./offline-office";

const run = promisify(execFile);
const storage = new ObjectStorageService();

/** Files LibreOffice turns into a PDF so they can be read page by page inside the app. */
const CONVERTIBLE = ["ppt", "pptx", "pps", "ppsx", "odp", "doc", "docx", "odt", "rtf"];
/** Videos checked (and if needed re-packed) so they start playing in the browser right away. */
const VIDEO = ["mp4", "m4v", "mov", "webm", "mkv", "avi", "3gp"];
const VIDEO_TIMEOUT_MS = 18 * 60 * 1000;

const extOf = (fileName?: string | null) => fileName?.split(".").pop()?.toLowerCase() ?? "";

export function needsPreview(fileName?: string | null) {
  const ext = extOf(fileName);
  return CONVERTIBLE.includes(ext) || VIDEO.includes(ext);
}

/** Keeps the tail of a tool's error output for the logs. */
function why(err: unknown) {
  const e = err as { message?: string; stderr?: string; code?: unknown; killed?: boolean };
  return { message: e?.message, code: e?.code, killed: e?.killed, stderr: typeof e?.stderr === "string" ? e.stderr.slice(-2000) : undefined };
}

async function download(filePath: string, to: string, signal: AbortSignal, range?: { start: number; end: number }) {
  const file = await storage.getObjectEntityFile(filePath);
  await pipeline(file.createReadStream({ ...range, decompress: false }), createWriteStream(to), { signal });
  return file;
}

/** Walks the top-level MP4/MOV boxes (a few small reads) to see whether the index ("moov") comes before the video data. */
async function mp4Layout(filePath: string, signal: AbortSignal) {
  const file = await storage.getObjectEntityFile(filePath);
  const [meta] = await file.getMetadata();
  const size = Number(meta.size ?? 0);
  const read = async (start: number, len: number) => {
    const chunks: Buffer[] = [];
    for await (const c of addAbortSignal(signal, file.createReadStream({ decompress: false, start, end: Math.min(size - 1, start + len - 1) }))) chunks.push(c as Buffer);
    return Buffer.concat(chunks);
  };
  let pos = 0;
  let moov: { start: number; end: number } | null = null;
  let mdatFirst = false;
  for (let i = 0; i < 64 && pos + 8 <= size; i++) {
    const h = await read(pos, 16);
    if (h.length < 8) break;
    let len = h.readUInt32BE(0);
    const type = h.toString("latin1", 4, 8);
    if (len === 1 && h.length >= 16) len = Number(h.readBigUInt64BE(8));
    else if (len === 0) len = size - pos;
    if (len < 8) break;
    if (type === "moov") moov = { start: pos, end: pos + len - 1 };
    if (type === "mdat" && !moov) mdatFirst = true;
    if (moov) break;
    pos += len;
  }
  return { size, moov, fastStart: !!moov && !mdatFirst };
}

async function probe(localFile: string) {
  const { stdout } = await run("ffprobe", ["-v", "error", "-show_entries", "stream=codec_type,codec_name,pix_fmt", "-of", "json", localFile], { timeout: 30000, killSignal: "SIGKILL", maxBuffer: 1024 * 1024 });
  const streams = (JSON.parse(stdout).streams ?? []) as { codec_type?: string; codec_name?: string; pix_fmt?: string }[];
  const v = streams.find((s) => s.codec_type === "video");
  const a = streams.find((s) => s.codec_type === "audio");
  return { video: v?.codec_name, pixFmt: v?.pix_fmt, audio: a?.codec_name };
}

/** Plays everywhere: H.264 (8-bit 4:2:0) video with AAC/MP3 audio in an MP4. */
const browserFriendly = (p: { video?: string; pixFmt?: string; audio?: string }) =>
  p.video === "h264" && (!p.pixFmt || p.pixFmt === "yuv420p" || p.pixFmt === "yuvj420p") && (!p.audio || p.audio === "aac" || p.audio === "mp3");

async function prepareVideo(itemId: number, filePath: string, ext: string, dir: string, signal: AbortSignal) {
  // Fast path: an MP4 that already starts with its index and uses web codecs plays as-is.
  if (["mp4", "m4v", "mov"].includes(ext)) {
    const layout = await mp4Layout(filePath, signal);
    if (layout.fastStart && layout.moov) {
      const head = path.join(dir, `head.${ext}`);
      await download(filePath, head, signal, { start: 0, end: layout.moov.end });
      const p = await probe(head).catch(() => null);
      if (p && browserFriendly(p) && ext !== "mov") {
        logger.info({ itemId }, "Library video already plays in the browser");
        return null;
      }
    }
  }
  const src = path.join(dir, `source.${ext}`);
  await download(filePath, src, signal);
  const p = await probe(src);
  const out = path.join(dir, "web.mp4");
  // Same picture and sound, just re-packed with the index first; otherwise re-encode to H.264/AAC (max 720p).
  const args = browserFriendly(p)
    ? ["-i", src, "-map", "0:v:0", "-map", "0:a:0?", "-c", "copy", "-movflags", "+faststart", out]
    : ["-i", src, "-map", "0:v:0", "-map", "0:a:0?", "-c:v", "libx264", "-preset", "veryfast", "-crf", "26", "-pix_fmt", "yuv420p",
       "-vf", "scale=-2:'min(720,ih)'", "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart", out];
  await run("ffmpeg", ["-y", "-v", "error", ...args], { timeout: VIDEO_TIMEOUT_MS, killSignal: "SIGKILL", maxBuffer: 10 * 1024 * 1024 });
  const previewPath = await storage.uploadServerFile(out, "video/mp4");
  logger.info({ itemId, reencoded: !browserFriendly(p) }, "Made web copy of library video");
  return previewPath;
}

async function convert(itemId: number) {
  const [item] = await db.select().from(libraryItemsTable).where(eq(libraryItemsTable.id, itemId));
  if (!item?.filePath || !item.fileName) return;
  const dir = await mkdtemp(path.join(os.tmpdir(), "preview-"));
  const started = Date.now();
  const readDeadline = AbortSignal.timeout(4 * 60_000);
  const ext = extOf(item.fileName);
  try {
    if (VIDEO.includes(ext)) {
      return await prepareVideo(itemId, item.filePath, ext, dir, readDeadline);
    }
    const src = path.join(dir, `source.${ext}`);
    await download(item.filePath, src, readDeadline);
    await convertOffline(dir, src);
    const pdf = (await readdir(dir)).find((f) => f.endsWith(".pdf"));
    if (!pdf) throw new Error("LibreOffice produced no PDF");
    const previewPath = await storage.uploadServerFile(path.join(dir, pdf), "application/pdf");
    logger.info({ itemId, ms: Date.now() - started }, "Made in-app PDF for library file");
    return previewPath;
  } catch (err) {
    logger.error({ itemId, ext, ms: Date.now() - started, why: why(err) }, "Could not prepare library file for in-app viewing");
    return undefined;
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => logger.warn({ itemId }, "Preview temp cleanup failed"));
  }
}

// A single worker per process bounds memory. PostgreSQL owns the queue,
// retry budget and expiring claims across restarts and replicas.
let busy = false;
async function drain() {
  if (busy) return;
  busy = true;
  try {
    for (;;) {
      const job = await claimPreview();
      if (!job) break;
      const result = await convert(job.id).catch(err => {
        logger.error({ err, itemId: job.id }, "Could not start conversion");
        return undefined;
      });
      if (!await finishPreview(job, result) && result) await deleteStored(result);
    }
  } finally {
    busy = false;
  }
}

export function queuePreviews() {
  void drain().catch(err => logger.error({ err }, "Preview worker interrupted"));
}

export async function resumePreviews() {
  // Old items have no recorded uploader. Give them one shared turn, and
  // don't revive terminal failures. New rows are queued at insertion time.
  const pattern = "\\.(" + [...CONVERTIBLE, ...VIDEO].join("|") + ")$";
  await db.execute(sql`with legacy as (
    update library_items i set preview_status = 'pending'
    where (preview_status is null or preview_status = 'pending') and file_path is not null
      and file_name ~* ${pattern} and not exists (select 1 from preview_jobs where item_id = i.id)
    returning id)
    insert into preview_jobs(item_id, uploader_id) select id, 0 from legacy on conflict do nothing`);
  queuePreviews();
}
