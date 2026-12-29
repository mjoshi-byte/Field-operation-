import { index, pgTable, serial, text, timestamp } from "drizzle-orm/pg-core";

// One timestamp per failed check and limit scope. Keys are digests, not raw addresses.
export const loginFailuresTable = pgTable("login_failures", {
  id: serial("id").primaryKey(),
  bucket: text("bucket").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
}, (t) => [index("login_failure_bucket").on(t.bucket, t.expiresAt), index("login_failure_expiry").on(t.expiresAt)]);
