import type { Request, Response } from "express";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ojt from "./ojt";
import quizzes from "./quizzes";

const questions = [{question: "Example", options: ["A", "B"], correctIndex: 0}];
const quiz = {id: 7, kind: "ojt_final", questions, versions: {hi: {questions}}, audience: {all: true}, recipientIds: null};
const progress = vi.fn();
vi.mock("../lib/ojt", () => ({
  getProgress: (id: number) => progress(id),
  getFinalQuiz: () => quiz,
}));
vi.mock("../lib/notify", () => ({}));
vi.mock("@workspace/db", () => ({
  ALL_FOS: {all: true},
  quizzesTable: {id: "id"},
  updatesTable: {id: "id", quizId: "quizId"},
  db: {select: () => ({from: () => ({where: () => [quiz]})})},
}));

beforeEach(() => progress.mockReset());
describe.each(["/ojt/final-quiz", "/quizzes/7"])("%s", url => {
  function read(role: string) {
    const router = url.startsWith("/ojt") ? ojt : quizzes;
    return new Promise((resolve, reject) => {
      router({method: "GET", url, me: {id: 11, role, stage: "ojt"}} as Request,
        {json: resolve} as Response, err => reject(err ?? new Error("Route not matched")));
    });
  }
  it("denies locked FOs using their own progress", async () => {
    progress.mockResolvedValue({finalQuizUnlocked: false});
    await expect(read("fo")).rejects.toMatchObject({status: 403});
    expect(progress).toHaveBeenCalledWith(11);
  });
  it("returns questions without answer keys after unlock", async () => {
    progress.mockResolvedValue({finalQuizUnlocked: true});
    const result = await read("fo");
    expect(result).toMatchObject({id: 7, questions: [{question: "Example"}]});
    expect(JSON.stringify(result)).not.toContain("correctIndex");
  });
  it("keeps staff access independent of trainee progress", async () => {
    await expect(read("admin")).resolves.toMatchObject({id: 7});
    expect(progress).not.toHaveBeenCalled();
  });
});
