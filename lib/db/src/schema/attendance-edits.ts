import {
  date,
  index,
  integer,
  pgTable,
  serial,
  text,
  timestamp,
} from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { usersTable } from "./users";

// Append only. The latest edit wins; 'auto' restores the underlying evidence.
export const attendanceEdits = pgTable(
  "attendance_edits",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => usersTable.id, { onDelete: "cascade" }),
    stage: text("stage").notNull(),
    day: date("day", { mode: "string" }).notNull(),
    status: text("status").notNull(),
    reason: text("reason").notNull(),
    editorId: integer("editor_id").notNull(),
    editor: text("editor").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [index("attendance_edits_by_day").on(t.day, t.stage, t.userId)],
);
export const insertAttendanceEdit = createInsertSchema(attendanceEdits).omit({
  id: true,
  createdAt: true,
});
export type AttendanceEditRow = typeof attendanceEdits.$inferSelect;
