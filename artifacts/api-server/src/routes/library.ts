import { ObjectStorageService } from "../lib/objectStorage";
import { removeFiles, deleteStored } from "../lib/stored-files";
import { Router, type IRouter } from "express";
import { and, asc, eq, ilike, isNull, or, sql, type SQL } from "drizzle-orm";
import { db, libraryItemsTable, libraryBatchesTable, libraryAcksTable } from "@workspace/db";
import { AddLibraryVersionBody, CreateLibraryItemBody, CreateLibraryUploadsBody, ListLibraryItemsQueryParams } from "@workspace/api-zod";
import { langName } from "../lib/versions";
import { parseBody, getStaff, logActivity, intParam, HttpError } from "../lib/http";
import { notifyNewItem, appOrigin } from "../lib/notify";
import { withLibraryDetails } from "../lib/library-items";
import { checkPreviewCapacity, enqueuePreviews } from "../lib/preview-jobs";
import { needsPreview, queuePreviews } from "../lib/preview";

const router: IRouter = Router();
const storage = new ObjectStorageService();

function assertLibraryWrite(role: string, supervisorOnly: boolean) {
  if (supervisorOnly && role !== "admin" && role !== "trainer") {
    throw new HttpError(403, "Only trainers and admins can manage supervisor-only files");
  }
}

async function acceptFile(userId: number, f: { filePath: string; mimeType: string; fileSize: number }) {
  const upload = await storage.consumeUpload(f.filePath, "library", userId, f.mimeType || "application/octet-stream", 500 * 1024 * 1024, f.fileSize);
  f.filePath = upload.objectPath;
}

/** Groups what was just added so FOs get one email and one 72-hour deadline for it. */
async function startBatch(req: Parameters<typeof appOrigin>[0], actorName: string, topic: string, itemIds: number[], title: string) {
  const [batch] = await db.insert(libraryBatchesTable).values({ topic, itemIds, createdByName: actorName }).returning();
  await notifyNewItem({ kind: "library", refId: batch.id, title, appUrl: appOrigin(req), detail: `Topic: ${topic}` });
}

function contentTypeFor(mime: string, name: string) {
  const ext = name.split(".").pop()?.toLowerCase() ?? "";
  if (mime === "application/pdf" || ext === "pdf") return "pdf";
  if (mime.startsWith("image/") || ["jpg", "jpeg", "png", "gif", "webp", "heic"].includes(ext)) return "image";
  if (mime.startsWith("video/") || ["mp4", "m4v", "mov", "webm", "3gp"].includes(ext)) return "video";
  if (mime.includes("presentation") || mime.includes("powerpoint") || ["ppt", "pptx", "key", "odp"].includes(ext)) return "slides";
  return "document";
}

router.get("/library", async (req, res): Promise<void> => {
  const q = parseBody(ListLibraryItemsQueryParams, req.query);
  const conds: SQL[] = [isNull(libraryItemsTable.parentId)];
  if (req.me!.role === "fo") conds.push(eq(libraryItemsTable.supervisorOnly, false));
  if (q.topic) conds.push(eq(libraryItemsTable.topic, q.topic));
  if (q.search?.trim()) {
    const term = `%${q.search.trim()}%`;
    conds.push(
      or(
        ilike(libraryItemsTable.title, term),
        ilike(libraryItemsTable.body, term),
        ilike(libraryItemsTable.topic, term),
        ilike(libraryItemsTable.folder, term),
        ilike(libraryItemsTable.fileName, term),
        // ...or one of its language versions matches.
        sql`exists (select 1 from library_items v where v.parent_id = ${libraryItemsTable.id} and (v.title ilike ${term} or v.body ilike ${term}))`,
      )!,
    );
  }
  const items = await db
    .select()
    .from(libraryItemsTable)
    .where(and(...conds))
    .orderBy(asc(libraryItemsTable.topic), sql`${libraryItemsTable.folder} nulls first`, asc(libraryItemsTable.title));
  res.json(await withLibraryDetails(items, req.me!.id));
});

router.get("/library/topics", async (req, res): Promise<void> => {
  const rows = await db
    .select({ topic: libraryItemsTable.topic, count: sql<number>`count(*)::int` })
    .from(libraryItemsTable)
    .where(and(isNull(libraryItemsTable.parentId), req.me!.role === "fo" ? eq(libraryItemsTable.supervisorOnly, false) : undefined))
    .groupBy(libraryItemsTable.topic)
    .orderBy(asc(libraryItemsTable.topic));
  res.json(rows);
});

router.post("/library", async (req, res): Promise<void> => {
  const body = parseBody(CreateLibraryItemBody, req.body);
  const actor = await getStaff(req);
  const [item] = await db
    .insert(libraryItemsTable)
    .values({ title: body.title.trim(), topic: body.topic.trim(), contentType: body.contentType, body: body.body, contentUrl: body.contentUrl?.trim() || null })
    .returning();
  await logActivity(actor.name, "library_added", `Added "${item.title}" to the library (${item.topic})`);
  await startBatch(req, actor.name, item.topic, [item.id], item.title);
  res.status(201).json({ ...item, versions: [] });
});

router.post("/library/upload", async (req, res): Promise<void> => {
  const body = parseBody(CreateLibraryUploadsBody, req.body);
  const actor = await getStaff(req);
  const topic = body.topic.trim();
  const supervisorOnly = !!body.supervisorOnly;
  assertLibraryWrite(actor.role, supervisorOnly);
  await checkPreviewCapacity(actor.id, body.files.filter(f => needsPreview(f.fileName)).length);
  // Limit concurrent storage rewrites for folder uploads. Only publish complete batches.
  const accepted: string[] = [];
  const items = await (async () => {
    for (let i = 0; i < body.files.length; i += 8) {
      const results = await Promise.allSettled(body.files.slice(i, i + 8).map(async f => {
        await acceptFile(actor.id, f);
        accepted.push(f.filePath);
      }));
      const failure = results.find(r => r.status === "rejected");
      if (failure) throw failure.reason;
    }
    return db.transaction(async tx => {
      const items = await tx
        .insert(libraryItemsTable)
        .values(
          body.files.map((f) => ({
            title: f.fileName.replace(/\.[^.]+$/, "") || f.fileName,
            topic,
            contentType: contentTypeFor(f.mimeType, f.fileName),
            body: "",
            folder: f.folder?.trim().replace(/^\/+|\/+$/g, "") || null,
            fileName: f.fileName,
            filePath: f.filePath,
            fileSize: f.fileSize,
            mimeType: f.mimeType || null,
            previewStatus: needsPreview(f.fileName) ? "pending" : null,
            supervisorOnly,
          })),
        )
        .returning();
      await enqueuePreviews(tx, actor.id, items);
      return items;
    });
  })().catch(async err => {
    for (const path of accepted) await deleteStored(path);
    throw err;
  });
  if (items.some(i => i.previewStatus === "pending")) queuePreviews();
  const folders = new Set(items.map((i) => i.folder?.split("/")[0]).filter(Boolean));
  await logActivity(
    actor.name,
    "library_added",
    `Uploaded ${items.length}${supervisorOnly ? " supervisor-only" : ""} file${items.length === 1 ? "" : "s"}${folders.size ? ` (folder${folders.size === 1 ? "" : "s"} ${[...folders].join(", ")})` : ""} to the library (${topic})`,
  );
  // Supervisor-only files: no FO email and no 72-hour clock.
  if (!supervisorOnly) await startBatch(
    req,
    actor.name,
    topic,
    items.map((i) => i.id),
    items.length === 1 ? items[0].title : `${items.length} new files in ${topic}`,
  );
  res.status(201).json(items.map((i) => ({ ...i, versions: [] })));
});

// A language version is a separate row under the main item. Adding one for a language that already has a version replaces it.
router.post("/library/:itemId/versions", async (req, res): Promise<void> => {
  const parentId = intParam(req, "itemId");
  const actor = await getStaff(req);
  const body = parseBody(AddLibraryVersionBody, req.body);
  const [parent] = await db.select().from(libraryItemsTable).where(eq(libraryItemsTable.id, parentId));
  if (!parent || parent.parentId) throw new HttpError(404, "Library item not found");
  assertLibraryWrite(actor.role, parent.supervisorOnly);
  const f = body.file;
  if (f && needsPreview(f.fileName)) await checkPreviewCapacity(actor.id, 1);
  if (f) await acceptFile(actor.id, f);
  if (!f && !body.body?.trim() && !body.contentUrl?.trim()) throw new HttpError(400, "Add a file, some text or a link for this language");
  const { version, removed } = await db.transaction(async (tx) => {
    const [locked] = await tx.select().from(libraryItemsTable).where(eq(libraryItemsTable.id, parentId)).for("update");
    if (!locked) throw new HttpError(404, "Library item not found");
    assertLibraryWrite(actor.role, locked.supervisorOnly);
    const removed = await tx.delete(libraryItemsTable).where(and(eq(libraryItemsTable.parentId, parentId), eq(libraryItemsTable.language, body.language))).returning();
    const [version] = await tx
      .insert(libraryItemsTable)
      .values({
        parentId,
        language: body.language,
        title: body.title.trim(),
        topic: parent.topic,
        folder: parent.folder,
        supervisorOnly: locked.supervisorOnly,
        contentType: f ? contentTypeFor(f.mimeType, f.fileName) : parent.filePath ? "document" : parent.contentType,
        body: body.body ?? "",
        contentUrl: body.contentUrl?.trim() || null,
        fileName: f?.fileName ?? null,
        filePath: f?.filePath ?? null,
        fileSize: f?.fileSize ?? null,
        mimeType: f?.mimeType || null,
        previewStatus: f && needsPreview(f.fileName) ? "pending" : null,
      })
      .returning();
    await enqueuePreviews(tx, actor.id, [version]);
    return { version, removed };
  }).catch(async err => {
    if (f) await deleteStored(f.filePath);
    throw err;
  });
  await removeFiles(removed);
  if (version.previewStatus === "pending") queuePreviews();
  await logActivity(actor.name, "library_version", `Added the ${langName(body.language)} version of "${parent.title}"`);
  res.status(201).json(version);
});

router.post("/library/:itemId/acknowledge", async (req, res): Promise<void> => {
  const id = intParam(req, "itemId");
  if (req.me!.role !== "fo") throw new HttpError(403, "Only FOs acknowledge library items");
  const [item] = await db.select({ id: libraryItemsTable.id }).from(libraryItemsTable).where(and(eq(libraryItemsTable.id, id), isNull(libraryItemsTable.parentId), eq(libraryItemsTable.supervisorOnly, false)));
  if (!item) throw new HttpError(404, "Library item not found");
  await db.insert(libraryAcksTable).values({ itemId: id, userId: req.me!.id }).onConflictDoNothing();
  res.json({ status: "ok" });
});

router.delete("/library/:itemId", async (req, res): Promise<void> => {
  const id = intParam(req, "itemId");
  const actor = await getStaff(req);
  const [item, ...versions] = await db.transaction(async tx => {
    const [locked] = await tx.select().from(libraryItemsTable).where(eq(libraryItemsTable.id, id)).for("update");
    if (!locked) throw new HttpError(404, "Library item not found");
    assertLibraryWrite(actor.role, locked.supervisorOnly);
    // Capture child paths before the foreign key cascades their deletion.
    const children = await tx.delete(libraryItemsTable).where(eq(libraryItemsTable.parentId, id)).returning();
    await tx.delete(libraryItemsTable).where(eq(libraryItemsTable.id, id));
    return [locked, ...children];
  });
  await removeFiles([item, ...versions]);
  await logActivity(
    actor.name,
    "library_removed",
    item.parentId ? `Removed the ${langName(item.language)} version "${item.title}"` : `Removed "${item.title}" from the library (${item.topic})`,
  );
  res.json({ status: "ok" });
});

export default router;
