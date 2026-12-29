import type { Request, Response, IRouter } from "express";
import { beforeEach, expect, it, vi } from "vitest";
import quizzes from "./quizzes";
import updates from "./updates";
import ojt from "./ojt";

vi.mock("../lib/notify", () => ({}));
vi.mock("../lib/ojt", () => ({
  currentFinalAttempt: () => undefined,
  getProgress: () => ({ finalQuizUnlocked: true }),
  getChecklist: () => [{ dayNumber: 1 }],
  buildDays: () => [{ status: "submitted" }],
}));
vi.mock("drizzle-orm", () => ({
  eq: (key: string, value: unknown) => ({ [key]: value }),
  and: (...filters: object[]) => Object.assign({}, ...filters),
  sql: (parts: TemplateStringsArray, ...values: number[]) => [parts.join("?"), ...values],
}));
const user = { id: 1, role: "fo", status: "retraining" };
const quiz = {
  id: 2, audience: { supervisors: false }, recipientIds: null, allowRetake: true,
  questions: [{ question: "Question", options: ["A", "B"], correctIndex: 1 }],
  versions: {}, kind: "standalone", passMark: 80,
};
const attempts: object[] = [];
const lock = vi.fn();
const updateDay = vi.fn();
vi.mock("@workspace/db", () => {
  const usersTable = {}, quizzesTable = {}, quizAttemptsTable = {}, updatesTable = {};
  const updateReceiptsTable = {};
  const ojtDayProgressTable = { id: "id", status: "status" };
  const select = () => ({ from: (table: object) => ({ where: () => {
    if (table === usersTable) return [user];
    if (table === quizzesTable) return [quiz];
    if (table === updateReceiptsTable) return [{ acknowledgedAt: new Date() }];
    if (table === updatesTable) return [{ id: 4, audience: quiz.audience, quizId: 2 }];
    if (table === ojtDayProgressTable) return [{ id: 3, dayNumber: 1, redoCount: 0 }];
    throw new Error("Unexpected read outside transaction");
  } }) });
  const tx = {
    execute: (sql: unknown) => lock(sql),
    select: () => ({ from: () => ({ where: () => {
      expect(lock).toHaveBeenCalledWith([expect.stringContaining("pg_advisory_xact_lock"), 1, 2]);
      return attempts.slice();
    } }) }),
    insert: () => ({ values: (row: object) => ({ returning: () => {
      const saved = { id: 1, createdAt: new Date(), ...row };
      attempts.push(saved);
      return [saved];
    } }) }),
  };
  let tail = Promise.resolve();
  return { usersTable, quizzesTable, quizAttemptsTable, updateReceiptsTable, updatesTable, ojtDayProgressTable, db: {
    select, transaction: async (fn: (session: typeof tx) => unknown) => {
      let release: (() => void) | undefined;
      try {
        return await fn({ ...tx, execute: async sql => {
          lock(sql);
          const previous = tail;
          tail = new Promise<void>(resolve => { release = resolve; });
          await previous;
        } });
      } finally { release?.(); }
    },
    update: () => ({ set: () => ({ where: (filter: object) => ({ returning: () => updateDay(filter) }) }) }),
  } };
});

function request(router: IRouter, method: string, url: string, body = {}, role = "supervisor") {
  return new Promise((resolve, reject) => router({ method, url, body, me: { ...user, role } } as Request,
    { json: resolve } as Response, err => reject(err ?? new Error("Missing route"))));
}
const attempt = () => request(quizzes, "POST", "/quizzes/2/attempts", { userId: 1, answers: [0] }, "fo");
beforeEach(() => {
  vi.clearAllMocks();
  attempts.length = 0;
  quiz.allowRetake = true;
  quiz.kind = "standalone";
  quiz.audience.supervisors = false;
});

it.each(["standalone", "ojt_final", "update"])("withholds %s feedback and enforces the cooldown under lock", async kind => {
  quiz.kind = kind;
  await expect(attempt()).resolves.toMatchObject({ passed: false, correctCount: 0, wrong: [] });
  await expect(attempt()).rejects.toMatchObject({ status: 429 });
  expect(attempts).toHaveLength(1);
});

it("reviews a single-shot attempt only when no retake remains", async () => {
  quiz.allowRetake = false;
  const results = await Promise.allSettled([attempt(), attempt()]);
  expect(results).toContainEqual({ status: "fulfilled", value: expect.objectContaining({ wrong: [expect.objectContaining({ correctIndex: 1 })] }) });
  expect(results).toContainEqual({ status: "rejected", reason: expect.objectContaining({ status: 400 }) });
  expect(attempts).toHaveLength(1);
});

it.each(["GET", "PUT"])("denies supervisor answer key access via %s on either editor", async method => {
  quiz.audience.supervisors = true;
  await expect(request(quizzes, method, "/quizzes/2/versions")).rejects.toMatchObject({ status: 403 });
  await expect(request(updates, method, "/updates/1/versions")).rejects.toMatchObject({ status: 403 });
});

it("returns a conflict if approval wins before send-back", async () => {
  updateDay.mockReturnValueOnce([]);
  await expect(request(ojt, "POST", "/users/1/ojt/days/1/review", {
    actorId: 1, comment: "Redo", decision: "needs_redo",
  })).rejects.toMatchObject({ status: 409 });
  expect(updateDay).toHaveBeenCalledWith({ id: 3, status: "submitted" });
});
