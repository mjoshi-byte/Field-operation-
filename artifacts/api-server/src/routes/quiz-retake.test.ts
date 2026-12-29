import type { Request, Response } from "express";
import { afterEach, expect, test, vi } from "vitest";
import quizzes from "./quizzes";

const me = { id: 7, role: "fo", stage: "training" };
const quiz = {
  id: 3, kind: "standalone", title: "Safety", allowRetake: true,
  questions: [{ question: "Ready?", options: ["Yes", "No"], correctIndex: 0 }],
  audience: { all: true }, recipientIds: null,
};
const attempt = { id: 1, createdAt: new Date("2026-04-01T12:00:00Z"), passed: false, score: 0 };
const insert = vi.fn();
vi.mock("../lib/notify", () => ({}));
vi.mock("../lib/ojt", () => ({}));
vi.mock("@workspace/db", () => {
  const usersTable = { id: "id" };
  return {
    usersTable, quizzesTable: { id: "id" }, quizAttemptsTable: { userId: "userId", quizId: "quizId", createdAt: "createdAt" },
    db: {
      select: () => ({ from: (table: unknown) => ({
        where: () => table === usersTable ? [me] : [quiz],
        innerJoin: () => ({ where: () => ({ orderBy: () => [{ a: attempt, q: quiz }] }) }),
      }) }),
      transaction: (run: (tx: unknown) => unknown) => run({
        execute: vi.fn(), insert,
        select: () => ({ from: () => ({ where: () => [attempt] }) }),
      }),
    },
  };
});

function request(method: string, url: string) {
  return new Promise((resolve, reject) => {
    quizzes({ method, url, me, body: { userId: me.id, answers: [0], retakeWaitMs: 0 } } as unknown as Request,
      { json: resolve } as Response, err => reject(err ?? new Error("Route not matched")));
  });
}

afterEach(() => { vi.restoreAllMocks(); });
test("history reports the server wait and an early submission cannot override it", async () => {
  const clock = vi.spyOn(Date, "now").mockReturnValue(attempt.createdAt.getTime() + 180_000);
  await expect(request("GET", "/users/7/attempts")).resolves.toMatchObject([{ retakeWaitMs: 120_000 }]);
  await expect(request("POST", "/quizzes/3/attempts")).rejects.toMatchObject({ status: 429 });
  expect(insert).not.toHaveBeenCalled();
  clock.mockReturnValue(attempt.createdAt.getTime() + 301_000);
  await expect(request("GET", "/users/7/attempts")).resolves.toMatchObject([{ retakeWaitMs: 0 }]);
});
