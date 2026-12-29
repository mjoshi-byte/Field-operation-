import { eq, or } from "drizzle-orm";
import { db, ojtEvidenceTable, libraryItemsTable as library, rigMediaTable as rigs, type UserRow } from "@workspace/db";
import { HttpError } from "./http";
import { ObjectStorageService } from "./objectStorage";
import { logger } from "./logger";
import { releaseUpload } from "./upload-quota";

const storage = new ObjectStorageService();
export const REVIEWERS = ["qa", "admin"];
export const WATCHERS = ["supervisor", "viewer"];

export function uploadOrigin(origin?: string) {
  if (origin && !/^https?:\/\/[a-z0-9.-]+(:\d+)?$/i.test(origin)) throw new HttpError(400, "Invalid upload origin");
  return origin;
}

export async function references(path: string) {
  const [items, media] = await Promise.all([
    db.select({ supervisorOnly: library.supervisorOnly }).from(library).where(or(eq(library.filePath, path), eq(library.previewPath, path))),
    db.select({ id: rigs.id, userId: rigs.userId }).from(rigs).where(eq(rigs.objectPath, path)),
  ]);
  return { items, media };
}

export function canRead(me: Pick<UserRow, "id" | "role">, { items, media }: Awaited<ReturnType<typeof references>>) {
  // A legacy shared path must satisfy all its restrictions, not just the least restrictive one.
  if (!items.length && !media.length) return false;
  if (items.length && (me.role === "qa" || (me.role === "fo" && items.some(i => i.supervisorOnly)))) return false;
  return REVIEWERS.includes(me.role) || WATCHERS.includes(me.role) || media.every(r => r.userId === me.id);
}

export async function isReferenced(path: string) {
    // OJT has its own access-checked streaming route, not the shared object URL.
    if (path.startsWith("/objects/accepted/ojt/")) {
      const [linked] = await db.select({ id: ojtEvidenceTable.id }).from(ojtEvidenceTable).where(eq(ojtEvidenceTable.objectPath, path)).limit(1);
      if (linked) return true;
    }
    const { items, media } = await references(path);
    return !!(items.length || media.length);
}

// All new references use fresh server-only names, never an existing path.
export async function deleteStored(path: string | null) {
  if (!path) return;
  try {
    if (await isReferenced(path)) return;
    const file = await storage.getObjectEntityFile(path);
    await file.delete();
    if (/^\/objects\/accepted\/(ojt|rig)\//.test(path)) await releaseUpload(path);
  } catch (err) {
    logger.warn({ err, path }, "Could not remove unreferenced file from App Storage");
  }
}

export async function removeFiles(rows: { filePath: string | null; previewPath: string | null }[]) {
  for (const path of new Set(rows.flatMap(r => [r.filePath, r.previewPath]))) await deleteStored(path);
}
