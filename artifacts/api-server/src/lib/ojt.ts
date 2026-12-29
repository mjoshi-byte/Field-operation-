import { notExists, gte, eq, and, inArray, asc, desc } from "drizzle-orm";
import crypto from "crypto";
import {
  db, ojtDayProgressTable, ojtChecklistTable, ojtAttemptsTable, certificatesTable, quizzesTable, quizAttemptsTable, usersTable,
  type OjtChecklistDay, type OjtChecklistItem,
} from "@workspace/db";
import { OJT_CHECKLIST, TOTAL_DAYS } from "./checklist";
import { HttpError } from "./http";

type ProgressRow = typeof ojtDayProgressTable.$inferSelect;

/** Pass mark for the five-day average, and the lower edge of Retraining. Below that is Fail. */
export const PASS_PERCENT = 90;
export const RETRAIN_PERCENT = 80;
export type OjtResult = "pass" | "retraining" | "fail";
/** Judged on the average rounded to one decimal, the same number staff and FOs see (also absorbs float drift). */
export const resultOf = (avg: number): OjtResult => {
  const shown = Math.round(avg * 10) / 10;
  return shown >= PASS_PERCENT ? "pass" : shown >= RETRAIN_PERCENT ? "retraining" : "fail";
};

/** The built-in checklist with ids "itemIndex-subIndex", the keys ticks used before the checklist became editable. */
function defaultChecklist(): OjtChecklistDay[] {
  return OJT_CHECKLIST.map((d) => ({
    dayNumber: d.dayNumber,
    title: d.title,
    items: d.items.map((it, i) => ({ title: it.title, subchecks: it.subchecks.map((text, j) => ({ id: `${i}-${j}`, text })) })),
  }));
}

/** The current checklist (from the database; filled from the built-in one the first time). */
export async function getChecklist(client: Pick<typeof db, "select" | "insert"> = db): Promise<OjtChecklistDay[]> {
  const rows = await client.select().from(ojtChecklistTable).orderBy(asc(ojtChecklistTable.dayNumber));
  if (rows.length) return rows.map((r) => ({ dayNumber: r.dayNumber, title: r.title, items: r.items }));
  const def = defaultChecklist();
  await client.insert(ojtChecklistTable).values(def).onConflictDoNothing();
  return def;
}

type DayInput = { dayNumber: number; title: string; items: { title: string; subchecks: { id?: string; text: string }[] }[] };

/** Replace the checklist. Known sub-check ids are kept; new sub-checks get a fresh id. */
export async function saveChecklist(input: DayInput[], actorName: string): Promise<OjtChecklistDay[]> {
  const current = await getChecklist();
  if (input.length !== TOTAL_DAYS || [...new Set(input.map((d) => d.dayNumber))].sort().join() !== current.map((d) => d.dayNumber).join()) {
    throw new HttpError(400, `The checklist must have exactly ${TOTAL_DAYS} days`);
  }
  const out: OjtChecklistDay[] = input
    .sort((a, b) => a.dayNumber - b.dayNumber)
    .map((d) => {
      const known = new Set(current.find((c) => c.dayNumber === d.dayNumber)!.items.flatMap((i) => i.subchecks.map((s) => s.id)));
      const used = new Set<string>();
      const title = d.title.trim();
      if (!title) throw new HttpError(400, `Day ${d.dayNumber} needs a title`);
      if (!d.items.length) throw new HttpError(400, `Day ${d.dayNumber} needs at least one main item`);
      const items: OjtChecklistItem[] = d.items.map((it, i) => {
        const t = it.title.trim();
        if (!t) throw new HttpError(400, `Day ${d.dayNumber}: main item ${i + 1} needs a title`);
        const subs = it.subchecks.map((s) => ({ id: s.id, text: s.text.trim() })).filter((s) => s.text);
        if (!subs.length) throw new HttpError(400, `Day ${d.dayNumber}: "${t}" needs at least one sub-item`);
        return {
          title: t,
          subchecks: subs.map((s) => {
            const id = s.id && known.has(s.id) && !used.has(s.id) ? s.id : `s${crypto.randomBytes(5).toString("hex")}`;
            used.add(id);
            return { id, text: s.text };
          }),
        };
      });
      if (used.size > 512) throw new HttpError(400, "A day can have at most 512 sub-checks.");
      return { dayNumber: d.dayNumber, title, items };
    });
  await db.transaction(async (tx) => {
    for (const d of out) {
      await tx
        .insert(ojtChecklistTable)
        .values({ ...d, updatedAt: new Date(), updatedByName: actorName })
        .onConflictDoUpdate({ target: ojtChecklistTable.dayNumber, set: { title: d.title, items: d.items, updatedAt: new Date(), updatedByName: actorName } });
    }
  });
  return out;
}

export const dayIds = (day: OjtChecklistDay) => day.items.flatMap((i) => i.subchecks.map((s) => s.id));

/** API shape of checklist items: texts plus their ids in the same order. */
export const apiItems = (day: OjtChecklistDay) =>
  day.items.map((i) => ({ title: i.title, subchecks: i.subchecks.map((s) => s.text), subcheckIds: i.subchecks.map((s) => s.id) }));

export const apiChecklist = (days: OjtChecklistDay[]) => days.map((d) => ({ dayNumber: d.dayNumber, title: d.title, items: apiItems(d) }));

/** Score, max and % of a scored day, against the checklist it was scored on. */
export function dayScore(day: OjtChecklistDay, scores: Record<string, number> | null | undefined) {
  if (!scores) return { score: null, maxScore: null, percent: null };
  const ids = dayIds(day);
  const score = ids.reduce((s, id) => s + (scores[id] ?? 0), 0);
  const maxScore = ids.length * 2;
  return { score, maxScore, percent: maxScore ? (score / maxScore) * 100 : null };
}

export function buildDays(rows: ProgressRow[], checklist: OjtChecklistDay[]) {
  const byDay = new Map(rows.map((r) => [r.dayNumber, r]));
  let prevApproved = true;
  return checklist.map((current) => {
    const row = byDay.get(current.dayNumber);
    const status = row ? row.status : prevApproved ? "in_progress" : "locked";
    prevApproved = status === "approved";
    // A scored day shows the checklist it was scored on.
    const day = row?.scores && row.checklist ? row.checklist : current;
    const dayIdSet = new Set(dayIds(day));
    return {
      dayNumber: day.dayNumber,
      title: day.title,
      items: apiItems(day),
      status: status as "locked" | "in_progress" | "submitted" | "approved" | "needs_redo",
      // Only ticks for sub-checks on the day's checklist count (an admin may have removed some).
      checked: (row?.checked ?? []).filter((id) => dayIdSet.has(id)),
      totalChecks: dayIds(day).length,
      scores: row?.scores ?? null,
      ...dayScore(day, row?.scores),
      redoCount: row?.redoCount ?? 0,
      comment: row?.comment ?? null,
      submittedAt: row?.submittedAt ?? null,
      reviewedAt: row?.reviewedAt ?? null,
      reviewerName: row?.reviewerName ?? null,
    };
  });
}

type DayView = ReturnType<typeof buildDays>[number];

/**
 * Average of the scored days. The result is set once every day is approved and at least one is scored
 * (FOs approved before scoring existed have no scores; their unscored days are left out).
 */
export function scorecardOf(days: DayView[]) {
  const scored = days.filter((d) => d.percent != null);
  const averagePercent = scored.length ? scored.reduce((s, d) => s + d.percent!, 0) / scored.length : null;
  const allApproved = days.every((d) => d.status === "approved");
  return { averagePercent, result: allApproved && averagePercent != null ? resultOf(averagePercent) : null, scoredDays: scored.length };
}

/** Final quiz opens when all days are approved and the average passes (or nothing was scored, for older FOs). */
export const quizUnlocked = (days: DayView[]) => {
  const sc = scorecardOf(days);
  return days.every((d) => d.status === "approved") && (sc.scoredDays === 0 || sc.result === "pass");
};

export async function getFinalQuiz() {
  const [q] = await db.select().from(quizzesTable).where(eq(quizzesTable.kind, "ojt_final"));
  return q;
}

export async function getCertificate(userId: number) {
  const rows = await db
    .select({ c: certificatesTable, u: usersTable })
    .from(certificatesTable)
    .innerJoin(usersTable, eq(usersTable.id, certificatesTable.userId))
    .where(eq(certificatesTable.userId, userId));
  return rows[0] ? serializeCertificate(rows[0].c, rows[0].u) : null;
}

export function serializeCertificate(c: typeof certificatesTable.$inferSelect, u: typeof usersTable.$inferSelect) {
  return {
    id: c.id,
    certificateNumber: c.certificateNumber,
    userId: u.id,
    userName: u.name,
    city: u.city,
    issuedAt: c.issuedAt,
    quizScore: c.quizScore,
    ojtCompletedAt: u.ojtCompletedAt ?? c.issuedAt,
  };
}

// Keep quiz history intact, but an old pass cannot qualify a new OJT run.
export function currentFinalAttempt() {
  return notExists(db.select({ id: ojtAttemptsTable.id }).from(ojtAttemptsTable).where(and(
    eq(ojtAttemptsTable.userId, quizAttemptsTable.userId),
    eq(ojtAttemptsTable.result, "admin_restart"),
    gte(ojtAttemptsTable.createdAt, quizAttemptsTable.createdAt),
  )));
}

export async function getProgress(userId: number) {
  const rows = await db.select().from(ojtDayProgressTable).where(eq(ojtDayProgressTable.userId, userId));
  const days = buildDays(rows, await getChecklist());
  const approvedCount = days.filter((d) => d.status === "approved").length;
  const firstNotApproved = days.find((d) => d.status !== "approved");
  const ojtComplete = approvedCount === TOTAL_DAYS;
  const finalQuiz = await getFinalQuiz();
  let bestFinalScore: number | null = null;
  let finalQuizPassed = false;
  if (finalQuiz) {
    const attempts = await db
      .select()
      .from(quizAttemptsTable)
      .where(and(eq(quizAttemptsTable.userId, userId), eq(quizAttemptsTable.quizId, finalQuiz.id), currentFinalAttempt()));
    for (const a of attempts) {
      if (bestFinalScore === null || a.score > bestFinalScore) bestFinalScore = a.score;
      if (a.passed) finalQuizPassed = true;
    }
  }
  const [user] = await db.select({ stage: usersTable.stage }).from(usersTable).where(eq(usersTable.id, userId));
  const finalQuizUnlocked = quizUnlocked(days);
  const pastAttempts = await db.select().from(ojtAttemptsTable).where(eq(ojtAttemptsTable.userId, userId)).orderBy(desc(ojtAttemptsTable.attemptNumber));
  return {
    userId,
    days,
    approvedCount,
    currentDay: firstNotApproved ? firstNotApproved.dayNumber : TOTAL_DAYS + 1,
    ojtComplete,
    finalQuizUnlocked,
    finalQuizPassed,
    finalQuizId: finalQuiz?.id,
    bestFinalScore,
    scorecard: scorecardOf(days),
    readyForProduction: user?.stage === "ojt" && finalQuizUnlocked && finalQuizPassed,
    pastAttempts: pastAttempts.map((a) => ({
      ...a, result: a.result as OjtResult | "admin_restart",
      days: a.days.map(({ dayNumber, title, percent }) => ({ dayNumber, title, percent })),
    })),
    certificate: await getCertificate(userId),
  };
}

export async function getAllProgressRows(userIds: number[]) {
  if (userIds.length === 0) return new Map<number, ProgressRow[]>();
  const rows = await db.select().from(ojtDayProgressTable).where(inArray(ojtDayProgressTable.userId, userIds));
  const map = new Map<number, ProgressRow[]>();
  for (const r of rows) {
    const list = map.get(r.userId) ?? [];
    list.push(r);
    map.set(r.userId, list);
  }
  return map;
}
