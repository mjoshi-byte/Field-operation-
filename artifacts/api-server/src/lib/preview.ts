import { execFile } from "child_process";
import { createWriteStream } from "fs";
import { mkdtemp, readdir, rm } from "fs/promises";
import os from "os";
import path from "path";
import { pipeline } from "stream/promises";
import { promisify } from "util";
import { and, eq, inArray, isNotNull, isNull, or } from "drizzle-orm";
import { db, libraryItemsTable } from "@workspace/db";
import { ObjectStorageService } from "./objectStorage";
import { logger } from "./logger";

const run = promisify(execFile);
const storage = new ObjectStorageService();

/** Files LibreOffice turns into a PDF so they can be read page by page inside the app. */
const CONVERTIBLE = ["ppt", "pptx", "pps", "ppsx", "odp", "doc", "docx", "odt", "rtf"];
/** Videos checked (and if needed re-packed) so they start playing in the browser right away. */
const VIDEO = ["mp4", "m4v", "mov", "webm", "mkv", "avi", "3gp"];
// The live server is slow: a 39-slide, 19 MB PowerPoint took ~10 minutes there.
const CONVERT_TIMEOUT_MS = 25 * 60 * 1000;
const VIDEO_TIMEOUT_MS = 60 * 60 * 1000;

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

async function download(filePath: string, to: string, range?: { start: number; end: number }) {
  const file = await storage.getObjectEntityFile(filePath);
  await pipeline(file.createReadStream(range ?? {}), createWriteStream(to));
  return file;
}

/** Walks the top-level MP4/MOV boxes (a few small reads) to see whether the index ("moov") comes before the video data. */
async function mp4Layout(filePath: string) {
  const file = await storage.getObjectEntityFile(filePath);
  const [meta] = await file.getMetadata();
  const size = Number(meta.size ?? 0);
  const read = async (start: number, len: number) => {
    const chunks: Buffer[] = [];
    for await (const c of file.createReadStream({ start, end: Math.min(size - 1, start + len - 1) })) chunks.push(c as Buffer);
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
  const { stdout } = await run("ffprobe", ["-v", "error", "-show_entries", "stream=codec_type,codec_name,pix_fmt", "-of", "json", localFile], { maxBuffer: 1024 * 1024 });
  const streams = (JSON.parse(stdout).streams ?? []) as { codec_type?: string; codec_name?: string; pix_fmt?: string }[];
  const v = streams.find((s) => s.codec_type === "video");
  const a = streams.find((s) => s.codec_type === "audio");
  return { video: v?.codec_name, pixFmt: v?.pix_fmt, audio: a?.codec_name };
}

/** Plays everywhere: H.264 (8-bit 4:2:0) video with AAC/MP3 audio in an MP4. */
const browserFriendly = (p: { video?: string; pixFmt?: string; audio?: string }) =>
  p.video === "h264" && (!p.pixFmt || p.pixFmt === "yuv420p" || p.pixFmt === "yuvj420p") && (!p.audio || p.audio === "aac" || p.audio === "mp3");

async function prepareVideo(itemId: number, filePath: string, ext: string, dir: string) {
  // Fast path: an MP4 that already starts with its index and uses web codecs plays as-is.
  if (["mp4", "m4v", "mov"].includes(ext)) {
    const layout = await mp4Layout(filePath);
    if (layout.fastStart && layout.moov) {
      const head = path.join(dir, `head.${ext}`);
      await download(filePath, head, { start: 0, end: layout.moov.end });
      const p = await probe(head).catch(() => null);
      if (p && browserFriendly(p) && ext !== "mov") {
        await db.update(libraryItemsTable).set({ previewPath: null, previewStatus: "ready" }).where(eq(libraryItemsTable.id, itemId));
        logger.info({ itemId }, "Library video already plays in the browser");
        return;
      }
    }
  }
  const src = path.join(dir, `source.${ext}`);
  await download(filePath, src);
  const p = await probe(src);
  const out = path.join(dir, "web.mp4");
  // Same picture and sound, just re-packed with the index first; otherwise re-encode to H.264/AAC (max 720p).
  const args = browserFriendly(p)
    ? ["-i", src, "-map", "0:v:0", "-map", "0:a:0?", "-c", "copy", "-movflags", "+faststart", out]
    : ["-i", src, "-map", "0:v:0", "-map", "0:a:0?", "-c:v", "libx264", "-preset", "veryfast", "-crf", "26", "-pix_fmt", "yuv420p",
       "-vf", "scale=-2:'min(720,ih)'", "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart", out];
  await run("ffmpeg", ["-y", "-v", "error", ...args], { timeout: VIDEO_TIMEOUT_MS, maxBuffer: 10 * 1024 * 1024 });
  const previewPath = await storage.uploadServerFile(out, "video/mp4");
  await db.update(libraryItemsTable).set({ previewPath, previewStatus: "ready" }).where(eq(libraryItemsTable.id, itemId));
  logger.info({ itemId, reencoded: !browserFriendly(p) }, "Made web copy of library video");
}

async function convert(itemId: number) {
  const [item] = await db.select().from(libraryItemsTable).where(eq(libraryItemsTable.id, itemId));
  if (!item?.filePath || !item.fileName) return;
  const dir = await mkdtemp(path.join(os.tmpdir(), "preview-"));
  const started = Date.now();
  const ext = extOf(item.fileName);
  try {
    if (VIDEO.includes(ext)) {
      await prepareVideo(itemId, item.filePath, ext, dir);
      return;
    }
    const src = path.join(dir, `source.${ext}`);
    await download(item.filePath, src);
    // A private LibreOffice profile per run avoids clashes with any other running copy.
    await run(
      "soffice",
      [`-env:UserInstallation=file://${dir}/profile`, "--headless", "--norestore", "--convert-to", "pdf", "--outdir", dir, src],
      { timeout: CONVERT_TIMEOUT_MS, maxBuffer: 10 * 1024 * 1024, env: { ...process.env, HOME: dir } },
    );
    const pdf = (await readdir(dir)).find((f) => f.endsWith(".pdf"));
    if (!pdf) throw new Error("LibreOffice produced no PDF");
    const previewPath = await storage.uploadServerFile(path.join(dir, pdf), "application/pdf");
    await db.update(libraryItemsTable).set({ previewPath, previewStatus: "ready" }).where(eq(libraryItemsTable.id, itemId));
    logger.info({ itemId, ms: Date.now() - started }, "Made in-app PDF for library file");
  } catch (err) {
    logger.error({ itemId, ext, ms: Date.now() - started, why: why(err) }, "Could not prepare library file for in-app viewing");
    await db.update(libraryItemsTable).set({ previewStatus: "failed" }).where(eq(libraryItemsTable.id, itemId));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

// One conversion at a time keeps memory use predictable; `running` tracks what this server is doing.
const queue: number[] = [];
const running = new Set<number>();
// Failed files are tried once more each time the server starts (it sleeps when idle), never in a loop.
const retried = new Set<number>();
let busy = false;

async function drain() {
  if (busy) return;
  busy = true;
  try {
    while (queue.length) {
      const id = queue.shift()!;
      await convert(id);
      running.delete(id);
    }
  } finally {
    busy = false;
  }
}

/** Queue items for conversion (skips ones this server is already working on). */
export function queuePreviews(itemIds: number[]) {
  for (const id of itemIds) {
    if (running.has(id)) continue;
    running.add(id);
    queue.push(id);
  }
  void drain();
}

/**
 * Finds files with no in-app copy yet (new, interrupted by a restart, or failed before) and queues them.
 * Called at startup and whenever the Library is listed, so work resumes even after the server sleeps.
 */
export async function resumePreviews() {
  const rows = await db
    .select({ id: libraryItemsTable.id, fileName: libraryItemsTable.fileName, status: libraryItemsTable.previewStatus })
    .from(libraryItemsTable)
    .where(and(isNotNull(libraryItemsTable.filePath), or(isNull(libraryItemsTable.previewStatus), inArray(libraryItemsTable.previewStatus, ["pending", "failed"]))));
  const todo = rows.filter((r) => needsPreview(r.fileName) && !running.has(r.id) && !(r.status === "failed" && retried.has(r.id)));
  if (!todo.length) return;
  for (const r of todo) if (r.status === "failed") retried.add(r.id);
  const reset = todo.filter((r) => r.status !== "pending").map((r) => r.id);
  if (reset.length) await db.update(libraryItemsTable).set({ previewStatus: "pending" }).where(inArray(libraryItemsTable.id, reset));
  queuePreviews(todo.map((r) => r.id));
}
