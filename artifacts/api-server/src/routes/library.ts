import { Router, type IRouter } from "express";
import { and, asc, eq, ilike, isNull, or, sql, type SQL } from "drizzle-orm";
import { db, libraryItemsTable, libraryBatchesTable, libraryAcksTable } from "@workspace/db";
import { AddLibraryVersionBody, CreateLibraryItemBody, CreateLibraryUploadsBody, ListLibraryItemsQueryParams } from "@workspace/api-zod";
import { langName } from "../lib/versions";
import { parseBody, getStaff, logActivity, intParam, HttpError } from "../lib/http";
import { notifyNewItem, appOrigin } from "../lib/notify";
import { withLibraryDetails } from "../lib/library-items";
import { needsPreview, queuePreviews, resumePreviews } from "../lib/preview";

const router: IRouter = Router();

/** Groups what was just added so FOs get one email and one 72-hour deadline for it. */
async function startBatch(req: Parameters<typeof appOrigin>[0], actorName: string, topic: string, itemIds: number[], title: string) {
  const [batch] = await db.insert(libraryBatchesTable).values({ topic, itemIds, createdByName: actorName }).returning();
  notifyNewItem({ kind: "library", refId: batch.id, title, appUrl: appOrigin(req), detail: `Topic: ${topic}` });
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
  // Restart any slide/Word conversions that were interrupted (e.g. the server slept).
  resumePreviews().catch((err) => req.log.error({ err }, "Could not resume file conversions"));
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
  if (supervisorOnly && !["admin", "trainer"].includes(actor.role)) throw new HttpError(403, "Only trainers and admins can upload supervisor-only files");
  for (const f of body.files) {
    if (!f.filePath.startsWith("/objects/")) throw new HttpError(400, `Upload for ${f.fileName} did not finish`);
  }
  const items = await db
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
  queuePreviews(items.filter((i) => i.previewStatus === "pending").map((i) => i.id));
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
  const f = body.file;
  if (f && !f.filePath.startsWith("/objects/")) throw new HttpError(400, `Upload for ${f.fileName} did not finish`);
  if (!f && !body.body?.trim() && !body.contentUrl?.trim()) throw new HttpError(400, "Add a file, some text or a link for this language");
  const [version] = await db.transaction(async (tx) => {
    await tx.delete(libraryItemsTable).where(and(eq(libraryItemsTable.parentId, parentId), eq(libraryItemsTable.language, body.language)));
    return tx
      .insert(libraryItemsTable)
      .values({
        parentId,
        language: body.language,
        title: body.title.trim(),
        topic: parent.topic,
        folder: parent.folder,
        supervisorOnly: parent.supervisorOnly,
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
  });
  if (version.previewStatus === "pending") queuePreviews([version.id]);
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
  const [item] = await db.delete(libraryItemsTable).where(eq(libraryItemsTable.id, id)).returning();
  if (!item) throw new HttpError(404, "Library item not found");
  await logActivity(
    actor.name,
    "library_removed",
    item.parentId ? `Removed the ${langName(item.language)} version "${item.title}"` : `Removed "${item.title}" from the library (${item.topic})`,
  );
  res.json({ status: "ok" });
});

export default router;
