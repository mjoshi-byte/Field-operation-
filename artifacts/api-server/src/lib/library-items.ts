import { eq, inArray } from "drizzle-orm";
import { db, libraryItemsTable, libraryBatchesTable, libraryAcksTable } from "@workspace/db";
import { VERSION_LANGS } from "./versions";
import { deadlineFrom } from "./http";

type ItemRow = typeof libraryItemsTable.$inferSelect;

/** Adds the person's acknowledgement, the 72-hour deadline and the language versions to main Library items. */
export async function withLibraryDetails(items: ItemRow[], userId: number) {
  if (!items.length) return [];
  const ids = items.map((i) => i.id);
  const acks = new Map(
    (await db.select().from(libraryAcksTable).where(eq(libraryAcksTable.userId, userId))).map((a) => [a.itemId, a.acknowledgedAt]),
  );
  const deadlineOf = new Map<number, Date>();
  for (const b of await db.select().from(libraryBatchesTable)) for (const id of b.itemIds) deadlineOf.set(id, deadlineFrom(b.createdAt));
  const versionsOf = new Map<number, ItemRow[]>();
  for (const v of await db.select().from(libraryItemsTable).where(inArray(libraryItemsTable.parentId, ids))) {
    versionsOf.set(v.parentId!, [...(versionsOf.get(v.parentId!) ?? []), v]);
  }
  return items.map((i) => ({
    ...i,
    acknowledgedAt: acks.get(i.id) ?? null,
    deadline: deadlineOf.get(i.id) ?? null,
    versions: (versionsOf.get(i.id) ?? []).sort((a, b) => VERSION_LANGS.indexOf(a.language as never) - VERSION_LANGS.indexOf(b.language as never)),
  }));
}
