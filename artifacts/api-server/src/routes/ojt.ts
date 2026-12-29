import evidenceRouter from './ojt-evidence';
import { assertNoPending, lockRun } from '../lib/ojt-evidence';
import { Router, type IRouter } from "express";
import { and, desc, eq } from "drizzle-orm";
import { db, ojtEvidenceTable, ojtDayProgressTable, ojtEventsTable, ojtAttemptsTable, usersTable, certificatesTable } from "@workspace/db";
import { UpdateOjtDayChecksBody, ReviewOjtDayBody, SaveOjtChecklistBody } from "@workspace/api-zod";
import { intParam, parseBody, getUserOr404, getStaff, logActivity, HttpError, assertSelf, assertSelfOrStaff } from "../lib/http";
import { TOTAL_DAYS, MAX_REDOS } from "../lib/checklist";
import { buildDays, getProgress, getFinalQuiz, serializeCertificate, getChecklist, saveChecklist, apiChecklist, dayIds, scorecardOf } from "../lib/ojt";
import { logger } from "../lib/logger";
import { publicQuiz } from "./quizzes";
import { assertCanSeeQuiz } from "../lib/audience";
import { appOrigin, notifyOjtRestart, queueOjtRestart } from "../lib/notify";

const router: IRouter = Router();
router.use(evidenceRouter);

router.get("/ojt/checklist", async (_req, res): Promise<void> => {
  res.json(apiChecklist(await getChecklist()));
});

router.put("/ojt/checklist", async (req, res): Promise<void> => {
  const actor = await getStaff(req, ["admin"]);
  const body = parseBody(SaveOjtChecklistBody, req.body);
  const saved = await saveChecklist(body, actor.name);
  await logActivity(actor.name, "checklist_updated", "Updated the OJT checklist");
  res.json(apiChecklist(saved));
});

router.get("/ojt/final-quiz", async (req, res): Promise<void> => {
  const q = await getFinalQuiz();
  if (!q) throw new HttpError(404, "Final quiz not configured");
  await assertCanSeeQuiz(req, q);
  res.json(publicQuiz(req, q));
});

router.get("/users/:userId/ojt", async (req, res): Promise<void> => {
  const userId = intParam(req, "userId");
  assertSelfOrStaff(req, userId);
  await getUserOr404(userId);
  const progress = await getProgress(userId);
  const attemptNumber = (progress.pastAttempts[0]?.attemptNumber ?? 0) + 1;
  const rows = await db.select().from(ojtEvidenceTable).where(eq(ojtEvidenceTable.userId, userId));
  const evidence = rows.filter(r => r.ready || (req.me?.id === userId && r.attemptNumber === attemptNumber))
    .map(({ objectPath, userId, ...file }) => file);
  res.set("Cache-Control", "private, no-store").json({ ...progress, attemptNumber, evidence });
});

async function loadDay(userId: number, dayNumber: number) {
  const checklist = await getChecklist();
  const day = checklist.find((d) => d.dayNumber === dayNumber);
  if (!day) throw new HttpError(404, "No such OJT day");
  const rows = await db.select().from(ojtDayProgressTable).where(eq(ojtDayProgressTable.userId, userId));
  const days = buildDays(rows, checklist);
  return { day, view: days[dayNumber - 1], row: rows.find((r) => r.dayNumber === dayNumber) };
}

async function dayView(userId: number, dayNumber: number) {
  const rows = await db.select().from(ojtDayProgressTable).where(eq(ojtDayProgressTable.userId, userId));
  return buildDays(rows, await getChecklist())[dayNumber - 1];
}

router.put("/users/:userId/ojt/days/:dayNumber/checks", async (req, res): Promise<void> => {
  const userId = intParam(req, "userId");
  assertSelf(req, userId);
  const dayNumber = intParam(req, "dayNumber");
  const user = await getUserOr404(userId);
  if (user.role !== "fo") throw new HttpError(400, "Only Field Officers have an OJT checklist");
  const body = parseBody(UpdateOjtDayChecksBody, req.body);
  const { day, view, row } = await loadDay(userId, dayNumber);
  if (view.status === "locked") throw new HttpError(400, `Day ${dayNumber} unlocks after Day ${dayNumber - 1} is approved`);
  if (view.status === "submitted") throw new HttpError(400, "This day is waiting for review and cannot be changed");
  if (view.status === "approved") throw new HttpError(400, "This day is already approved");
  const valid = new Set(dayIds(day));
  const checked = Array.from(new Set(body.checked.filter((k) => valid.has(k))));
  if (row) {
    await db.update(ojtDayProgressTable).set({ checked }).where(eq(ojtDayProgressTable.id, row.id));
  } else {
    await db.insert(ojtDayProgressTable).values({ userId, dayNumber, status: "in_progress", checked });
  }
  res.json(await dayView(userId, dayNumber));
});

router.post("/users/:userId/ojt/days/:dayNumber/submit", async (req, res): Promise<void> => {
  const userId = intParam(req, "userId");
  assertSelf(req, userId);
  const dayNumber = intParam(req, "dayNumber");
  const user = await getUserOr404(userId);
  const { day, view, row } = await loadDay(userId, dayNumber);
  if (view.status !== "in_progress" && view.status !== "needs_redo") {
    throw new HttpError(400, view.status === "locked" ? `Day ${dayNumber} is still locked` : "This day cannot be submitted right now");
  }
  // Ticks for sub-checks an admin has since removed don't count; new sub-checks must be ticked too.
  const ids = dayIds(day);
  const ticked = new Set(row?.checked ?? []);
  if (!row || ids.some((id) => !ticked.has(id))) throw new HttpError(400, "Tick every check before submitting the day");
  await db.transaction(async tx => {
    await assertNoPending(tx, userId, dayNumber);
    const updated = await tx.update(ojtDayProgressTable)
      .set({ status: "submitted", submittedAt: new Date() })
      .where(and(eq(ojtDayProgressTable.id, row.id), eq(ojtDayProgressTable.status, row.status)))
      .returning({ id: ojtDayProgressTable.id });
    if (!updated.length) throw new HttpError(409, "Day changed. Refresh the checklist.");
  });
  await db.insert(ojtEventsTable).values({ userId, dayNumber, action: "submitted", actorName: user.name });
  await logActivity(user.name, "day_submitted", `Submitted Day ${dayNumber} (${day.title}) for review`);
  res.json(await dayView(userId, dayNumber));
});

router.post("/users/:userId/ojt/days/:dayNumber/review", async (req, res): Promise<void> => {
  const userId = intParam(req, "userId");
  const dayNumber = intParam(req, "dayNumber");
  const body = parseBody(ReviewOjtDayBody, req.body);
  const actor = await getStaff(req);
  const user = await getUserOr404(userId);
  const { day, view, row } = await loadDay(userId, dayNumber);
  if (view.status !== "submitted" || !row) throw new HttpError(400, "Only submitted days can be reviewed");
  const comment = body.comment?.trim() || null;
  const now = new Date();
  if (body.decision === "needs_redo") {
    if (!comment) throw new HttpError(400, "Add a comment so the FO knows what to fix");
    if (row.redoCount >= MAX_REDOS) {
      throw new HttpError(400, `Day ${dayNumber} has already been sent back ${MAX_REDOS} times. Decide next steps with the FO directly (approve, or put them on hold).`);
    }
    const updated = await db
      .update(ojtDayProgressTable)
      .set({ status: "needs_redo", redoCount: row.redoCount + 1, comment, reviewedAt: now, reviewerName: actor.name })
      .where(and(eq(ojtDayProgressTable.id, row.id), eq(ojtDayProgressTable.status, "submitted")))
      .returning({ id: ojtDayProgressTable.id });
    if (!updated.length) throw new HttpError(409, "This day was just reviewed by someone else");
    await logActivity(actor.name, "day_sent_back", `Sent back Day ${dayNumber} for ${user.name}: ${comment}`);
  } else {
    // Scoring approves the day: every sub-check gets 0, 1 or 2.
    const ids = dayIds(day);
    const given = body.scores ?? {};
    const missing = ids.filter((id) => ![0, 1, 2].includes(given[id] as number));
    if (missing.length) throw new HttpError(400, `Score every sub-item 0, 1 or 2 (${missing.length} not scored)`);
    const scores = Object.fromEntries(ids.map((id) => [id, given[id]]));
    const score = ids.reduce((s, id) => s + scores[id], 0);
    const pct = Math.round((score / (ids.length * 2)) * 1000) / 10;
    // Only one reviewer can score a submitted day (stops a double-click creating two past attempts).
    const updated = await db
      .update(ojtDayProgressTable)
      .set({ status: "approved", comment, reviewedAt: now, reviewerName: actor.name, scores, checklist: day })
      .where(and(eq(ojtDayProgressTable.id, row.id), eq(ojtDayProgressTable.status, "submitted")))
      .returning({ id: ojtDayProgressTable.id });
    if (!updated.length) throw new HttpError(409, "This day was just reviewed by someone else");
    await db.insert(ojtEventsTable).values({ userId, dayNumber, action: "approved", comment: comment ? `Score ${pct}% · ${comment}` : `Score ${pct}%`, actorName: actor.name });
    await logActivity(actor.name, "day_approved", `Scored Day ${dayNumber} (${day.title}) for ${user.name}: ${score}/${ids.length * 2} (${pct}%)`);
    if (dayNumber === TOTAL_DAYS) await finishOjt(user, actor.name, now, appOrigin(req));
    res.json(await dayView(userId, dayNumber));
    return;
  }
  await db.insert(ojtEventsTable).values({ userId, dayNumber, action: body.decision, comment, actorName: actor.name });
  res.json(await dayView(userId, dayNumber));
});

/**
 * After the last day is scored: 90%+ average means the FO may take the final quiz.
 * Retraining (80-89%) or Fail (below 80%) keeps the run as a past attempt and restarts OJT from Day 1.
 */
async function finishOjt(user: typeof usersTable.$inferSelect, actorName: string, now: Date, appUrl: string) {
  const progress = await getProgress(user.id);
  const sc = scorecardOf(progress.days);
  if (!sc.result || sc.result === "pass") {
    await db.update(usersTable).set({ ojtCompletedAt: now }).where(eq(usersTable.id, user.id));
    const avg = sc.averagePercent != null ? ` with an average of ${Math.round(sc.averagePercent * 10) / 10}%` : "";
    await logActivity(actorName, "ojt_complete", `${user.name} completed all five OJT days${avg} and can take the final quiz`);
    return;
  }
  const avg = Math.round(sc.averagePercent! * 10) / 10;
  const label = sc.result === "retraining" ? "Retraining" : "Fail";
  const attemptNumber = (progress.pastAttempts[0]?.attemptNumber ?? 0) + 1;
  const days = progress.days.map((d) => ({ dayNumber: d.dayNumber, title: d.title, percent: d.percent }));
  const notification = await db.transaction(async (tx) => {
    if ((await lockRun(tx, user.id)).attemptNumber !== attemptNumber) throw new HttpError(409, "OJT already restarted");
    const [attempt] = await tx.insert(ojtAttemptsTable).values({
      userId: user.id,
      attemptNumber,
      averagePercent: sc.averagePercent!,
      result: sc.result!,
      days,
    }).returning();
    await tx.delete(ojtDayProgressTable).where(eq(ojtDayProgressTable.userId, user.id));
    await tx.update(usersTable).set({ ojtCompletedAt: null }).where(eq(usersTable.id, user.id));
    await tx.insert(ojtEventsTable).values({ userId: user.id, dayNumber: 1, action: "restarted", comment: `Average ${avg}% · ${label}. OJT restarts from Day 1.`, actorName });
    return queueOjtRestart(tx, user, attempt.id, appUrl);
  });
  await logActivity(actorName, "ojt_restarted", `${user.name} averaged ${avg}% (${label}); OJT restarts from Day 1`);
  if (notification) void notifyOjtRestart(notification).catch(err => logger.error({ err }, "OJT restart notification queued for retry"));
}

router.get("/users/:userId/ojt/history", async (req, res): Promise<void> => {
  const userId = intParam(req, "userId");
  assertSelfOrStaff(req, userId);
  const events = await db
    .select()
    .from(ojtEventsTable)
    .where(eq(ojtEventsTable.userId, userId))
    .orderBy(desc(ojtEventsTable.createdAt), desc(ojtEventsTable.id));
  res.json(events);
});

router.get("/users/:userId/certificate", async (req, res): Promise<void> => {
  const userId = intParam(req, "userId");
  assertSelfOrStaff(req, userId);
  const rows = await db
    .select({ c: certificatesTable, u: usersTable })
    .from(certificatesTable)
    .innerJoin(usersTable, eq(usersTable.id, certificatesTable.userId))
    .where(and(eq(certificatesTable.userId, userId)));
  if (!rows[0]) throw new HttpError(404, "Certificate not earned yet");
  res.json(serializeCertificate(rows[0].c, rows[0].u));
});

router.get("/certificates", async (req, res): Promise<void> => {
  await getStaff(req);
  const rows = await db
    .select({ c: certificatesTable, u: usersTable })
    .from(certificatesTable)
    .innerJoin(usersTable, eq(usersTable.id, certificatesTable.userId))
    .orderBy(desc(certificatesTable.issuedAt));
  res.json(rows.map((r) => serializeCertificate(r.c, r.u)));
});

export default router;
