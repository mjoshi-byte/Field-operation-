import { index, integer, pgTable, timestamp } from "drizzle-orm/pg-core";
import { libraryItemsTable } from "./content";

// Status lives on the Library row. Keep claim history until the item is removed.
export const previewJobsTable = pgTable("preview_jobs", {
  itemId: integer("item_id").primaryKey().references(() => libraryItemsTable.id, { onDelete: "cascade" }),
  uploaderId: integer("uploader_id").notNull(),
  attempts: integer("attempts").notNull().default(0),
  claimedAt: timestamp("claimed_at", { withTimezone: true }),
  leaseUntil: timestamp("lease_until", { withTimezone: true }),
}, t => [index("preview_uploader_idx").on(t.uploaderId, t.claimedAt)]);
