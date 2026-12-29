import { bigint, index, integer, pgTable, text, timestamp } from "drizzle-orm/pg-core";

export const uploadReservationsTable = pgTable("upload_reservations", {
  path: text("path").primaryKey(),
  userId: integer("user_id").notNull(),
  bytes: bigint("bytes", { mode: "number" }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  checkAfter: timestamp("check_after", { withTimezone: true }).notNull(),
}, t => [index("reservation_owner_idx").on(t.userId), index("reservation_expiry_idx").on(t.checkAfter)]);
