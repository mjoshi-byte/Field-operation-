import { Router, type IRouter, type Request } from "express";
import { and, desc, eq, sql } from "drizzle-orm";
import { db, activityTable, quizzesTable, quizAttemptsTable, certificatesTable, usersTable, updateReceiptsTable, updatesTable } from "@workspace/db";
import { CreateQuizBody, SubmitQuizAttemptBody, ListQuizzesQueryParams, SetQuizVersionsBody, GetQuizStatusParams, GetQuizStatusResponse } from "@workspace/api-zod";
import { checkQuestions, hideAnswers, listVersions, toQuizVersions, langName } from "../lib/versions";
import { notifyNewItem, appOrigin } from "../lib/notify";
import { intParam, parseBody, getUserOr404, getStaff, logActivity, HttpError, deadlineFrom, assertSelf, assertSelfOrStaff } from "../lib/http";
import { currentFinalAttempt, getProgress, serializeCertificate } from "../lib/ojt";
import { publishedForReader } from "../lib/shared-content";
import { isRecipient } from "../lib/audience";
import { assertAnswerKeyAccess, assertCanSeeQuiz, audienceFields, normalizeAudience, quizReaches, resolveRecipients } from "../lib/audience";

const router: IRouter = Router();

type QuizRow = typeof quizzesTable.$inferSelect;
export function publicQuiz(req: Request, q: QuizRow, updateId: number | null = null) {
  return {
    ...q,
    ...audienceFields(req, q),
    updateId,
    questions: hideAnswers(q.questions),
    versions: listVersions(q.versions).map((v) => ({ ...v, questions: hideAnswers(v.questions) })),
  };
}

router.get("/quizzes", async (req, res): Promise<void> => {
  const query = parseBody(ListQuizzesQueryParams, req.query);
  const quizzes = await db.select().from(quizzesTable).where(eq(quizzesTable.kind, "standalone")).orderBy(desc(quizzesTable.createdAt));
  if (query.userId) assertSelfOrStaff(req, query.userId);
  const attempts = query.userId
    ? await db.select().from(quizAttemptsTable).where(eq(quizAttemptsTable.userId, query.userId))
    : [];
  const forFo = query.userId ? await getUserOr404(query.userId) : req.me!.role === "fo" ? req.me! : undefined;
  res.json(
    (forFo ? quizzes.filter((q) => quizReaches(q, forFo)) : quizzes).map((q) => {
      const mine = attempts.filter((a) => a.quizId === q.id);
      return {
        id: q.id,
        title: q.title,
        description: q.description,
        kind: q.kind,
        passMark: q.passMark,
        questionCount: q.questions.length,
        languages: listVersions(q.versions).map((v) => v.language),
        ...audienceFields(req, q),
        createdAt: q.createdAt,
        deadline: deadlineFrom(q.createdAt),
        attemptCount: mine.length,
        bestScore: mine.length ? Math.max(...mine.map((a) => a.score)) : null,
        passed: mine.some((a) => a.passed),
      };
    }),
  );
});

router.post("/quizzes", async (req, res): Promise<void> => {
  const actor = await getStaff(req);
  const body = parseBody(CreateQuizBody, req.body);
  checkQuestions(body.questions);
  const versions = toQuizVersions(body.versions, body.questions);
  const audience = normalizeAudience(body.audience);
  if (audience.supervisors && !["admin", "trainer"].includes(actor.role)) throw new HttpError(403, "Only trainers and admins can send quizzes to supervisors");
  const recipientIds = await resolveRecipients(audience);
  const [q] = await db
    .insert(quizzesTable)
    .values({ title: body.title.trim(), description: body.description?.trim() || null, kind: "standalone", passMark: body.passMark, allowRetake: body.allowRetake, questions: body.questions, versions, audience, recipientIds })
    .returning();
  await logActivity(actor.name, "quiz_published", `Published standalone quiz "${q.title}" to ${audience.supervisors ? "supervisors" : recipientIds ? `${recipientIds.length} FO${recipientIds.length === 1 ? "" : "s"}` : "all FOs"}`);
  if (audience.supervisors) {
    res.status(201).json(publicQuiz(req, q));
    return;
  }
  // Email only the FOs who can see it (OJT FOs are left out of "All FOs").
  const reached = (await db.select().from(usersTable).where(eq(usersTable.role, "fo"))).filter((f) => quizReaches(q, f)).map((f) => f.id);
  await notifyNewItem({ kind: "quiz", refId: q.id, title: q.title, appUrl: appOrigin(req), detail: q.description ?? undefined, recipientIds: reached });
  res.status(201).json(publicQuiz(req, q));
});

function readerQuizId(req: Request) {
  if (!/^[1-9]\d{0,9}$/.test(String(req.params.quizId)) || Number(req.params.quizId) > 2147483647) {
    throw new HttpError(404, "Quiz not found");
  }
  return parseBody(GetQuizStatusParams, req.params).quizId;
}

router.get("/quizzes/:quizId/status", async (req, res): Promise<void> => {
  const id = readerQuizId(req);
  const me = req.me!;
  if (me.role !== "fo" && me.role !== "supervisor") throw new HttpError(404, "Quiz not found");
  const q = quizzesTable;
  const [quiz] = await db.select({
    id: q.id, title: q.title, description: q.description, kind: q.kind,
    passMark: q.passMark, allowRetake: q.allowRetake, audience: q.audience, recipientIds: q.recipientIds,
  }).from(q).where(and(eq(q.id, id), eq(q.kind, "standalone")));
  if (!quiz || !quizReaches(quiz, me)) throw new HttpError(404, "Quiz not found");

  const a = quizAttemptsTable;
  const [status] = await db.select({
    attemptCount: sql<number>`count(*)::int`,
    bestScore: sql<number | null>`max(${a.score})`,
    passed: sql<boolean>`coalesce(bool_or(${a.passed}), false)`,
  }).from(a).where(and(eq(a.userId, me.id), eq(a.quizId, id)));
  res.json(GetQuizStatusResponse.parse({
    ...quiz, supervisors: !!quiz.audience.supervisors, ...status,
  }));
});

router.get("/quizzes/:quizId", async (req, res): Promise<void> => {
  const id = readerQuizId(req);
  const q = await getQuizOr404(id);
  const me = req.me!;
  if (me.role === "qa" || (me.role === "supervisor" && q.kind === "standalone" && !quizReaches(q, me))) {
    throw new HttpError(404, "Quiz not found");
  }
  await assertCanSeeQuiz(req, q);
  const [u] = q.kind === "update" ? await db.select().from(updatesTable).where(eq(updatesTable.quizId, id)) : [];
  if (q.kind === "update" && me.role === "fo") {
    if (!u || !publishedForReader(u, me.role) || !isRecipient(u, me.id)) throw new HttpError(404, "Quiz not found");
    const [receipt] = await db.select().from(updateReceiptsTable).where(and(
      eq(updateReceiptsTable.updateId, u.id), eq(updateReceiptsTable.userId, me.id),
    ));
    if (!receipt?.acknowledgedAt) throw new HttpError(403, "Open and acknowledge the update before taking its quiz");
  }
  res.json(publicQuiz(req, q, u?.id ?? null));
});

async function getQuizOr404(id: number) {
  const [q] = await db.select().from(quizzesTable).where(eq(quizzesTable.id, id));
  if (!q) throw new HttpError(404, "Quiz not found");
  return q;
}

// Staff: the language versions with answers, for editing.
router.get("/quizzes/:quizId/versions", async (req, res): Promise<void> => {
  const actor = await getStaff(req);
  const q = await getQuizOr404(intParam(req, "quizId"));
  assertAnswerKeyAccess(actor.role, q.audience);
  res.json({ questions: q.questions, versions: listVersions(q.versions).map((v) => ({ ...v, description: v.description ?? "" })) });
});

router.put("/quizzes/:quizId/versions", async (req, res): Promise<void> => {
  const actor = await getStaff(req);
  const q = await getQuizOr404(intParam(req, "quizId"));
  assertAnswerKeyAccess(actor.role, q.audience);
  const body = parseBody(SetQuizVersionsBody, req.body);
  const [saved] = await db.update(quizzesTable).set({ versions: toQuizVersions(body.versions, q.questions) }).where(eq(quizzesTable.id, q.id)).returning();
  await logActivity(actor.name, "quiz_versions", `Saved ${body.versions.length} language version${body.versions.length === 1 ? "" : "s"} of quiz "${q.title}"`);
  const [u] = await db.select({ id: updatesTable.id }).from(updatesTable).where(eq(updatesTable.quizId, q.id));
  res.json(publicQuiz(req, saved, u?.id ?? null));
});

function retakeWaitMs(createdAt: number, now: number) {
  return Math.max(0, createdAt + 5 * 60_000 - now);
}

router.post("/quizzes/:quizId/attempts", async (req, res): Promise<void> => {
  const quizId = intParam(req, "quizId");
  await getStaff(req, ["fo", "supervisor"]);
  const body = parseBody(SubmitQuizAttemptBody, req.body);
  assertSelf(req, body.userId);
  const user = await getUserOr404(body.userId);
  const [quiz] = await db.select().from(quizzesTable).where(eq(quizzesTable.id, quizId));
  if (!quiz) throw new HttpError(404, "Quiz not found");
  if (user.role !== "fo" && !(user.role === "supervisor" && quiz.audience.supervisors)) throw new HttpError(400, "Only Field Officers take quizzes");
  if (!quizReaches(quiz, user)) throw new HttpError(404, "Quiz not found");
  // Score against the language version the FO took; English if that version doesn't exist.
  const language = body.language && body.language !== "en" && quiz.versions[body.language] ? body.language : "en";
  const questions = language === "en" ? quiz.questions : quiz.versions[language].questions;
  if (body.answers.length !== questions.length) throw new HttpError(400, "Answer every question before submitting");

  if (quiz.kind === "ojt_final") {
    const progress = await getProgress(user.id);
    if (!progress.finalQuizUnlocked) throw new HttpError(400, "The final quiz unlocks after all five OJT days are scored with an average of 90% or more");
  }
  if (quiz.kind === "update") {
    const [upd] = await db.select().from(updatesTable).where(eq(updatesTable.quizId, quiz.id));
    const [rcpt] = upd
      ? await db.select().from(updateReceiptsTable).where(and(eq(updateReceiptsTable.updateId, upd.id), eq(updateReceiptsTable.userId, user.id)))
      : [];
    if (!rcpt?.acknowledgedAt) throw new HttpError(400, "Open and acknowledge the update before taking its quiz");
  }
  const result = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(${user.id}::int, ${quiz.id}::int)`);
    const record = (actorName: string, action: string, summary: string) =>
      tx.insert(activityTable).values({ actorName, action, summary });
    const previous = await tx.select().from(quizAttemptsTable).where(and(eq(quizAttemptsTable.userId, user.id), eq(quizAttemptsTable.quizId, quiz.id), quiz.kind === "ojt_final" ? currentFinalAttempt() : undefined));
    if (previous.some((a) => a.passed) && quiz.kind !== "ojt_final") throw new HttpError(400, "You have already passed this quiz");
    if (!quiz.allowRetake && previous.length > 0) throw new HttpError(400, "Retakes are not allowed for this quiz");

    const latest = Math.max(...previous.map(a => a.createdAt.getTime()));
    const remaining = retakeWaitMs(latest, Date.now());
    if (remaining > 0) throw new HttpError(429, `Please wait ${Math.ceil(remaining / 60_000)} minute(s) before submitting another attempt.`);

    const wrong = questions
      .map((q, i) => ({ questionIndex: i, question: q.question, options: q.options, selectedIndex: body.answers[i], correctIndex: q.correctIndex }))
      .filter((w) => w.selectedIndex !== w.correctIndex);
    const total = questions.length;
    const correctCount = total - wrong.length;
    const score = Math.round((correctCount / total) * 100);
    const passed = score >= quiz.passMark;
    const [attempt] = await tx.insert(quizAttemptsTable).values({ userId: user.id, quizId: quiz.id, answers: body.answers, score, passed, language }).returning();

    let userStatus = user.status;
    let certificate = null;
    if (quiz.kind === "ojt_final") {
      if (passed) {
        const [existing] = await tx.select().from(certificatesTable).where(eq(certificatesTable.userId, user.id));
        let cert = existing;
        if (!cert) {
          const year = new Date().getFullYear();
          [cert] = await tx
            .insert(certificatesTable)
            .values({ userId: user.id, quizScore: score, certificateNumber: `FO-OJT-${year}-${String(user.id).padStart(4, "0")}-${String(attempt.id).padStart(4, "0")}` })
            .returning();
          await record(user.name, "certificate_issued", `Passed the final OJT quiz (${score}%) and earned certificate ${cert.certificateNumber}`);
        }
        const [fresh] = await tx.select().from(usersTable).where(eq(usersTable.id, user.id));
        certificate = serializeCertificate(cert, fresh);
      }
    } else if (user.role === "fo" && user.status !== "on_hold") {
      if (!passed) {
        userStatus = "retraining";
        if (user.status !== "retraining") await record(user.name, "retraining", `Failed "${quiz.title}"${language === "en" ? "" : ` in ${langName(language)}`} (${score}%) and was marked for retraining`);
      } else if (user.status === "retraining") {
        userStatus = "active";
      }
      if (userStatus !== user.status) await tx.update(usersTable).set({ status: userStatus }).where(eq(usersTable.id, user.id));
    }
    // Even listing missed questions can disclose the answer to a binary question.
    const review = !quiz.allowRetake || (passed && quiz.kind !== "ojt_final");
    return { attemptId: attempt.id, score, passed, correctCount, total, passMark: quiz.passMark, wrong: review ? wrong : [], certificate, userStatus };
  });
  res.json(result);
});

router.get("/users/:userId/attempts", async (req, res): Promise<void> => {
  const userId = intParam(req, "userId");
  assertSelfOrStaff(req, userId);
  const rows = await db
    .select({ a: quizAttemptsTable, q: quizzesTable })
    .from(quizAttemptsTable)
    .innerJoin(quizzesTable, eq(quizzesTable.id, quizAttemptsTable.quizId))
    .where(eq(quizAttemptsTable.userId, userId))
    .orderBy(desc(quizAttemptsTable.createdAt));
  const now = Date.now();
  res.json(rows.map(({ a, q }) => ({
    id: a.id, quizId: q.id, quizTitle: q.title, kind: q.kind, score: a.score, passed: a.passed, createdAt: a.createdAt,
    retakeWaitMs: retakeWaitMs(a.createdAt.getTime(), now),
  })));
});

export default router;
