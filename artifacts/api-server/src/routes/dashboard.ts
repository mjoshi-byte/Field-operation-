import { Router, type IRouter } from "express";
import { and, asc, desc, eq, inArray, max, sql } from "drizzle-orm";
import { GetReviewQueueResponse } from "@workspace/api-zod";
import { ojtAttemptsTable as attempts, ojtEvidenceTable as evidence } from "@workspace/db";
import { getMe, getStaff, HttpError } from "../lib/http";
import { db, usersTable, ojtAttendanceTable, ojtDayProgressTable, certificatesTable, activityTable, quizAttemptsTable, quizzesTable, updatesTable, updateReceiptsTable } from "@workspace/db";
import { isRecipient, quizReaches } from "../lib/audience";
import { currentFinalAttempt, buildDays, getAllProgressRows, getFinalQuiz, getChecklist, scorecardOf, quizUnlocked } from "../lib/ojt";

const router: IRouter = Router();

async function foSummaries() {
  const fos = await db.select().from(usersTable).where(eq(usersTable.role, "fo")).orderBy(asc(usersTable.name));
  const progress = await getAllProgressRows(fos.map((f) => f.id));
  const certs = await db.select({ userId: certificatesTable.userId }).from(certificatesTable);
  const certified = new Set(certs.map((c) => c.userId));
  const staff = new Map((await db.select({ id: usersTable.id, name: usersTable.name, role: usersTable.role, status: usersTable.status }).from(usersTable).where(inArray(usersTable.role, ["supervisor", "trainer"]))).map((u) => [u.id, u]));
  const finalQuiz = await getFinalQuiz();
  const checklist = await getChecklist();
  const quiz = new Map<number, { best: number; passed: boolean }>();
  if (finalQuiz && fos.length) {
    const attempts = await db
      .select({ userId: quizAttemptsTable.userId, score: quizAttemptsTable.score, passed: quizAttemptsTable.passed })
      .from(quizAttemptsTable)
      .where(and(currentFinalAttempt(), eq(quizAttemptsTable.quizId, finalQuiz.id), inArray(quizAttemptsTable.userId, fos.map((f) => f.id))));
    for (const a of attempts) {
      const q = quiz.get(a.userId);
      quiz.set(a.userId, { best: Math.max(q?.best ?? -Infinity, a.score), passed: (q?.passed ?? false) || a.passed });
    }
  }
  return fos.map((f) => {
    const trainer = f.trainerId ? staff.get(f.trainerId) : null;
    const rows = progress.get(f.id) ?? [];
    const days = buildDays(rows, checklist);
    const sc = scorecardOf(days);
    const finalQuizPassed = quiz.get(f.id)?.passed ?? false;
    const approvedCount = days.filter((d) => d.status === "approved").length;
    const next = days.find((d) => d.status !== "approved");
    return {
      userId: f.id,
      name: f.name,
      foCode: f.foCode,
      city: f.city,
      stage: f.stage,
      status: f.status,
      currentDay: next ? next.dayNumber : checklist.length + 1,
      approvedCount,
      waitingReview: days.filter((d) => d.status === "submitted").length,
      sentBack: days.filter((d) => d.status === "needs_redo").length,
      redoTotal: rows.reduce((s, r) => s + r.redoCount, 0),
      ojtComplete: approvedCount === checklist.length,
      certified: certified.has(f.id),
      shadowingFoName: f.shadowingFoName,
      email: f.email,
      icName: f.icId ? (staff.get(f.icId)?.name ?? null) : null,
      trainerName: f.stage === "ojt" && trainer?.role === "trainer" && trainer.status === "active" ? trainer.name : null,
      lastSignInAt: f.lastSignInAt,
      bestFinalScore: quiz.get(f.id)?.best ?? null,
      finalQuizPassed,
      averagePercent: sc.averagePercent,
      ojtResult: sc.result,
      readyForProduction: f.stage === "ojt" && quizUnlocked(days) && finalQuizPassed,
      // FOs added straight into Production never did OJT, so they have no OJT completion date.
      movedFromOjt: f.stage === "production" && !!f.ojtCompletedAt,
    };
  });
}

router.get("/dashboard/ojt-overview", async (req, res): Promise<void> => {
  await getStaff(req);
  const all = await foSummaries();
  const logins = new Map<number, string[]>();
  for (const row of await db.select().from(ojtAttendanceTable).orderBy(desc(ojtAttendanceTable.day))) {
    const times = logins.get(row.userId) ?? [];
    times.push(row.firstLoginAt.toISOString());
    logins.set(row.userId, times);
  }
  const fos = all.map(({ redoTotal: _r, movedFromOjt: _m, ...rest }) => ({ ...rest, ojtLogins: logins.get(rest.userId) ?? [] }));
  res.json({
    inOjt: fos.filter((f) => f.stage === "ojt").length,
    inProduction: fos.filter((f) => f.stage === "production").length,
    waitingReview: fos.reduce((s, f) => s + f.waitingReview, 0),
    sentBack: fos.reduce((s, f) => s + f.sentBack, 0),
    ojtComplete: fos.filter((f) => f.ojtComplete).length,
    certified: fos.filter((f) => f.certified).length,
    onHold: fos.filter((f) => f.status === "on_hold").length,
    retraining: fos.filter((f) => f.status === "retraining").length,
    readyForProduction: fos.filter((f) => f.readyForProduction).length,
    movedToProduction: all.filter((f) => f.movedFromOjt).length,
    fos,
  });
});

router.get("/dashboard/review-queue", async (req, res): Promise<void> => {
  await getStaff(req);
  const checklist = await getChecklist();
  const p = ojtDayProgressTable;
  const past = db
    .select({ userId: attempts.userId, last: max(attempts.attemptNumber).as("last_attempt") })
    .from(attempts)
    .groupBy(attempts.userId)
    .as("past");
  const rows = await db
    .select({
      userId: p.userId,
      userName: usersTable.name,
      city: usersTable.city,
      dayNumber: p.dayNumber,
      submittedAt: p.submittedAt,
      redoCount: p.redoCount,
      photoCount: sql<number>`count(*) filter (where ${evidence.contentType} like 'image/%')`.mapWith(Number),
      videoCount: sql<number>`count(*) filter (where ${evidence.contentType} like 'video/%')`.mapWith(Number),
    })
    .from(p)
    .innerJoin(usersTable, eq(usersTable.id, p.userId))
    .leftJoin(past, eq(past.userId, p.userId))
    .leftJoin(evidence, and(
      eq(evidence.userId, p.userId),
      eq(evidence.dayNumber, p.dayNumber),
      eq(evidence.attemptNumber, sql`coalesce(${past.last}, 0) + 1`),
      eq(evidence.ready, true),
    ))
    .where(eq(p.status, "submitted"))
    .groupBy(p.id, usersTable.id)
    .orderBy(asc(p.submittedAt));
  res.json(GetReviewQueueResponse.parse(
    rows.map(row => ({
      ...row,
      dayTitle: checklist[row.dayNumber - 1]?.title ?? `Day ${row.dayNumber}`,
    })),
  ));
});

router.get("/dashboard/quiz-report", async (req, res) => {
  await getStaff(req);
  res.setHeader("Cache-Control", "private, no-store");
  const [people, quizzes, attempts] = await Promise.all([
    db.select({ id: usersTable.id, name: usersTable.name, city: usersTable.city, role: usersTable.role, stage: usersTable.stage, foCode: usersTable.foCode })
      .from(usersTable).where(inArray(usersTable.role, ["fo", "supervisor"])).orderBy(asc(usersTable.name)),
    db.select({ id: quizzesTable.id, title: quizzesTable.title, kind: quizzesTable.kind, audience: quizzesTable.audience, recipientIds: quizzesTable.recipientIds })
      .from(quizzesTable).orderBy(desc(quizzesTable.createdAt)),
    db.select({ userId: quizAttemptsTable.userId, quizId: quizAttemptsTable.quizId, score: quizAttemptsTable.score, passed: quizAttemptsTable.passed, at: quizAttemptsTable.createdAt })
      .from(quizAttemptsTable).orderBy(desc(quizAttemptsTable.createdAt)),
  ]);
  const results = new Map<string, { best: number; count: number; passed: boolean; last: Date }>();
  for (const a of attempts) {
    const key = `${a.quizId}:${a.userId}`;
    const row = results.get(key) ?? { best: 0, count: 0, passed: false, last: a.at };
    row.count++;
    row.best = Math.max(row.best, a.score);
    row.passed ||= a.passed;
    results.set(key, row);
  }
  const trainees = people.filter(p => p.role === "fo" && p.stage === "ojt");
  const progress = await getAllProgressRows(trainees.map(p => p.id));
  const checklist = await getChecklist();
  const unlocked = new Set(trainees.filter(p => quizUnlocked(buildDays(progress.get(p.id) ?? [], checklist))).map(p => p.id));
  const rows = [];
  for (const q of quizzes) {
    for (const p of people) {
      const a = results.get(`${q.id}:${p.id}`);
      const final = q.kind === "ojt_final";
      // Preserve real attempts after a stage change; don't assign finals to direct Production hires.
      if (!a && (!quizReaches(q, p) || (final && p.stage !== "ojt"))) continue;
      rows.push({
        quizId: q.id, title: q.title, kind: q.kind, userId: p.id, name: p.name, city: p.city, foCode: p.foCode,
        group: p.role === "supervisor" ? "Supervisor" : p.stage === "production" ? "Production" : "OJT",
        attempts: a?.count ?? 0, best: a?.best ?? null, lastAttempt: a?.last ?? null,
        result: a ? (a.passed ? "Passed" : "Failed") : final && !unlocked.has(p.id) ? "Locked" : "Pending",
      });
    }
  }
  res.json(rows);
});

async function ojtRanking(includeGraduates: boolean) {
  const all = (await foSummaries()).filter((f) => f.stage === "ojt" || (includeGraduates && f.approvedCount > 0));
  all.sort((a, b) => b.approvedCount - a.approvedCount || a.redoTotal - b.redoTotal || a.name.localeCompare(b.name));
  return all.map((f, i) => ({ rank: i + 1, userId: f.userId, name: f.name, city: f.city, approvedCount: f.approvedCount, redoCount: f.redoTotal, certified: f.certified }));
}

router.get("/dashboard/ojt-leaderboard", async (req, res) => {
  await getStaff(req);
  res.json(await ojtRanking(true));
});

router.get("/fo/leaderboard/:stage", async (req, res) => {
  const me = getMe(req);
  if (me.role !== "fo" || !me.stage || !["ojt", "production"].includes(me.stage) || me.stage !== req.params.stage) {
    throw new HttpError(403, "You can only view your own FO stage's leaderboard.");
  }
  res.setHeader("Cache-Control", "private, no-store");
  res.json(me.stage === "ojt" ? await ojtRanking(false) : (await productionOverview()).leaderboard);
});

const NEW_UPDATE_DAYS = 5;

/** Production tab: KPIs, per-quiz results and a leaderboard, counting only FOs in Production. */
router.get("/dashboard/production-overview", async (req, res): Promise<void> => {
  await getStaff(req);
  res.json(await productionOverview());
});

async function productionOverview() {
  const fos = await db.select().from(usersTable).where(and(eq(usersTable.role, "fo"), eq(usersTable.stage, "production"))).orderBy(asc(usersTable.name));
  const ids = new Set(fos.map((f) => f.id));
  const updates = await db.select().from(updatesTable).orderBy(desc(updatesTable.publishedAt));
  const quizzes = (await db.select().from(quizzesTable).where(inArray(quizzesTable.kind, ["update", "standalone"])).orderBy(desc(quizzesTable.createdAt))).filter((q) => !q.audience.supervisors);
  const receipts = ids.size ? (await db.select().from(updateReceiptsTable)).filter((r) => ids.has(r.userId)) : [];
  const attempts = ids.size ? (await db.select().from(quizAttemptsTable)).filter((a) => ids.has(a.userId)) : [];
  const since = Date.now() - NEW_UPDATE_DAYS * 24 * 60 * 60 * 1000;

  const acked = new Set(receipts.filter((r) => r.acknowledgedAt).map((r) => `${r.updateId}:${r.userId}`));
  let updatesAcknowledged = 0;
  let updatesPendingAck = 0;
  const perFo = new Map(fos.map((f) => [f.id, { updatesAssigned: 0, updatesAcknowledged: 0, quizzesAssigned: 0, quizzesPassed: 0, scores: [] as number[] }]));
  for (const u of updates) {
    for (const f of fos) {
      if (!isRecipient(u, f.id)) continue;
      const s = perFo.get(f.id)!;
      s.updatesAssigned++;
      if (acked.has(`${u.id}:${f.id}`)) { updatesAcknowledged++; s.updatesAcknowledged++; } else updatesPendingAck++;
    }
  }

  const quizStats = quizzes.map((q) => {
    const assigned = fos.filter((f) => quizReaches(q, f));
    const best = new Map<number, { passed: boolean; score: number }>();
    for (const a of attempts) {
      if (a.quizId !== q.id) continue;
      const b = best.get(a.userId);
      best.set(a.userId, { passed: (b?.passed ?? false) || a.passed, score: Math.max(b?.score ?? 0, a.score) });
    }
    let attended = 0, passed = 0, failed = 0;
    for (const f of assigned) {
      const s = perFo.get(f.id)!;
      s.quizzesAssigned++;
      const b = best.get(f.id);
      if (!b) continue;
      attended++;
      s.scores.push(b.score);
      if (b.passed) { passed++; s.quizzesPassed++; } else failed++;
    }
    return { quizId: q.id, title: q.title, kind: q.kind as "update" | "standalone", createdAt: q.createdAt, assigned: assigned.length, attended, passed, failed, pending: assigned.length - attended };
  });

  const ranked = fos.map((f) => {
    const s = perFo.get(f.id)!;
    return {
      userId: f.id, name: f.name, city: f.city,
      quizzesPassed: s.quizzesPassed, quizzesAssigned: s.quizzesAssigned,
      updatesAcknowledged: s.updatesAcknowledged, updatesAssigned: s.updatesAssigned,
      averageScore: s.scores.length ? Math.round(s.scores.reduce((x, y) => x + y, 0) / s.scores.length) : null,
    };
  });
  ranked.sort((a, b) => b.quizzesPassed - a.quizzesPassed || b.updatesAcknowledged - a.updatesAcknowledged || (b.averageScore ?? -1) - (a.averageScore ?? -1) || a.name.localeCompare(b.name));

  return {
    inProduction: fos.length,
    onHold: fos.filter((f) => f.status === "on_hold").length,
    newUpdates: updates.filter((u) => u.publishedAt.getTime() >= since).length,
    newUpdateDays: NEW_UPDATE_DAYS,
    updatesAcknowledged,
    updatesPendingAck,
    quizzes: quizStats,
    leaderboard: ranked.map((r, i) => ({ rank: i + 1, ...r })),
  };
}

/** Supervisors ranked on the supervisor quizzes: quizzes passed, then average best score. */
router.get("/dashboard/supervisor-leaderboard", async (req, res): Promise<void> => {
  await getStaff(req);
  const sups = await db.select().from(usersTable).where(eq(usersTable.role, "supervisor"));
  const quizzes = (await db.select().from(quizzesTable).where(eq(quizzesTable.kind, "standalone"))).filter((q) => q.audience.supervisors);
  const qIds = new Set(quizzes.map((q) => q.id));
  const supIds = new Set(sups.map((s) => s.id));
  const best = new Map<string, { passed: boolean; score: number }>();
  for (const a of await db.select().from(quizAttemptsTable)) {
    if (!qIds.has(a.quizId) || !supIds.has(a.userId)) continue;
    const k = `${a.userId}:${a.quizId}`;
    const b = best.get(k);
    best.set(k, { passed: (b?.passed ?? false) || a.passed, score: Math.max(b?.score ?? 0, a.score) });
  }
  const ranked = sups.map((s) => {
    const mine = quizzes.map((q) => best.get(`${s.id}:${q.id}`)).filter((b): b is { passed: boolean; score: number } => !!b);
    return {
      userId: s.id, name: s.name, city: s.city,
      quizzesPassed: mine.filter((b) => b.passed).length, quizzesTaken: mine.length, quizzesAssigned: quizzes.length,
      averageScore: mine.length ? Math.round(mine.reduce((x, b) => x + b.score, 0) / mine.length) : null,
    };
  });
  ranked.sort((a, b) => b.quizzesPassed - a.quizzesPassed || (b.averageScore ?? -1) - (a.averageScore ?? -1) || a.name.localeCompare(b.name));
  res.json(ranked.map((r, i) => ({ rank: i + 1, ...r })));
});

router.get("/activity", async (req, res): Promise<void> => {
  await getStaff(req);
  const rows = await db.select().from(activityTable).orderBy(desc(activityTable.createdAt), desc(activityTable.id)).limit(40);
  res.json(rows);
});

export default router;
