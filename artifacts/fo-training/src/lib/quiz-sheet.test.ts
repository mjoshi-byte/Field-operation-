import { describe, expect, it } from "vitest";
import { matchVersionRows, parseQuizRows, versionDrift, type EnglishQ, type Parsed } from "./quiz-sheet";

const HEAD = ["Question", "Option A", "Option B", "Option C", "Option D", "Correct"];

function parse(rows: string[][]): Parsed[] {
  const out = parseQuizRows([HEAD, ...rows]);
  if ("error" in out) throw new Error(out.error);
  return out.rows;
}

const english: EnglishQ[] = [
  { question: "Q1", options: ["a", "b", "c", "d"], correctIndex: 1 },
  { question: "Q2", options: ["a", "b", "c"], correctIndex: 2 },
];

describe("parseQuizRows", () => {
  it("reads a letter, a number, or the option text as the correct answer", () => {
    const rows = parse([
      ["Q1", "red", "blue", "green", "", "B"],
      ["Q2", "red", "blue", "green", "", "3"],
      ["Q3", "red", "blue", "green", "", "Green"],
    ]);
    expect(rows.map((r) => r.correctIndex)).toEqual([1, 2, 2]);
    expect(rows.every((r) => !r.problem)).toBe(true);
  });

  it("drops blank options and shifts the correct answer to match", () => {
    const [r] = parse([["Q", "one", "", "three", "four", "D"]]);
    expect(r.options).toEqual(["one", "three", "four"]);
    expect(r.correctIndex).toBe(2);
    expect(r.problem).toBeUndefined();
  });

  it("flags a correct answer that points to a blank option", () => {
    const [r] = parse([["Q", "one", "", "three", "", "B"]]);
    expect(r.problem).toMatch(/points to a blank option/);
  });

  it("flags correct-answer text that matches no option", () => {
    const [r] = parse([["Q", "one", "two", "", "", "seven"]]);
    expect(r.problem).toMatch(/doesn't match an option/);
  });

  it("flags blank question, too few options, blank answer and duplicate options", () => {
    const rows = parse([
      ["", "one", "two", "", "", "A"],
      ["Q", "one", "", "", "", "A"],
      ["Q", "one", "two", "", "", ""],
      ["Q", "Same", "same", "", "", "A"],
    ]);
    expect(rows.map((r) => r.problem)).toEqual([
      "Question is blank",
      "Needs at least 2 options",
      "Correct answer is blank",
      "Two options are the same",
    ]);
  });

  it("reports line numbers from the sheet", () => {
    const rows = parse([["Q1", "a", "b", "", "", "A"], ["Q2", "a", "b", "", "", "B"]]);
    expect(rows.map((r) => r.line)).toEqual([2, 3]);
  });

  it("asks for headings when they are missing", () => {
    const out = parseQuizRows([["foo", "bar"], ["x", "y"]]);
    expect("error" in out && out.error).toMatch(/headings/);
  });

  it("asks for option columns when fewer than two are found", () => {
    const out = parseQuizRows([["Question", "Option A", "Correct"], ["Q", "a", "A"]]);
    expect("error" in out && out.error).toMatch(/option columns/);
  });
});

describe("matchVersionRows", () => {
  it("accepts rows that match English in order", () => {
    const rows = parse([["प्र1", "क", "ख", "ग", "घ", "B"], ["प्र2", "क", "ख", "ग", "", "C"]]);
    const m = matchVersionRows(rows, english);
    expect(m.countProblem).toBeUndefined();
    expect(m.rows.every((r) => !r.problem)).toBe(true);
  });

  it("flags a different correct answer, naming the English question", () => {
    const rows = parse([["प्र1", "क", "ख", "ग", "घ", "A"], ["प्र2", "क", "ख", "ग", "", "C"]]);
    const m = matchVersionRows(rows, english);
    expect(m.rows[0].problem).toBe("Correct answer is A, but in English question 1 it is B");
    expect(m.rows[1].problem).toBeUndefined();
  });

  it("flags a different number of options", () => {
    const rows = parse([["प्र1", "क", "ख", "ग", "", "B"], ["प्र2", "क", "ख", "ग", "", "C"]]);
    expect(matchVersionRows(rows, english).rows[0].problem).toBe("Has 3 options, but English question 1 has 4");
  });

  it("flags extra rows and reports the count", () => {
    const rows = parse([
      ["प्र1", "क", "ख", "ग", "घ", "B"],
      ["प्र2", "क", "ख", "ग", "", "C"],
      ["प्र3", "क", "ख", "", "", "A"],
    ]);
    const m = matchVersionRows(rows, english);
    expect(m.rows[2].problem).toBe("There is no English question 3 to match this row to");
    expect(m.countProblem).toMatch(/3 questions, but the English quiz has 2/);
  });

  it("reports missing rows in the count", () => {
    const rows = parse([["प्र1", "क", "ख", "ग", "घ", "B"]]);
    const m = matchVersionRows(rows, english);
    expect(m.rows[0].problem).toBeUndefined();
    expect(m.countProblem).toMatch(/1 question, but the English quiz has 2/);
  });

  it("ignores blank English options when counting", () => {
    const en: EnglishQ[] = [{ question: "Q", options: ["a", " ", "b"], correctIndex: 0 }];
    const rows = parse([["प्र", "क", "ख", "", "", "A"]]);
    expect(matchVersionRows(rows, en).rows[0].problem).toBeUndefined();
  });

  it("keeps a row's own parse problem", () => {
    const rows = parse([["", "क", "ख", "ग", "घ", "B"], ["प्र2", "क", "ख", "ग", "", "C"]]);
    expect(matchVersionRows(rows, english).rows[0].problem).toBe("Question is blank");
  });
});

describe("versionDrift", () => {
  const copy = () => english.map((q) => ({ ...q, options: [...q.options] }));

  it("passes a version that matches English", () => {
    expect(versionDrift(copy(), english)).toBeNull();
  });

  it("names the question whose correct answer changed", () => {
    const v = copy();
    v[1].correctIndex = 0;
    expect(versionDrift(v, english)).toBe("question 2 marks A as correct, but English question 2 marks C");
  });

  it("names the question with a different number of options", () => {
    const v = copy();
    v[0].options.pop();
    expect(versionDrift(v, english)).toBe("question 1 has 3 options, but English question 1 has 4");
  });

  it("reports a different question count", () => {
    expect(versionDrift(copy().slice(0, 1), english)).toMatch(/has 1 question, but the English quiz has 2 questions/);
    expect(versionDrift([...copy(), english[0]], english)).toMatch(/has 3 questions, but the English quiz has 2 questions/);
  });
});
