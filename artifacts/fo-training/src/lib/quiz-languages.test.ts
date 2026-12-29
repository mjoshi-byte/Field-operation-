import { describe, expect, it } from "vitest";
import { languageOfSheetName, parseQuizRows, splitLanguageSheets, type Parsed } from "@/lib/quiz-sheet";

/** Splitting a multi-language quiz workbook into one table per language. */

const HEAD = ["Question", "Option A", "Option B", "Option C", "Correct"];
const table = (q: string) => [HEAD, [`${q}1`, "क", "ख", "ग", "B"], [`${q}2`, "क", "ख", "ग", "C"]];

function questions(rows: string[][]): Parsed[] {
  const out = parseQuizRows(rows);
  if ("error" in out) throw new Error(out.error);
  return out.rows;
}

describe("languageOfSheetName", () => {
  it("knows English names, codes and native scripts", () => {
    expect(languageOfSheetName("Hindi")).toBe("hi");
    expect(languageOfSheetName("हिंदी")).toBe("hi");
    expect(languageOfSheetName("हिन्दी")).toBe("hi");
    expect(languageOfSheetName("ಕನ್ನಡ")).toBe("kn");
    expect(languageOfSheetName("తెలుగు")).toBe("te");
    expect(languageOfSheetName("मराठी")).toBe("mr");
    expect(languageOfSheetName("mr")).toBe("mr");
    expect(languageOfSheetName("KANNADA questions")).toBe("kn");
    expect(languageOfSheetName("Telugu_Quiz")).toBe("te");
    expect(languageOfSheetName("English")).toBe("en");
  });

  it("returns null for unrelated or ambiguous names", () => {
    expect(languageOfSheetName("Sheet1")).toBeNull();
    expect(languageOfSheetName("Questions")).toBeNull();
    expect(languageOfSheetName("Hindi and Kannada")).toBeNull();
    // A language name inside another word is not a match.
    expect(languageOfSheetName("Hindimix")).toBeNull();
  });
});

describe("splitLanguageSheets: a sheet per language", () => {
  it("takes each language sheet, including native-script names, and leaves English out", () => {
    const { found, ignored } = splitLanguageSheets([
      { name: "English", rows: table("Q") },
      { name: "Hindi", rows: table("प्र") },
      { name: "ಕನ್ನಡ", rows: table("ಪ್ರ") },
      { name: "mr", rows: table("प्र") },
      { name: "తెలుగు", rows: table("ప్ర") },
    ]);
    expect(found.map((f) => [f.language, f.source])).toEqual([
      ["hi", 'Sheet "Hindi"'],
      ["kn", 'Sheet "ಕನ್ನಡ"'],
      ["mr", 'Sheet "mr"'],
      ["te", 'Sheet "తెలుగు"'],
    ]);
    expect(ignored).toEqual(['Sheet "English" (English comes from the main form)']);
    expect(found[1].rows).toEqual(table("ಪ್ರ"));
    expect(questions(found[1].rows).map((r) => [r.question, r.correctIndex, r.problem])).toEqual([
      ["ಪ್ರ1", 1, undefined],
      ["ಪ್ರ2", 2, undefined],
    ]);
  });

  it("keeps only the first table for a language and names the second", () => {
    const { found, ignored } = splitLanguageSheets([
      { name: "Hindi", rows: table("first") },
      { name: "हिंदी", rows: table("second") },
    ]);
    expect(found).toHaveLength(1);
    expect(found[0].rows[1][0]).toBe("first1");
    expect(ignored).toEqual(['Sheet "हिंदी" (a second Hindi table)']);
  });

  it("lists other non-empty sheets as ignored and skips empty ones silently", () => {
    const { found, ignored } = splitLanguageSheets([
      { name: "Instructions", rows: [["Fill in one sheet per language"]] },
      { name: "Sheet3", rows: [] },
      { name: "Kannada", rows: table("ಪ್ರ") },
    ]);
    expect(found.map((f) => f.language)).toEqual(["kn"]);
    expect(ignored).toEqual(['Sheet "Instructions"']);
  });
});

describe("splitLanguageSheets: language-prefixed columns on one sheet", () => {
  it("reads 'Hindi Question', 'Question (Kannada)' and 'te_option_a' styles with a shared Correct column", () => {
    const rows = [
      ["Hindi Question", "Hindi Option A", "Hindi Option B", "Question (Kannada)", "Option A (Kannada)", "Option B (Kannada)", "te_question", "te_option_a", "te_option_b", "Correct"],
      ["हि1", "क", "ख", "ಕ1", "ಅ", "ಆ", "తె1", "అ", "ఆ", "B"],
      ["हि2", "ग", "घ", "ಕ2", "ಇ", "ಈ", "తె2", "ఇ", "ఈ", "A"],
    ];
    const { found, ignored } = splitLanguageSheets([{ name: "Quiz", rows }]);
    expect(ignored).toEqual([]);
    expect(found.map((f) => [f.language, f.source])).toEqual([
      ["hi", "Hindi columns"],
      ["kn", "Kannada columns"],
      ["te", "Telugu columns"],
    ]);
    expect(found[1].rows).toEqual([
      ["question", "option a", "option b", "Correct"],
      ["ಕ1", "ಅ", "ಆ", "B"],
      ["ಕ2", "ಇ", "ಈ", "A"],
    ]);
    for (const f of found) {
      const qs = questions(f.rows);
      expect(qs.map((q) => [q.correctIndex, q.problem])).toEqual([[1, undefined], [0, undefined]]);
    }
  });

  it("uses a language's own Correct column over the shared one", () => {
    const rows = [
      ["Hindi Question", "Hindi Option A", "Hindi Option B", "Hindi Correct", "Marathi Question", "Marathi Option A", "Marathi Option B", "Correct Answer"],
      ["हि1", "क", "ख", "A", "म1", "क", "ख", "B"],
    ];
    const { found } = splitLanguageSheets([{ name: "Sheet1", rows }]);
    expect(found.map((f) => f.rows[0])).toEqual([
      ["question", "option a", "option b", "correct"],
      ["question", "option a", "option b", "Correct Answer"],
    ]);
    expect(questions(found[0].rows)[0].correctIndex).toBe(0);
    expect(questions(found[1].rows)[0].correctIndex).toBe(1);
  });

  it("does not turn a blank language group into questions just because Correct is filled", () => {
    const rows = [
      ["Hindi Question", "Hindi Option A", "Hindi Option B", "Kannada Question", "Kannada Option A", "Kannada Option B", "Correct"],
      ["हि1", "क", "ख", "", "", "", "A"],
      ["हि2", "ग", "घ", "ಕ2", "ಇ", "ಈ", "B"],
      ["हि3", "च", "छ", "", "", "", "B"],
    ];
    const { found } = splitLanguageSheets([{ name: "Sheet1", rows }]);
    const hi = found.find((f) => f.language === "hi")!;
    const kn = found.find((f) => f.language === "kn")!;
    expect(questions(hi.rows)).toHaveLength(3);
    // Only the row where Kannada is filled in; no "Question is blank" rows from the shared Correct value.
    expect(questions(kn.rows).map((q) => [q.question, q.problem])).toEqual([["ಕ2", undefined]]);
  });

  it("gives an entirely blank language group no question rows", () => {
    const rows = [
      ["Hindi Question", "Hindi Option A", "Hindi Option B", "Telugu Question", "Telugu Option A", "Telugu Option B", "Correct"],
      ["हि1", "क", "ख", "", "", "", "A"],
    ];
    const { found, ignored } = splitLanguageSheets([{ name: "Sheet1", rows }]);
    expect(found.map(f => f.language)).toEqual(["hi"]);
    expect(questions(found[0].rows)).toHaveLength(1);
    expect(ignored).toContain("Telugu columns (no questions filled in)");
  });

  it("leaves English columns out and ignores language groups with no question column", () => {
    const rows = [
      ["English Question", "English Option A", "English Option B", "Hindi Question", "Hindi Option A", "Hindi Option B", "Kannada Notes", "Correct"],
      ["Q1", "a", "b", "हि1", "क", "ख", "note", "A"],
    ];
    const { found, ignored } = splitLanguageSheets([{ name: "Sheet1", rows }]);
    expect(found.map((f) => f.language)).toEqual(["hi"]);
    expect(ignored).toEqual(["English columns (English comes from the main form)"]);
  });

  it("finds the header row below a title row and names the sheet when there are several", () => {
    const rows = [
      ["Safety quiz – all languages"],
      ["Marathi Question", "Marathi Option A", "Marathi Option B", "Correct"],
      ["म1", "क", "ख", "B"],
    ];
    const { found } = splitLanguageSheets([{ name: "Notes", rows: [["read me"]] }, { name: "Quiz", rows }]);
    expect(found.map((f) => [f.language, f.source])).toEqual([["mr", 'Marathi columns on sheet "Quiz"']]);
    expect(found[0].rows).toEqual([["question", "option a", "option b", "Correct"], ["म1", "क", "ख", "B"]]);
  });

  it("keeps the first table when a language appears both as a sheet and as columns", () => {
    const cols = [["Hindi Question", "Hindi Option A", "Hindi Option B", "Correct"], ["cols1", "क", "ख", "A"]];
    const { found, ignored } = splitLanguageSheets([
      { name: "Hindi", rows: table("sheet") },
      { name: "Mixed", rows: cols },
    ]);
    expect(found).toHaveLength(1);
    expect(found[0].source).toBe('Sheet "Hindi"');
    expect(ignored).toEqual(['Hindi columns on sheet "Mixed" (a second Hindi table)']);
  });
});
