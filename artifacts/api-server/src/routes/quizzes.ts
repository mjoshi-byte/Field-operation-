import { Router, type IRouter, type Request } from "express";
import { and, desc, eq } from "drizzle-orm";
import { db, quizzesTable, quizAttemptsTable, certificatesTable, usersTable, updateReceiptsTable, updatesTable } from "@workspace/db";
import { CreateQuizBody, SubmitQuizAttemptBody, ListQuizzesQueryParams, SetQuizVersionsBody } from "@workspace/api-zod";
import { checkQuestions, hideAnswers, listVersions, toQuizVersions, langName } from "../lib/versions";
import { notifyNewItem, appOrigin } from "../lib/notify";
import { intParam, parseBody, getUserOr404, getStaff, logActivity, HttpError, deadlineFrom, assertSelf, assertSelfOrStaff } from "../lib/http";
import { getProgress, serializeCertificate } from "../lib/ojt";
import { assertCanSeeQuiz, audienceFields, normalizeAudience, quizReaches, resolveRecipients } from "../lib/audience";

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
  const body = parseBody(CreateQuizBody, req.body);
  const actor = await getStaff(req);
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
  notifyNewItem({ kind: "quiz", refId: q.id, title: q.title, appUrl: appOrigin(req), detail: q.description ?? undefined, recipientIds: reached });
  res.status(201).json(publicQuiz(req, q));
});

router.get("/quizzes/:quizId", async (req, res): Promise<void> => {
  const id = intParam(req, "quizId");
  const [q] = await db.select().from(quizzesTable).where(eq(quizzesTable.id, id));
  if (!q) throw new HttpError(404, "Quiz not found");
  assertCanSeeQuiz(req, q);
  const [u] = await db.select({ id: updatesTable.id }).from(updatesTable).where(eq(updatesTable.quizId, id));
  res.json(publicQuiz(req, q, u?.id ?? null));
});

async function getQuizOr404(id: number) {
  const [q] = await db.select().from(quizzesTable).where(eq(quizzesTable.id, id));
  if (!q) throw new HttpError(404, "Quiz not found");
  return q;
}

// Staff: the language versions with answers, for editing.
router.get("/quizzes/:quizId/versions", async (req, res): Promise<void> => {
  await getStaff(req);
  const q = await getQuizOr404(intParam(req, "quizId"));
  res.json({ questions: q.questions, versions: listVersions(q.versions).map((v) => ({ ...v, description: v.description ?? "" })) });
});

router.put("/quizzes/:quizId/versions", async (req, res): Promise<void> => {
  const actor = await getStaff(req);
  const q = await getQuizOr404(intParam(req, "quizId"));
  const body = parseBody(SetQuizVersionsBody, req.body);
  const [saved] = await db.update(quizzesTable).set({ versions: toQuizVersions(body.versions, q.questions) }).where(eq(quizzesTable.id, q.id)).returning();
  await logActivity(actor.name, "quiz_versions", `Saved ${body.versions.length} language version${body.versions.length === 1 ? "" : "s"} of quiz "${q.title}"`);
  const [u] = await db.select({ id: updatesTable.id }).from(updatesTable).where(eq(updatesTable.quizId, q.id));
  res.json(publicQuiz(req, saved, u?.id ?? null));
});

router.post("/quizzes/:quizId/attempts", async (req, res): Promise<void> => {
  const quizId = intParam(req, "quizId");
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
  const previous = await db.select().from(quizAttemptsTable).where(and(eq(quizAttemptsTable.userId, user.id), eq(quizAttemptsTable.quizId, quiz.id)));
  if (previous.some((a) => a.passed) && quiz.kind !== "ojt_final") throw new HttpError(400, "You have already passed this quiz");
  if (!quiz.allowRetake && previous.length > 0) throw new HttpError(400, "Retakes are not allowed for this quiz");

  const wrong = questions
    .map((q, i) => ({ questionIndex: i, question: q.question, options: q.options, selectedIndex: body.answers[i], correctIndex: q.correctIndex }))
    .filter((w) => w.selectedIndex !== w.correctIndex);
  const total = questions.length;
  const correctCount = total - wrong.length;
  const score = Math.round((correctCount / total) * 100);
  const passed = score >= quiz.passMark;
  const [attempt] = await db.insert(quizAttemptsTable).values({ userId: user.id, quizId: quiz.id, answers: body.answers, score, passed, language }).returning();

  let userStatus = user.status;
  let certificate = null;
  if (quiz.kind === "ojt_final") {
    if (passed) {
      const [existing] = await db.select().from(certificatesTable).where(eq(certificatesTable.userId, user.id));
      let cert = existing;
      if (!cert) {
        const year = new Date().getFullYear();
        [cert] = await db
          .insert(certificatesTable)
          .values({ userId: user.id, quizScore: score, certificateNumber: `FO-OJT-${year}-${String(user.id).padStart(4, "0")}-${String(attempt.id).padStart(4, "0")}` })
          .returning();
        await logActivity(user.name, "certificate_issued", `Passed the final OJT quiz (${score}%) and earned certificate ${cert.certificateNumber}`);
      }
      const [fresh] = await db.select().from(usersTable).where(eq(usersTable.id, user.id));
      certificate = serializeCertificate(cert, fresh);
    }
  } else if (user.role === "fo" && user.status !== "on_hold") {
    if (!passed) {
      userStatus = "retraining";
      if (user.status !== "retraining") await logActivity(user.name, "retraining", `Failed "${quiz.title}"${language === "en" ? "" : ` in ${langName(language)}`} (${score}%) and was marked for retraining`);
    } else if (user.status === "retraining") {
      userStatus = "active";
    }
    if (userStatus !== user.status) await db.update(usersTable).set({ status: userStatus }).where(eq(usersTable.id, user.id));
  }
  res.json({ attemptId: attempt.id, score, passed, correctCount, total, passMark: quiz.passMark, wrong, certificate, userStatus });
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
  res.json(rows.map(({ a, q }) => ({ id: a.id, quizId: q.id, quizTitle: q.title, kind: q.kind, score: a.score, passed: a.passed, createdAt: a.createdAt })));
});

export default router;
