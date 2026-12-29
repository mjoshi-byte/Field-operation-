import type { Request } from "express";
import { drizzle } from "drizzle-orm/node-postgres";
import { and, eq, gt, inArray, isNotNull, isNull, lte, or } from "drizzle-orm";
import {
  db, pool, ojtAttemptsTable, usersTable, updatesTable, quizzesTable, quizAttemptsTable, libraryBatchesTable, libraryItemsTable, libraryAcksTable, notificationsTable,
  type UserRow,
} from "@workspace/db";
import { sendEmail, validEmail } from "./email";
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

async function emailsOf(roles: string[], onlyIds?: number[] | null) {
  if (onlyIds && !onlyIds.length) return [];
  const rows = await db
    .select({ email: usersTable.email })
    .from(usersTable)
    .where(onlyIds ? and(inArray(usersTable.role, roles), inArray(usersTable.id, onlyIds)) : inArray(usersTable.role, roles));
  return [...new Set(rows.map((r) => r.email?.trim().toLowerCase()).filter((e): e is string => !!e))];
}

/** Await the durable enqueue before replying. Gmail can then run independently. */
export async function notifyNewItem(opts: { kind: NotifyKind; refId: number; title: string; appUrl: string; detail?: string; recipientIds?: number[] | null }) {
  const { kind, refId, title, appUrl, detail } = opts;
  const to = await emailsOf(["fo"], opts.recipientIds);
  const [row] = await db.insert(notificationsTable).values({
    kind, refId, stage: "new", title, appUrl, unsentEmails: to.length ? to : null,
  }).onConflictDoNothing().returning();
  if (row && to.length) void deliver(row, newItemEmail(row, detail), to);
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

// One worker per process leaves pool capacity for Gmail and the checkpoint writes.
// The database, not this promise, holds the queue across process restarts.
let worker = Promise.resolve();
function deliver(row: NotificationRow, message: { subject: string; html: string }, eligible: string[]) {
  worker = worker.then(async () => {
    // Session lock rather than a transaction: every successful batch must commit independently.
    const client = await pool.connect();
    const locked = drizzle(client);
    const onError = (err: Error) => logger.error({ err, id: row.id }, "Notification database connection lost");
    client.on("error", onError);
    const key = [-1, row.id]; // negative namespace, separate from user/quiz locks
    let discard = true;
    try {
      const lock = await client.query("select pg_try_advisory_lock($1, $2) as acquired", key);
      if (!lock.rows[0].acquired) { discard = false; return; }
      try {
        const [fresh] = await locked.select().from(notificationsTable).where(eq(notificationsTable.id, row.id));
        if (!fresh?.unsentEmails?.length) return;
        const allowed = new Set(eligible);
        const to = fresh.unsentEmails.filter(e => allowed.has(e));
        await sendPending(to, message, async (remaining, reached, error) => {
          await locked.update(notificationsTable).set({
            recipients: fresh.recipients + reached,
            unsentEmails: remaining.length ? remaining : null,
            error: remaining.length ? error ?? "Delivery pending" : null,
          }).where(eq(notificationsTable.id, row.id));
        });
      } finally {
        await client.query("select pg_advisory_unlock($1, $2)", key);
        discard = false;
      }
    } finally {
      client.off("error", onError);
      client.release(discard);
    }
  }).catch(err => logger.error({ err, id: row.id }, "Notification delivery interrupted; will retry"));
  return worker;
}

export async function sendPending(to: string[], message: { subject: string; html: string },
  checkpoint: (remaining: string[], reached: number, error: string | null) => Promise<void>) {
  // A mistyped address must not prevent delivery to the rest of its batch.
  const failed = to.filter(address => !validEmail(address));
  const total = to.length;
  to = to.filter(validEmail);
  let error: string | null = failed.length ? "Invalid recipient address" : null;
  if (!to.length) await checkpoint(failed, 0, error);
  for (let i = 0; i < to.length; i += BCC_CHUNK) {
    const chunk = to.slice(i, i + BCC_CHUNK);
    try {
      await sendEmail({ ...message, to: chunk }, true);
    } catch (err) {
      failed.push(...chunk);
      error ??= `Delivery failed (will retry): ${(err as Error).message}`;
      logger.error({ err }, "Notification batch failed; will retry");
    }
    const remaining = failed.concat(to.slice(i + BCC_CHUNK));
    await checkpoint(remaining, total - remaining.length, error);
  }
}

async function retryUnsentEmails() {
  const cutoff = new Date(Date.now() - DEADLINE_MS);
  const rows = await db.select().from(notificationsTable).where(and(
    isNotNull(notificationsTable.unsentEmails),
    or(eq(notificationsTable.stage, "restart"), and(eq(notificationsTable.stage, "new"), gt(notificationsTable.sentAt, cutoff))),
  ));
  for (const n of rows) {
    if (n.stage === "restart") await notifyOjtRestart(n);
    else await deliver(n, newItemEmail(n), await emailsOf(["fo"]));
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

/** Persist alongside the archived run, using its id to rebuild the email on retry. */
export async function queueOjtRestart(tx: Parameters<Parameters<typeof db.transaction>[0]>[0], user: UserRow, attemptId: number, appUrl: string) {
  const ids = user.icId == null ? [user.id] : [user.id, user.icId];
  const people = await tx.select({ email: usersTable.email }).from(usersTable).where(inArray(usersTable.id, ids));
  const to = [...new Set(people.map(p => p.email?.trim().toLowerCase()).filter((e): e is string => !!e))];
  if (!to.length) {
    logger.warn({ attemptId }, "OJT restart email skipped: no FO or IC email");
    return;
  }
  const [row] = await tx.insert(notificationsTable).values({
    kind: "ojt", stage: "restart", refId: attemptId, title: user.name, appUrl, unsentEmails: to,
  }).returning();
  return row;
}

export async function notifyOjtRestart(n: NotificationRow) {
  const [run] = await db.select().from(ojtAttemptsTable).where(eq(ojtAttemptsTable.id, n.refId));
  const [fo] = run ? await db.select().from(usersTable).where(eq(usersTable.id, run.userId)) : [];
  if (!fo || (run.result !== "fail" && run.result !== "retraining")) {
    await db.update(notificationsTable).set({ unsentEmails: null, error: "Attempt removed" }).where(eq(notificationsTable.id, n.id));
    return;
  }
  const [ic] = fo.icId == null ? [] : await db.select().from(usersTable).where(eq(usersTable.id, fo.icId));
  const eligible = [fo.email, ic?.email].map(e => e?.trim().toLowerCase() ?? "");
  await deliver(n, ojtRestartEmail({ ...run, result: run.result, foName: n.title, appUrl: n.appUrl }), eligible);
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
    const escalated = await db.select().from(notificationsTable).where(eq(notificationsTable.stage, "overdue"));
    const existing = new Map(escalated.map(e => [`${e.kind}:${e.refId}`, e]));
    for (const n of started) {
      const old = existing.get(`${n.kind}:${n.refId}`);
      if (old && !old.unsentEmails && (!old.error || old.error === "Item was removed")) continue;
      const kind = n.kind as NotifyKind;
      const pending = await pendingFos(kind, n.refId, n.sentAt);
      const to = pending?.length ? await emailsOf(STAFF_ROLES) : [];
      const state = {
        unsentEmails: to.length ? to : null,
        error: pending === null ? "Item was removed" : to.length ? "Delivery pending" : null,
      };
      let row = old;
      if (!old) {
        [row] = await db.insert(notificationsTable).values({
          kind, refId: n.refId, stage: "overdue", title: n.title, appUrl: n.appUrl, ...state,
        }).onConflictDoNothing().returning();
      } else if (!old.unsentEmails && old.error) {
        // Upgrade legacy failed sends in place, never delete another worker's claim.
        [row] = await db.update(notificationsTable).set(state).where(and(
          eq(notificationsTable.id, old.id), eq(notificationsTable.error, old.error), isNull(notificationsTable.unsentEmails),
        )).returning();
      }
      if (!row?.unsentEmails) continue;
      if (!pending?.length) {
        await deliver(row, { subject: "", html: "" }, []);
        continue;
      }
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
      await deliver(row, { subject, html }, to);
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
