import { Router, type IRouter, type Request, type Response } from "express";
import { RequestUploadUrlBody } from "@workspace/api-zod";
import { ObjectNotFoundError, ObjectStorageService } from "../lib/objectStorage";
import { getStaff, parseBody } from "../lib/http";

const router: IRouter = Router();
const storage = new ObjectStorageService();

// Max size of one uploaded file.
const MAX_FILE_BYTES = 500 * 1024 * 1024;
// Largest single response we send (the live host caps responses at 32 MB).
const MAX_CHUNK = 8 * 1024 * 1024;

// Staff only: mint a one-time URL the browser uploads the file to directly.
router.post("/storage/uploads/request-url", async (req, res): Promise<void> => {
  await getStaff(req);
  const body = parseBody(RequestUploadUrlBody, req.body);
  if (body.size > MAX_FILE_BYTES) {
    res.status(400).json({ error: `${body.name} is larger than 500 MB` });
    return;
  }
  const uploadURL = await storage.getObjectEntityUploadURL();
  res.json({ uploadURL, objectPath: storage.normalizeObjectEntityPath(uploadURL) });
});

/** Streams a stored file. Supports Range requests so videos can play and seek (iPhones need this). */
export async function sendObject(req: Request, res: Response, objectPath: string, name: string | undefined, download: boolean) {
  try {
    const file = await storage.getObjectEntityFile(objectPath);
    const [meta] = await file.getMetadata();
    const size = Number(meta.size ?? 0);
    res.setHeader("Content-Type", (meta.contentType as string) || "application/octet-stream");
    res.setHeader("Cache-Control", "private, max-age=3600");
    res.setHeader("Accept-Ranges", "bytes");
    if (name) {
      const safe = name.replace(/[^\w.\- ()]/g, "_");
      res.setHeader("Content-Disposition", `${download ? "attachment" : "inline"}; filename="${safe}"`);
    }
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
    const stream = file.createReadStream(range ? { start, end } : {});
    stream.on("error", (err) => {
      req.log.error({ err }, "Error streaming file");
      res.destroy(err);
    });
    stream.pipe(res);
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

// Any signed-in person can open uploaded files (the /api router already requires sign-in).
router.get("/storage/objects/*path", async (req: Request, res: Response) => {
  await sendObject(req, res, pathFromParam(req.params.path), typeof req.query.name === "string" ? req.query.name : undefined, !!req.query.download);
});

export default router;
