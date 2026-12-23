import type { Request } from "express";
import { and, eq, gt, inArray, isNotNull, lte } from "drizzle-orm";
import {
  db, usersTable, updatesTable, quizzesTable, quizAttemptsTable, libraryBatchesTable, libraryItemsTable, libraryAcksTable, notificationsTable,
  type UserRow,
} from "@workspace/db";
import { sendEmail } from "./email";
import { DEADLINE_MS } from "./http";
import { logger } from "./logger";
import { quizReaches } from "./audience";

export type NotifyKind = "update" | "quiz" | "library";
const BCC_CHUNK = 90;
const STAFF_ROLES = ["admin", "supervisor"];

/** Public address of the app, taken from the request that published the item (works in preview and when published). */
export function appOrigin(req: Request): string {
  const proto = (req.headers["x-forwarded-proto"] as string | undefined)?.split(",")[0] || "https";
  const host = (req.headers["x-forwarded-host"] as string | undefined) || req.headers.host || "localhost";
  return `${proto}://${host}`;
}

function esc(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

function linkFor(kind: NotifyKind, refId: number, appUrl: string) {
  if (kind === "update") return `${appUrl}/fo/updates/${refId}`;
  if (kind === "quiz") return `${appUrl}/fo/quizzes/${refId}`;
  return `${appUrl}/fo/library`;
}

const KIND_LABEL: Record<NotifyKind, string> = { update: "update", quiz: "quiz", library: "library files" };
const TASK: Record<NotifyKind, string> = {
  update: "open it, acknowledge it and pass its quiz",
  quiz: "take the quiz and pass it",
  library: "read every new file and tap Acknowledge",
};

function layout(inner: string) {
  return `<div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;color:#1c2135">
  <div style="background:#294eb2;color:#ffffff;padding:16px 20px;border-radius:10px 10px 0 0;font-weight:bold;font-size:18px">FO Training &amp; OJT</div>
  <div style="border:2px solid #294eb2;border-top:0;padding:20px;border-radius:0 0 10px 10px">${inner}</div></div>`;
}

function button(href: string, label: string) {
  return `<p style="margin:24px 0"><a href="${esc(href)}" style="background:#294eb2;color:#ffffff;padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:bold">${esc(label)}</a></p>`;
}

/** Sends in Bcc batches. One failed batch doesn't stop the rest; throws only if every batch failed. */
async function sendBcc(to: string[], subject: string, html: string) {
  const r = await sendBccEach(to, subject, html);
  if (r.failed.length === to.length && r.error) throw new Error(r.error);
}

/** Sends in Bcc batches and reports which addresses were not reached, so they can be retried without emailing anyone twice. */
async function sendBccEach(to: string[], subject: string, html: string): Promise<{ failed: string[]; error: string | null }> {
  const failed: string[] = [];
  let error: string | null = null;
  for (let i = 0; i < to.length; i += BCC_CHUNK) {
    const chunk = to.slice(i, i + BCC_CHUNK);
    try {
      await sendEmail({ to: chunk, subject, html });
    } catch (err) {
      failed.push(...chunk);
      error ??= (err as Error).message;
    }
  }
  return { failed, error };
}

async function emailsOf(roles: string[], onlyIds?: number[] | null) {
  if (onlyIds && !onlyIds.length) return [];
  const rows = await db
    .select({ email: usersTable.email })
    .from(usersTable)
    .where(onlyIds ? and(inArray(usersTable.role, roles), inArray(usersTable.id, onlyIds)) : inArray(usersTable.role, roles));
  return [...new Set(rows.map((r) => r.email?.trim().toLowerCase()).filter((e): e is string => !!e))];
}

/**
 * Emails the FOs an item was sent to (every FO when recipientIds is null/absent) about a newly published item. Runs in the background; never blocks or fails the publish.
 * The "new" row also starts the 72-hour clock that the overdue check uses.
 */
export function notifyNewItem(opts: { kind: NotifyKind; refId: number; title: string; appUrl: string; detail?: string; recipientIds?: number[] | null }) {
  void (async () => {
    const { kind, refId, title, appUrl, detail } = opts;
    const [row] = await db.insert(notificationsTable).values({ kind, refId, stage: "new", title, appUrl }).onConflictDoNothing().returning();
    if (!row) return;
    const to = await emailsOf(["fo"], opts.recipientIds);
    await sendNewItemEmail(row, to, detail);
  })().catch((err) => logger.error({ err }, "notifyNewItem crashed"));
}

function newItemEmail(n: { kind: string; refId: number; title: string; appUrl: string; sentAt: Date }, detail?: string) {
  const kind = n.kind as NotifyKind;
  const due = new Date(n.sentAt.getTime() + DEADLINE_MS);
  const dueText = due.toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" });
  const subject = `New ${KIND_LABEL[kind]}: ${n.title} — complete within 72 hours`;
  const html = layout(`
      <p style="font-size:16px">There is a new ${KIND_LABEL[kind]} for you:</p>
      <p style="font-size:20px;font-weight:bold;margin:8px 0">${esc(n.title)}</p>
      ${detail ? `<p style="color:#4a5d61">${esc(detail)}</p>` : ""}
      <p>Please ${TASK[kind]} within <b>72 hours</b> — by <b>${esc(dueText)}</b> (IST). If it isn't done in time, your supervisor will be told.</p>
      ${button(linkFor(kind, n.refId, n.appUrl), "Open in FO Training")}`);
  return { subject, html };
}

type NotificationRow = typeof notificationsTable.$inferSelect;

/**
 * Emails `to` about a "new" item and records the result. Addresses not reached are saved on the row and
 * retried by retryUnsentEmails, so a Gmail outage or refusal never silently drops an email.
 */
async function sendNewItemEmail(n: NotificationRow, to: string[], detail?: string) {
  const { subject, html } = newItemEmail(n, detail);
  const { failed, error } = to.length ? await sendBccEach(to, subject, html) : { failed: [], error: null };
  const reached = to.length - failed.length;
  await db
    .update(notificationsTable)
    .set({
      recipients: n.recipients + reached,
      error: failed.length ? `${failed.length} of ${to.length} not emailed yet (will retry): ${error}` : null,
      unsentEmails: failed.length ? failed : null,
    })
    .where(eq(notificationsTable.id, n.id));
  if (failed.length) logger.error({ kind: n.kind, refId: n.refId, failed: failed.length, error }, "New-item email failed; will retry");
  else logger.info({ kind: n.kind, refId: n.refId, recipients: reached }, "New-item email sent");
}

/** Retries "new" emails that didn't reach everyone, while their 72 hours are still running. */
async function retryUnsentEmails() {
  const cutoff = new Date(Date.now() - DEADLINE_MS);
  const rows = await db
    .select()
    .from(notificationsTable)
    .where(and(eq(notificationsTable.stage, "new"), isNotNull(notificationsTable.unsentEmails), gt(notificationsTable.sentAt, cutoff)));
  for (const n of rows) {
    if (!n.unsentEmails?.length) continue;
    // Only people still on People (an FO removed since then is skipped).
    const still = new Set(await emailsOf(["fo"]));
    await sendNewItemEmail(n, n.unsentEmails.filter((e) => still.has(e)));
  }
}

export type OjtRestartEmailInput = {
  foName: string;
  attemptNumber: number;
  averagePercent: number;
  result: "retraining" | "fail";
  days: { dayNumber: number; title: string; percent: number | null }[];
  appUrl: string;
};

/** Builds the email telling an FO (and their IC) that the OJT ended in Retraining/Fail and restarts from Day 1. */
export function ojtRestartEmail(o: OjtRestartEmailInput): { subject: string; html: string } {
  const label = o.result === "retraining" ? "Retraining" : "Fail";
  const avg = Math.round(o.averagePercent * 10) / 10;
  const cell = "padding:6px 10px;border-bottom:1px solid #ddd";
  const rows = o.days
    .map((d) => `<tr><td style="${cell}">Day ${d.dayNumber}</td><td style="${cell}">${esc(d.title)}</td><td align="right" style="${cell}">${d.percent == null ? "—" : `${Math.round(d.percent * 10) / 10}%`}</td></tr>`)
    .join("");
  const subject = `OJT result for ${o.foName}: ${label} (${avg}% average) — restarting from Day 1`;
  const html = layout(`
    <p style="font-size:16px">All five OJT days for <b>${esc(o.foName)}</b> have been scored (attempt ${o.attemptNumber}).</p>
    <p style="font-size:20px;font-weight:bold;margin:8px 0">${label} — average ${avg}%</p>
    <p>An average of 90% or more is needed to take the final quiz, so the OJT restarts from <b>Day 1</b>. These scores are kept as a past attempt.</p>
    <table style="border-collapse:collapse;width:100%;font-size:14px"><tr style="background:#f3ead6"><th align="left" style="padding:6px 10px">Day</th><th align="left" style="padding:6px 10px">Topic</th><th align="right" style="padding:6px 10px">Score</th></tr>${rows}</table>
    ${button(`${o.appUrl}/`, "Open FO Training")}`);
  return { subject, html };
}

/**
 * Emails the FO and their IC (one email, both in Bcc) when the OJT ends in Retraining/Fail and restarts.
 * Runs in the background; never blocks or fails the scoring.
 */
export function notifyOjtRestart(o: OjtRestartEmailInput & { foEmail: string | null; icId: number | null }) {
  void (async () => {
    let icEmail: string | null = null;
    if (o.icId != null) {
      const [ic] = await db.select({ email: usersTable.email }).from(usersTable).where(eq(usersTable.id, o.icId));
      icEmail = ic?.email ?? null;
    }
    const to = [...new Set([o.foEmail, icEmail].map((e) => e?.trim().toLowerCase()).filter((e): e is string => !!e))];
    if (!to.length) {
      logger.warn({ foName: o.foName }, "OJT restart email skipped: no FO or IC email");
      return;
    }
    const { subject, html } = ojtRestartEmail(o);
    try {
      await sendEmail({ to, subject, html });
      logger.info({ foName: o.foName, result: o.result, recipients: to.length }, "OJT restart email sent");
    } catch (err) {
      logger.error({ err, foName: o.foName }, "OJT restart email failed");
    }
  })().catch((err) => logger.error({ err }, "notifyOjtRestart crashed"));
}

export type Pending = { kind: NotifyKind; refId: number; title: string; startedAt: Date; deadline: Date; link: string; pending: Pick<UserRow, "id" | "name" | "city" | "email">[] };

/** FOs who haven't finished an item. Only FOs who existed when the item was sent, and were in its audience, count. Returns null when the item was removed. */
export async function pendingFos(kind: NotifyKind, refId: number, since: Date): Promise<Pick<UserRow, "id" | "name" | "city" | "email">[] | null> {
  const fos = await db
    .select({ id: usersTable.id, name: usersTable.name, city: usersTable.city, email: usersTable.email, role: usersTable.role, stage: usersTable.stage })
    .from(usersTable)
    .where(and(eq(usersTable.role, "fo"), lte(usersTable.createdAt, since)));
  if (!fos.length) return [];
  let done: Set<number>;
  let audience: number[] | null = null;
  let reaches: (f: (typeof fos)[number]) => boolean = () => true;
  if (kind === "update" || kind === "quiz") {
    let quizId = refId;
    if (kind === "update") {
      const [u] = await db.select({ quizId: updatesTable.quizId, recipientIds: updatesTable.recipientIds }).from(updatesTable).where(eq(updatesTable.id, refId));
      if (!u) return null;
      quizId = u.quizId;
      audience = u.recipientIds;
    } else {
      const [q] = await db.select().from(quizzesTable).where(eq(quizzesTable.id, refId));
      if (!q) return null;
      audience = q.recipientIds;
      reaches = (f) => quizReaches(q, f);
    }
    const passed = await db
      .select({ userId: quizAttemptsTable.userId })
      .from(quizAttemptsTable)
      .where(and(eq(quizAttemptsTable.quizId, quizId), eq(quizAttemptsTable.passed, true)));
    done = new Set(passed.map((p) => p.userId));
  } else {
    const [b] = await db.select().from(libraryBatchesTable).where(eq(libraryBatchesTable.id, refId));
    if (!b) return null;
    const live = b.itemIds.length
      ? (await db.select({ id: libraryItemsTable.id }).from(libraryItemsTable).where(inArray(libraryItemsTable.id, b.itemIds))).map((r) => r.id)
      : [];
    if (!live.length) return null;
    const views = await db.select().from(libraryAcksTable).where(inArray(libraryAcksTable.itemId, live));
    const count = new Map<number, number>();
    for (const v of views) count.set(v.userId, (count.get(v.userId) ?? 0) + 1);
    done = new Set([...count.entries()].filter(([, n]) => n >= live.length).map(([u]) => u));
  }
  return fos
    .filter((f) => !done.has(f.id) && (audience === null || audience.includes(f.id)) && reaches(f))
    .map(({ id, name, city, email }) => ({ id, name, city, email }));
}

/** Items whose 72 hours are up, with the FOs who still haven't finished them. */
export async function listOverdue(): Promise<Pending[]> {
  const cutoff = new Date(Date.now() - DEADLINE_MS);
  const started = await db
    .select()
    .from(notificationsTable)
    .where(and(eq(notificationsTable.stage, "new"), lte(notificationsTable.sentAt, cutoff)));
  const out: Pending[] = [];
  for (const n of started) {
    const kind = n.kind as NotifyKind;
    const pending = await pendingFos(kind, n.refId, n.sentAt);
    if (!pending?.length) continue;
    out.push({ kind, refId: n.refId, title: n.title, startedAt: n.sentAt, deadline: new Date(n.sentAt.getTime() + DEADLINE_MS), link: linkFor(kind, n.refId, n.appUrl), pending });
  }
  return out.sort((a, b) => b.deadline.getTime() - a.deadline.getTime());
}

let lastCheck = 0;
let running = false;
const CHECK_EVERY_MS = 10 * 60 * 1000;

/**
 * Once an item's 72 hours are up, emails all supervisors and admins the list of FOs who haven't finished it.
 * Each item is escalated once. Safe to call often; it throttles itself.
 */
export async function checkOverdue(force = false): Promise<void> {
  if (running || (!force && Date.now() - lastCheck < CHECK_EVERY_MS)) return;
  running = true;
  lastCheck = Date.now();
  try {
    await retryUnsentEmails().catch((err) => logger.error({ err }, "Email retry failed"));
    const cutoff = new Date(Date.now() - DEADLINE_MS);
    const started = await db
      .select()
      .from(notificationsTable)
      .where(and(eq(notificationsTable.stage, "new"), lte(notificationsTable.sentAt, cutoff)));
    if (!started.length) return;
    const escalated = await db.select({ id: notificationsTable.id, kind: notificationsTable.kind, refId: notificationsTable.refId, error: notificationsTable.error }).from(notificationsTable).where(eq(notificationsTable.stage, "overdue"));
    // An overdue email that failed (e.g. Gmail disconnected) is tried again: its row is dropped and re-claimed below.
    // **Why:** a failed row that stayed behind blocked every retry, so the warning never cleared (December 2026).
    const failedBefore = new Map(escalated.filter((e) => e.error && e.error !== "Item was removed").map((e) => [`${e.kind}:${e.refId}`, e.id]));
    const seen = new Set(escalated.map((e) => `${e.kind}:${e.refId}`).filter((k) => !failedBefore.has(k)));
    for (const n of started) {
      if (seen.has(`${n.kind}:${n.refId}`)) continue;
      const oldId = failedBefore.get(`${n.kind}:${n.refId}`);
      if (oldId) await db.delete(notificationsTable).where(eq(notificationsTable.id, oldId));
      const kind = n.kind as NotifyKind;
      const pending = await pendingFos(kind, n.refId, n.sentAt);
      // Claim the item first so two checks never email twice.
      const [row] = await db
        .insert(notificationsTable)
        .values({ kind, refId: n.refId, stage: "overdue", title: n.title, appUrl: n.appUrl, error: pending === null ? "Item was removed" : null })
        .onConflictDoNothing()
        .returning();
      if (!row || !pending?.length) continue;
      const to = await emailsOf(STAFF_ROLES);
      const rows = pending
        .map((p) => `<tr><td style="padding:6px 10px;border-bottom:1px solid #ddd">${esc(p.name)}</td><td style="padding:6px 10px;border-bottom:1px solid #ddd">${esc(p.city)}</td><td style="padding:6px 10px;border-bottom:1px solid #ddd">${esc(p.email ?? "")}</td></tr>`)
        .join("");
      const subject = `Overdue: ${pending.length} FO${pending.length === 1 ? "" : "s"} did not finish "${n.title}" in 72 hours`;
      const html = layout(`
        <p style="font-size:16px">The 72 hours for this ${KIND_LABEL[kind]} are up:</p>
        <p style="font-size:20px;font-weight:bold;margin:8px 0">${esc(n.title)}</p>
        <p><b>${pending.length}</b> FO${pending.length === 1 ? " has" : "s have"} not finished it (${TASK[kind]}). Please check with them.</p>
        <table style="border-collapse:collapse;width:100%;font-size:14px"><tr style="background:#f2f6ff"><th align="left" style="padding:6px 10px">Name</th><th align="left" style="padding:6px 10px">City</th><th align="left" style="padding:6px 10px">Email</th></tr>${rows}</table>
        ${button(`${n.appUrl}/staff`, "Open the staff dashboard")}`);
      try {
        if (to.length) await sendBcc(to, subject, html);
        await db.update(notificationsTable).set({ recipients: to.length }).where(eq(notificationsTable.id, row.id));
        logger.info({ kind, refId: n.refId, pending: pending.length, recipients: to.length }, "Overdue email sent");
      } catch (err) {
        // Keep the row with the error so staff see it; the next check drops it and tries again.
        await db.update(notificationsTable).set({ error: (err as Error).message }).where(eq(notificationsTable.id, row.id));
        logger.error({ err, kind, refId: n.refId }, "Overdue email failed; will retry");
      }
    }
  } catch (err) {
    logger.error({ err }, "Overdue check failed");
  } finally {
    running = false;
  }
}

/** Runs the overdue check every 10 minutes while the server is awake. */
export function startOverdueTimer() {
  void checkOverdue(true);
  setInterval(() => void checkOverdue(), CHECK_EVERY_MS).unref();
}
