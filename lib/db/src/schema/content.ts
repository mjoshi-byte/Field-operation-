import { type AnyPgColumn, pgTable, serial, bigint, text, timestamp, integer, jsonb, boolean, uniqueIndex } from "drizzle-orm/pg-core";
import { usersTable } from "./users";
import { sql } from "drizzle-orm";

export type StoredQuestion = { question: string; options: string[]; correctIndex: number };
/** Other-language versions, keyed by language code (hi, kn, te, mr). English is the main row. */
export type QuizVersions = Record<string, { title: string; description: string | null; questions: StoredQuestion[] }>;
export type UpdateVersions = Record<string, { title: string; description: string; body: string }>;
/** Library items attached to an update. The title is kept so a later-removed item can still be named. */
/** Who an update or quiz goes to. all=true: every FO. Otherwise the union of picked FOs, FOs under picked ICs, and FOs in picked cities. */
/** supervisors=true: a quiz for supervisors only (every current supervisor; FOs never see it). */
export type Audience = { all: boolean; userIds: number[]; icIds: number[]; cities: string[]; stage?: "ojt" | "production" | null; supervisors?: boolean };
export const ALL_FOS: Audience = { all: true, userIds: [], icIds: [], cities: [] };
export type UpdateAttachment = { itemId: number; title: string };

export const quizzesTable = pgTable("quizzes", {
  id: serial("id").primaryKey(),
  title: text("title").notNull(),
  description: text("description"),
  kind: text("kind").notNull(), // ojt_final | update | standalone
  passMark: integer("pass_mark").notNull().default(70),
  allowRetake: boolean("allow_retake").notNull().default(true),
  questions: jsonb("questions").$type<StoredQuestion[]>().notNull(),
  versions: jsonb("versions").$type<QuizVersions>().notNull().default({}),
  audience: jsonb("audience").$type<Audience>().notNull().default(ALL_FOS),
  // FOs resolved from the audience at publish time; null = every FO.
  recipientIds: jsonb("recipient_ids").$type<number[] | null>(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const quizAttemptsTable = pgTable("quiz_attempts", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").notNull().references(() => usersTable.id, { onDelete: "cascade" }),
  quizId: integer("quiz_id").notNull().references(() => quizzesTable.id, { onDelete: "cascade" }),
  answers: jsonb("answers").$type<number[]>().notNull(),
  score: integer("score").notNull(),
  language: text("language").notNull().default("en"), // version the FO took

  passed: boolean("passed").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const updatesTable = pgTable("updates", {
  id: serial("id").primaryKey(),
  title: text("title").notNull(),
  description: text("description").notNull(),
  body: text("body").notNull(),
  contentType: text("content_type").notNull(),
  contentUrl: text("content_url"),
  quizId: integer("quiz_id").notNull().references(() => quizzesTable.id),
  versions: jsonb("versions").$type<UpdateVersions>().notNull().default({}),
  attachments: jsonb("attachments").$type<UpdateAttachment[]>().notNull().default([]),
  audience: jsonb("audience").$type<Audience>().notNull().default(ALL_FOS),
  // FOs resolved from the audience at publish time; null = every FO.
  recipientIds: jsonb("recipient_ids").$type<number[] | null>(),
  publishedByName: text("published_by_name").notNull(),
  publishedAt: timestamp("published_at", { withTimezone: true }).notNull().defaultNow(),
});

export const updateReceiptsTable = pgTable(
  "update_receipts",
  {
    id: serial("id").primaryKey(),
    updateId: integer("update_id").notNull().references(() => updatesTable.id, { onDelete: "cascade" }),
    userId: integer("user_id").notNull().references(() => usersTable.id, { onDelete: "cascade" }),
    openedAt: timestamp("opened_at", { withTimezone: true }),
    acknowledgedAt: timestamp("acknowledged_at", { withTimezone: true }),
  },
  (t) => [uniqueIndex("update_receipts_update_user").on(t.updateId, t.userId)],
);

export const libraryItemsTable = pgTable("library_items", {
  id: serial("id").primaryKey(),
  // A language version is its own row pointing at the main (English) item; acks, batches and emails use the main item only.
  parentId: integer("parent_id").references((): AnyPgColumn => libraryItemsTable.id, { onDelete: "cascade" }),
  language: text("language").notNull().default("en"),
  title: text("title").notNull(),
  topic: text("topic").notNull(),
  contentType: text("content_type").notNull(),
  body: text("body").notNull(),
  contentUrl: text("content_url"),
  folder: text("folder"),
  fileName: text("file_name"),
  filePath: text("file_path"),
  fileSize: integer("file_size"),
  mimeType: text("mime_type"),
  // Slides/Word files are converted on the server to a PDF so they can be shown inside the app.
  previewPath: text("preview_path"),
  previewStatus: text("preview_status"), // null (not needed) | pending | ready | failed
  // Only staff see it (made for supervisors); FOs never see it, aren't emailed and don't acknowledge it.
  supervisorOnly: boolean("supervisor_only").notNull().default(false),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const activityTable = pgTable("activity_log", {
  id: serial("id").primaryKey(),
  actorName: text("actor_name").notNull(),
  action: text("action").notNull(),
  summary: text("summary").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// One row per library upload batch (or single written guide) so FOs get one email and one 72-hour deadline per batch.
export const libraryBatchesTable = pgTable("library_batches", {
  id: serial("id").primaryKey(),
  topic: text("topic").notNull(),
  itemIds: jsonb("item_ids").$type<number[]>().notNull(),
  createdByName: text("created_by_name").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// Which FO has read and acknowledged which library item (PDFs must be scrolled to the end first).
export const libraryAcksTable = pgTable(
  "library_acks",
  {
    id: serial("id").primaryKey(),
    itemId: integer("item_id").notNull().references(() => libraryItemsTable.id, { onDelete: "cascade" }),
    userId: integer("user_id").notNull().references(() => usersTable.id, { onDelete: "cascade" }),
    acknowledgedAt: timestamp("acknowledged_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("library_acks_item_user").on(t.itemId, t.userId)],
);

// Email log: one row per item per stage ("new" = sent to FOs, "overdue" = sent to supervisors/admins). Keeps sending idempotent.
export const notificationsTable = pgTable(
  "notifications",
  {
    id: serial("id").primaryKey(),
    kind: text("kind").notNull(), // update | quiz | library
    refId: integer("ref_id").notNull(), // updateId | quizId | libraryBatchId
    stage: text("stage").notNull(), // new | overdue
    title: text("title").notNull(),
    appUrl: text("app_url").notNull(),
    recipients: integer("recipients").notNull().default(0),
    error: text("error"),
    // Addresses a "new" email has not reached yet; retried automatically every 10 minutes until the 72 hours are up.
    unsentEmails: text("unsent_emails").array(),
    sentAt: timestamp("sent_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("notifications_kind_ref_stage").on(t.kind, t.refId, t.stage)],
);

// Rig media: Production FOs upload 8 videos/photos per rig IC per shift, in order. QA/admin approve (file is
// copied into the city's Google Drive folder and removed from App Storage) or reject with a reason.
export const rigMediaTable = pgTable("rig_media", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").references(() => usersTable.id, { onDelete: "set null" }),
  foName: text("fo_name").notNull(),
  city: text("city").notNull(),
  shift: text("shift").notNull(), // day | night
  icNumber: text("ic_number").notNull(), // IC-###
  icName: text("ic_name"), // every city (Drive folder: City / IC name / date / IC-###)
  mediaType: text("media_type").notNull(), // pre_check ... sd_card_image
  dateFolder: text("date_folder").notNull(), // YYYY-MM-DD (India time, with the shift roll-back rules)
  fileName: text("file_name").notNull(),
  contentType: text("content_type").notNull(),
  fileSize: bigint("file_size", { mode: "number" }).notNull(),
  objectPath: text("object_path"), // App Storage copy; null once it has gone to Drive or was rejected
  status: text("status").notNull().default("pending"), // pending | saving | approved | rejected
  reviewNote: text("review_note"),
  reviewedById: integer("reviewed_by_id").references(() => usersTable.id, { onDelete: "set null" }),
  reviewedByName: text("reviewed_by_name"),
  reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
  savingHeartbeatAt: timestamp("saving_heartbeat_at", { withTimezone: true }),
  driveFileId: text("drive_file_id"),
  driveLink: text("drive_link"),
  driveError: text("drive_error"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("rig_media_active_item").on(t.city, t.icNumber, t.dateFolder, t.mediaType)
    .where(sql`${t.status} <> 'rejected'`),
]);
export type RigMediaRow = typeof rigMediaTable.$inferSelect;

/**
 * The Google work account the app uses for Gmail, Drive and Sheets, connected by an admin with the app's own
 * Google keys (one row, id 1). **Why:** the Replit Google connections kept failing to reconnect (December 2026).
 * Server-only: the refresh token is never sent to the browser.
 */
export const googleConnectionTable = pgTable("google_connection", {
  id: integer("id").primaryKey(),
  email: text("email").notNull(),
  refreshToken: text("refresh_token").notNull(),
  scopes: text("scopes").notNull(),
  connectedById: integer("connected_by_id").references(() => usersTable.id, { onDelete: "set null" }),
  connectedByName: text("connected_by_name"),
  lastError: text("last_error"),
  // Rig media Drive folder, city folders and report Sheet in the connected account (null = the original company ones).
  rigFolders: jsonb("rig_folders").$type<{ rootId: string; cities: Record<string, string>; sheetId: string }>(),
  connectedAt: timestamp("connected_at", { withTimezone: true }).notNull().defaultNow(),
});
export type GoogleConnectionRow = typeof googleConnectionTable.$inferSelect;
