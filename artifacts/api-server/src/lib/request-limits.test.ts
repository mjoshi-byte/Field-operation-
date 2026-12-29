import { expect, it, vi } from "vitest";
import { SubmitQuizAttemptBody, UpdateOjtDayChecksBody, CreateQuizBody } from "@workspace/api-zod";
import { parseBody } from "./http";

it("rejects excessive arrays before invoking the validator", () => {
  const safeParse = vi.fn();
  for (const body of [
    { checked: Array(513) }, { answers: Array(201) }, { questions: Array(201) },
    { versions: [{ questions: [{ options: Array(17) }] }] },
    { extra: Array(10).fill(Array(1500)) },
  ]) expect(() => parseBody({ safeParse }, body)).toThrow(/Too many|too complex/);
  expect(safeParse).not.toHaveBeenCalled();
});

it("returns a short error without reading the validation message", () => {
  const error = { get message(): string { throw Error('message accessed'); } };
  expect(() => parseBody({ safeParse: () => ({ success: false, error }) }, {})).toThrow(/^Invalid request\./);
  expect(() => parseBody(UpdateOjtDayChecksBody, { checked: Array(512).fill(0) })).toThrow(/^Invalid request\./);
});

it("keeps generated quiz and checklist limits consistent with the early checks", () => {
  expect(UpdateOjtDayChecksBody.safeParse({ checked: ['a'.repeat(129)] }).success).toBe(false);
  expect(UpdateOjtDayChecksBody.safeParse({ checked: Array(513).fill('a') }).success).toBe(false);
  expect(SubmitQuizAttemptBody.safeParse({ userId: 1, answers: Array(201).fill(0) }).success).toBe(false);
  const quiz = { title: 'Test', actorId: 1, passMark: 80, allowRetake: true, questions: [{ question: 'Test', options: ['a','b'], correctIndex: 0 }] };
  expect(parseBody(CreateQuizBody, quiz)).toEqual(quiz);
  expect(CreateQuizBody.safeParse({ ...quiz, questions: Array(201).fill(quiz.questions[0]) }).success).toBe(false);
});
