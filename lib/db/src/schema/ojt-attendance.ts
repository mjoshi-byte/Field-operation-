import { date, integer, pgTable, serial, uniqueIndex, timestamp } from "drizzle-orm/pg-core";
import { usersTable } from "./users";

// One login day in India per FO, independent of checklist days and retraining.
export const ojtAttendanceTable = pgTable("ojt_attendance", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").notNull().references(() => usersTable.id, { onDelete: "cascade" }),
  day: date("day", { mode: "string" }).notNull(),
  firstLoginAt: timestamp("first_login_at", { withTimezone: true }).notNull(),
}, t => [uniqueIndex("ojt_attendance_user_day").on(t.userId, t.day)]);
