import { boolean, index, pgTable, serial, text, timestamp, integer, jsonb, uniqueIndex, doublePrecision } from "drizzle-orm/pg-core";
import { usersTable } from "./users";

/** One OJT checklist sub-check. The id never changes, so ticks and scores stay attached when the text is edited. */
export type OjtSubcheck = { id: string; text: string };
export type OjtChecklistItem = { title: string; subchecks: OjtSubcheck[] };
export type OjtChecklistDay = { dayNumber: number; title: string; items: OjtChecklistItem[] };

/** The editable five-day checklist (admins edit it in the app). Seeded from the built-in checklist when empty. */
export const ojtChecklistTable = pgTable("ojt_checklist", {
  dayNumber: integer("day_number").primaryKey(),
  title: text("title").notNull(),
  items: jsonb("items").$type<OjtChecklistItem[]>().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  updatedByName: text("updated_by_name"),
});

export const ojtDayProgressTable = pgTable(
  "ojt_day_progress",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id").notNull().references(() => usersTable.id, { onDelete: "cascade" }),
    dayNumber: integer("day_number").notNull(),
    status: text("status").notNull().default("in_progress"), // in_progress | submitted | approved | needs_redo
    checked: jsonb("checked").$type<string[]>().notNull().default([]),
    redoCount: integer("redo_count").notNull().default(0),
    // Trainer's 0-2 score per sub-check id; set when the day is scored (scoring approves the day).
    scores: jsonb("scores").$type<Record<string, number>>(),
    // The checklist the day was scored on, so later checklist edits don't change past scores.
    checklist: jsonb("checklist").$type<OjtChecklistDay>(),
    comment: text("comment"),
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    reviewerName: text("reviewer_name"),
  },
  (t) => [uniqueIndex("ojt_day_progress_user_day").on(t.userId, t.dayNumber)],
);

/** A finished OJT run that ended in Retraining or Fail; the FO then restarted from Day 1. */
export const ojtAttemptsTable = pgTable("ojt_attempts", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").notNull().references(() => usersTable.id, { onDelete: "cascade" }),
  attemptNumber: integer("attempt_number").notNull(),
  averagePercent: doublePrecision("average_percent").notNull(),
  result: text("result").notNull(), // retraining | fail
  days: jsonb("days").$type<{ dayNumber: number; title: string; percent: number | null }[]>().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const ojtEventsTable = pgTable("ojt_events", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").notNull().references(() => usersTable.id, { onDelete: "cascade" }),
  dayNumber: integer("day_number").notNull(),
  action: text("action").notNull(), // submitted | approved | needs_redo | restarted
  comment: text("comment"),
  actorName: text("actor_name").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const certificatesTable = pgTable("certificates", {
  id: serial("id").primaryKey(),
  certificateNumber: text("certificate_number").notNull().unique(),
  userId: integer("user_id").notNull().unique().references(() => usersTable.id, { onDelete: "cascade" }),
  quizScore: integer("quiz_score").notNull(),
  issuedAt: timestamp("issued_at", { withTimezone: true }).notNull().defaultNow(),
});

// Independent of day rows: both automatic and admin restarts delete those rows.
export const ojtEvidenceTable = pgTable("ojt_evidence", {
  id: text("id").primaryKey(),
  userId: integer("user_id").notNull().references(() => usersTable.id, { onDelete: "cascade" }),
  attemptNumber: integer("attempt_number").notNull(),
  dayNumber: integer("day_number").notNull(),
  subcheckId: text("subcheck_id").notNull(),
  label: text("label").notNull(),
  name: text("name").notNull(),
  contentType: text("content_type").notNull(),
  size: integer("size").notNull(),
  objectPath: text("object_path").notNull(),
  ready: boolean("ready").notNull().default(false),
}, t => [index("ojt_evidence_day").on(t.userId, t.attemptNumber, t.dayNumber)]);
