import { Router, type IRouter } from "express";
import { and, eq } from "drizzle-orm";
import { db, ojtEvidenceTable as files } from "@workspace/db";
import {
  StartOjtEvidenceBody,
  StartOjtEvidenceParams,
  StartOjtEvidenceResponse,
  OpenOjtEvidenceParams,
} from "@workspace/api-zod";
import { assertSelf, assertSelfOrStaff, HttpError, parseBody } from "../lib/http";
import { editable, matchesMedia } from "../lib/ojt-evidence";
import { checkRetention, publishCopy, queueRemoval } from "../lib/upload-quota";
import { ObjectStorageService } from "../lib/objectStorage";
import { photos, videos } from "../lib/media-types";
import { deleteStored, uploadOrigin } from "../lib/stored-files";
import { sendObject } from "./storage";

const router: IRouter = Router();
const storage = new ObjectStorageService();
const base = "/users/:userId/ojt/evidence";
const owned = (userId: number, id: string) => and(eq(files.userId, userId), eq(files.id, id));

router.post(base, async (req, res): Promise<void> => {
  const { userId } = parseBody(StartOjtEvidenceParams, req.params);
  assertSelf(req, userId);
  const body = parseBody(StartOjtEvidenceBody, req.body);
  const { id, size, contentType } = body;
  if (!photos.has(contentType) && !videos.has(contentType))
    throw new HttpError(400, "Choose a supported photo or video.");
  const check = async (tx: Parameters<typeof editable>[0]) => {
    const label = await editable(tx, userId, body);
    const [prior] = await tx.select().from(files).where(owned(userId, id));
    if (
      prior &&
      (prior.attemptNumber !== body.attemptNumber ||
        prior.dayNumber !== body.dayNumber ||
        prior.subcheckId !== body.subcheckId ||
        prior.name !== body.name ||
        prior.contentType !== contentType ||
        prior.size !== size)
    )
      throw new HttpError(409, "Choose the file again.");
    if (!prior?.ready) await checkRetention(tx, userId, size, { ...body, kind: "ojt" });
    return { label, prior };
  };
  res.set("Cache-Control", "private, no-store");
  if ((await db.transaction(check)).prior?.ready) {
    res.json({ ready: true });
    return;
  }
  const session = await storage.startTransfer("ojt", userId, contentType, size, uploadOrigin(req.get("origin")));
  // Old retry sessions remain covered by the incoming-file expiry sweep.
  const ready = await db.transaction(async (tx) => {
    const { label, prior } = await check(tx);
    if (prior?.ready) return true;
    const row = { ...body, userId, label, objectPath: session.objectPath };
    if (prior) await tx.update(files).set(row).where(owned(userId, id));
    else await tx.insert(files).values(row);
    return false;
  });
  res.json(StartOjtEvidenceResponse.parse(ready ? { ready } : { ready, uploadURL: session.uploadURL }));
});

router.post(`${base}/:id`, async (req, res): Promise<void> => {
  const { userId, id } = parseBody(OpenOjtEvidenceParams, req.params);
  assertSelf(req, userId);
  const [row] = await db.select().from(files).where(owned(userId, id));
  if (!row) throw new HttpError(404, "Upload not found.");
  await db.transaction((tx) => editable(tx, userId, row));
  if (!row.ready) {
    const { objectPath } = await storage.consumeUpload(
      row.objectPath,
      "ojt",
      userId,
      row.contentType,
      500 * 1024 ** 2,
      row.size,
    );
    try {
      const file = await storage.getObjectEntityFile(objectPath);
      const [header] = await file.download({ start: 0, end: Math.min(row.size, 512) - 1, validation: false });
      if (!matchesMedia(row.contentType, header))
        throw new HttpError(400, "File contents do not match the photo or video type.");
      await db.transaction(async (tx) => {
        await editable(tx, userId, row);
        await checkRetention(tx, userId, row.size, { ...row, kind: "ojt" });
        await publishCopy(tx, objectPath, userId);
        const saved = await tx
          .update(files)
          .set({ ready: true, objectPath })
          .where(and(owned(userId, id), eq(files.objectPath, row.objectPath)))
          .returning();
        if (!saved.length) throw new HttpError(409, "Upload was removed or replaced.");
      });
    } catch (error) {
      await deleteStored(objectPath);
      throw error;
    }
  }
  res.sendStatus(204);
});

router.delete(`${base}/:id`, async (req, res): Promise<void> => {
  const { userId, id } = parseBody(OpenOjtEvidenceParams, req.params);
  assertSelf(req, userId);
  const removed = await db.transaction(async (tx) => {
    const [row] = await tx.select().from(files).where(owned(userId, id));
    if (!row) return;
    await editable(tx, userId, row, true);
    const [deleted] = await tx.delete(files).where(owned(userId, id)).returning();
    if (deleted?.ready) await queueRemoval(tx, deleted.objectPath, userId, deleted.size);
    return deleted;
  });
  if (removed?.ready) await deleteStored(removed.objectPath);
  res.sendStatus(204);
});

router.get(`${base}/:id`, async (req, res): Promise<void> => {
  const { userId, id } = parseBody(OpenOjtEvidenceParams, req.params);
  assertSelfOrStaff(req, userId);
  const [row] = await db.select().from(files).where(owned(userId, id));
  if (!row?.ready) throw new HttpError(404, "Evidence not found.");
  await sendObject(req, res, row.objectPath, row.name, !!req.query.download);
});

export default router;
