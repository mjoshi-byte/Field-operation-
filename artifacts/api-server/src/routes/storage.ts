import { checkPreviewCapacity } from "../lib/preview-jobs";
import { needsPreview } from "../lib/preview";
import { pipeline } from "node:stream";
import { Router, type IRouter, type Request, type Response } from "express";
import { RequestUploadUrlBody } from "@workspace/api-zod";
import { ObjectNotFoundError, ObjectStorageService } from "../lib/objectStorage";
import { canRead, references, uploadOrigin } from "../lib/stored-files";
import { fileHeaders } from "../lib/media-types";
import { getMe, getStaff, parseBody } from "../lib/http";

const router: IRouter = Router();
const storage = new ObjectStorageService();

// Max size of one uploaded file.
const MAX_FILE_BYTES = 500 * 1024 * 1024;
// Largest single response we send (the live host caps responses at 32 MB).
const MAX_CHUNK = 8 * 1024 * 1024;

// Staff only: mint a one-time URL the browser uploads the file to directly.
router.post("/storage/uploads/request-url", async (req, res): Promise<void> => {
  const actor = await getStaff(req);
  const body = parseBody(RequestUploadUrlBody, req.body);
  if (body.size > MAX_FILE_BYTES) {
    res.status(400).json({ error: `${body.name} is larger than 500 MB` });
    return;
  }
  if (needsPreview(body.name)) await checkPreviewCapacity(actor.id, 1);
  res.set("Cache-Control", "private, no-store");
  res.json(await storage.startTransfer("library", actor.id, body.contentType || "application/octet-stream", body.size, uploadOrigin(req.get("origin"))));
});

/** Streams a stored file. Supports Range requests so videos can play and seek (iPhones need this). */
export async function sendObject(req: Request, res: Response, objectPath: string, name: string | undefined, download: boolean) {
  try {
    const file = await storage.getObjectEntityFile(objectPath);
    const [meta] = await file.getMetadata();
    const size = Number(meta.size ?? 0);
    for (const [key, value] of Object.entries(fileHeaders(meta.contentType, name, download))) res.setHeader(key, value);
    res.setHeader("Accept-Ranges", "bytes");
    const range = typeof req.headers.range === "string" ? /^bytes=(\d*)-(\d*)$/.exec(req.headers.range) : null;
    let start = 0;
    let end = size - 1;
    if (range && size > 0) {
      if (range[1] === "") {
        start = Math.max(0, size - Number(range[2]));
      } else {
        start = Number(range[1]);
        if (range[2] !== "") end = Math.min(Number(range[2]), size - 1);
      }
      // The live host rejects single responses over 32 MB, so open-ended or huge ranges are sent in
      // pieces; video players simply ask for the next piece.
      end = Math.min(end, start + MAX_CHUNK - 1);
      if (start > end || start >= size) {
        res.status(416).setHeader("Content-Range", `bytes */${size}`);
        res.end();
        return;
      }
      res.status(206);
      res.setHeader("Content-Range", `bytes ${start}-${end}/${size}`);
    }
    const length = size ? end - start + 1 : 0;
    // Whole-file answers larger than the host's limit are streamed without a length (chunked), which it allows.
    if (range || length <= MAX_CHUNK) res.setHeader("Content-Length", String(length));
    if (req.method === "HEAD" || size === 0) {
      res.end();
      return;
    }
    if (res.destroyed) return;
    const stream = file.createReadStream({ decompress: false, ...(range ? { start, end } : {}) });
    pipeline(stream, res, err => {
      if (err && err.code !== "ERR_STREAM_PREMATURE_CLOSE") req.log.error({ err }, "Error streaming file");
    });
  } catch (error) {
    if (error instanceof ObjectNotFoundError) {
      res.status(404).json({ error: "File not found" });
      return;
    }
    req.log.error({ err: error }, "Error serving file");
    res.status(500).json({ error: "Could not open this file" });
  }
}

function pathFromParam(raw: string | string[]) {
  return `/objects/${Array.isArray(raw) ? raw.join("/") : raw}`;
}

router.get("/storage/objects/*path", async (req: Request, res: Response) => {
  const path = pathFromParam(req.params.path);
  if (!canRead(getMe(req), await references(path))) {
    res.status(404).json({ error: "File not found" });
    return;
  }
  await sendObject(req, res, path, typeof req.query.name === "string" ? req.query.name : undefined, !!req.query.download);
});

export default router;
