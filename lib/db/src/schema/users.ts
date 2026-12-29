import { type AnyPgColumn, pgTable, serial, text, timestamp, varchar, jsonb, index, uniqueIndex, integer, boolean } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

export const usersTable = pgTable("users", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email"),
  lastSignInAt: timestamp("last_sign_in_at", { withTimezone: true }),
  // Last time the person used the app while signed in (updated at most every few minutes). Shown on People as "Last login".
  lastActiveAt: timestamp("last_active_at", { withTimezone: true }),
  mobile: text("mobile"),
  city: text("city").notNull(),
  language: text("language").notNull().default("en"),
  role: text("role").notNull(), // admin | supervisor | trainer | qa | viewer | fo
  stage: text("stage"), // ojt | production | null for staff
  status: text("status").notNull().default("active"), // active | retraining | on_hold
  holdReason: text("hold_reason"),
  heldByName: text("held_by_name"),
  heldAt: timestamp("held_at", { withTimezone: true }),
  shadowingFoName: text("shadowing_fo_name"),
  // The FO's in-charge: a supervisor or trainer. Used to send updates/quizzes to "FOs under an IC".
  icId: integer("ic_id").references((): AnyPgColumn => usersTable.id, { onDelete: "set null" }),
  trainerId: integer("trainer_id").references((): AnyPgColumn => usersTable.id, { onDelete: "set null" }),
  // Set when an admin gives a temporary password (or after a code sign-in): the person must choose their own before using the app.
  mustChangePassword: boolean("must_change_password").notNull().default(false),
  ojtCompletedAt: timestamp("ojt_completed_at", { withTimezone: true }),
  productionMovedAt: timestamp("production_moved_at", { withTimezone: true }),
  productionMovedByName: text("production_moved_by_name"),
  // FO ID like FOBLR001: FO + city code + number, given automatically and never changed (also when the FO moves city).
  foCode: text("fo_code"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex("users_email_lower").on(sql`lower(${t.email})`), uniqueIndex("users_fo_code").on(t.foCode)]);

// Password hashes live in their own table so person rows (sent to the browser) never carry them.
export const userPasswordsTable = pgTable("user_passwords", {
  userId: integer("user_id").primaryKey().references(() => usersTable.id, { onDelete: "cascade" }),
  hash: text("hash").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

// Required by sign-in: server-side sessions.
export const sessionsTable = pgTable(
  "sessions",
  {
    sid: varchar("sid").primaryKey(),
    sess: jsonb("sess").notNull(),
    expire: timestamp("expire").notNull(),
  },
  (t) => [index("IDX_session_expire").on(t.expire)],
);

// One-time sign-in codes sent by email. Only a hash of the code is stored.
export const loginCodesTable = pgTable(
  "login_codes",
  {
    id: serial("id").primaryKey(),
    email: text("email").notNull(),
    codeHash: text("code_hash").notNull(),
    attempts: integer("attempts").notNull().default(0),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("login_codes_email").on(t.email, t.createdAt)],
);

export type UserRow = typeof usersTable.$inferSelect;
