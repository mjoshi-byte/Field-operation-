import { describe, expect, it } from "vitest";
import { parseQuizRows, splitLanguageSheets, takeSheetDetails } from "./quiz-sheet";

const HEAD = ["Question", "Option A", "Option B", "Correct"];

describe("language details from the workbook", () => {
  it("reads Title / Description / Body label rows above a language sheet's questions", () => {
    const { found } = splitLanguageSheets([{ name: "Hindi", rows: [
      ["Title", "सुरक्षा"],
      ["Description", "छोटा विवरण"],
      ["Body", "पूरा पाठ"],
      HEAD,
      ["प्रश्न 1", "क", "ख", "A"],
    ] }]);
    expect(found).toHaveLength(1);
    expect(found[0].details).toEqual({ title: "सुरक्षा", description: "छोटा विवरण", body: "पूरा पाठ" });
    const parsed = parseQuizRows(found[0].rows);
    if ("error" in parsed) throw new Error(parsed.error);
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.rows[0].line).toBe(5);
    expect(parsed.rows[0].problem).toBeUndefined();
  });

  it("reads Title / Description columns beside a language sheet's questions and keeps them out of the options", () => {
    const { details, rows } = takeSheetDetails([
      [...HEAD, "Title", "Description"],
      ["Q1", "a", "b", "B", "ಶೀರ್ಷಿಕೆ", ""],
      ["Q2", "a", "b", "A", "", "ವಿವರಣೆ"],
    ]);
    expect(details).toEqual({ title: "ಶೀರ್ಷಿಕೆ", description: "ವಿವರಣೆ" });
    expect(rows[0]).toEqual(HEAD);
    const parsed = parseQuizRows(rows);
    if ("error" in parsed) throw new Error(parsed.error);
    expect(parsed.rows.map((r) => r.options)).toEqual([["a", "b"], ["a", "b"]]);
  });

  it("reads language-prefixed Title / Description / Body columns from the first filled-in row", () => {
    const { found } = splitLanguageSheets([{ name: "Sheet1", rows: [
      ["English Question", "English Option A", "English Option B", "Hindi Question", "Hindi Option A", "Hindi Option B", "Hindi Title", "Hindi Description", "Hindi Body", "Correct"],
      ["Q1", "a", "b", "प्र1", "क", "ख", "शीर्षक", "", "पाठ", "A"],
      ["Q2", "a", "b", "प्र2", "क", "ख", "", "", "", "B"],
    ] }]);
    expect(found).toHaveLength(1);
    expect(found[0].details).toEqual({ title: "शीर्षक", body: "पाठ" });
    const parsed = parseQuizRows(found[0].rows);
    if ("error" in parsed) throw new Error(parsed.error);
    expect(parsed.rows.map((r) => [r.question, r.options.length, r.problem])).toEqual([["प्र1", 2, undefined], ["प्र2", 2, undefined]]);
  });

  it("fills gaps from a details sheet and returns details for languages without questions", () => {
    const { found, detailsOnly, ignored } = splitLanguageSheets([
      { name: "Telugu", rows: [["Title", "తెలుగు శీర్షిక"], HEAD, ["Q", "a", "b", "A"]] },
      { name: "Details", rows: [
        ["Language", "Title", "Description"],
        ["Telugu", "ignored – sheet already has one", "తెలుగు వివరణ"],
        ["मराठी", "मराठी शीर्षक", ""],
        ["English", "Safety", "Short"],
      ] },
    ]);
    expect(found.map((f) => [f.language, f.details])).toEqual([["te", { title: "తెలుగు శీర్షిక", description: "తెలుగు వివరణ" }]]);
    expect(detailsOnly).toEqual([{ language: "mr", source: 'Sheet "Details"', details: { title: "मराठी शीर्षक" } }]);
    expect(ignored).toEqual([]);
  });

  it("returns details-only languages from Title columns without a question column", () => {
    const { found, detailsOnly } = splitLanguageSheets([{ name: "Sheet1", rows: [
      ["English Question", "English Option A", "English Option B", "Hindi Question", "Hindi Option A", "Hindi Option B", "Marathi Title", "Marathi Description", "Correct"],
      ["Q1", "a", "b", "प्र1", "क", "ख", "मराठी शीर्षक", "", "A"],
      ["Q2", "a", "b", "प्र2", "क", "ख", "", "वर्णन", "B"],
    ] }]);
    expect(found.map((f) => f.language)).toEqual(["hi"]);
    expect(detailsOnly.map((d) => [d.language, d.details])).toEqual([["mr", { title: "मराठी शीर्षक", description: "वर्णन" }]]);
  });

  it("treats the all-languages template with blank questions but a filled-in title as details only", () => {
    const { found, detailsOnly } = splitLanguageSheets([{ name: "Sheet1", rows: [
      ["English Question", "English Option A", "Hindi Question", "Hindi Option A", "Hindi Title", "Telugu Question", "Telugu Option A", "Telugu Title", "Correct"],
      ["Q1", "a", "प्र1", "क", "", "", "", "తెలుగు శీర్షిక", "A"],
    ] }]);
    expect(found.map((f) => f.language)).toEqual(["hi"]);
    expect(detailsOnly.map((d) => [d.language, d.details])).toEqual([["te", { title: "తెలుగు శీర్షిక" }]]);
  });

  it("treats a language sheet with only label rows as details only, and a details sheet merges into it", () => {
    const { found, detailsOnly } = splitLanguageSheets([
      { name: "Kannada", rows: [["Title", "ಶೀರ್ಷಿಕೆ"], HEAD] },
      { name: "Details", rows: [["Language", "Description"], ["Kannada", "ವಿವರಣೆ"]] },
    ]);
    expect(found).toEqual([]);
    expect(detailsOnly.map((d) => [d.language, d.details])).toEqual([["kn", { title: "ಶೀರ್ಷಿಕೆ", description: "ವಿವರಣೆ" }]]);
  });

  it("merges detail-only columns into the language's question table on another sheet", () => {
    const { found, detailsOnly, ignored } = splitLanguageSheets([
      { name: "Sheet1", rows: [["Hindi Title"], ["शीर्षक"]] },
      { name: "Hindi", rows: [HEAD, ["प्र", "क", "ख", "A"]] },
    ]);
    expect(detailsOnly).toEqual([]);
    expect(ignored).toEqual([]);
    expect(found.map((f) => [f.language, f.details])).toEqual([["hi", { title: "शीर्षक" }]]);
    const parsed = parseQuizRows(found[0].rows);
    if ("error" in parsed) throw new Error(parsed.error);
    expect(parsed.rows.map((r) => r.question)).toEqual(["प्र"]);
  });

  it("keeps a Details-sheet language as details only when its template columns are blank", () => {
    const { found, detailsOnly, ignored } = splitLanguageSheets([
      { name: "Sheet1", rows: [
        ["English Question", "English Option A", "Hindi Question", "Hindi Option A", "Kannada Question", "Kannada Option A", "Correct"],
        ["Q1", "a", "प्र1", "क", "", "", "A"],
      ] },
      { name: "Details", rows: [["Language", "Title"], ["Kannada", "ಶೀರ್ಷಿಕೆ"]] },
    ]);
    expect(found.map((f) => f.language)).toEqual(["hi"]);
    expect(detailsOnly.map((d) => [d.language, d.details])).toEqual([["kn", { title: "ಶೀರ್ಷಿಕೆ" }]]);
    expect(ignored.join(" ")).not.toMatch(/Kannada/);
  });

  it("keeps detail-only columns as details only when the language's sheet has just headings", () => {
    const { found, detailsOnly } = splitLanguageSheets([
      { name: "Telugu", rows: [HEAD] },
      { name: "Sheet1", rows: [["Telugu Title", "Telugu Description"], ["శీర్షిక", "వివరణ"]] },
    ]);
    expect(found).toEqual([]);
    expect(detailsOnly.map((d) => [d.language, d.details])).toEqual([["te", { title: "శీర్షిక", description: "వివరణ" }]]);
  });

  it("lets a filled-in table replace a blank one for the same language", () => {
    const { found, ignored } = splitLanguageSheets([
      { name: "Sheet1", rows: [["Hindi Question", "Hindi Option A", "Hindi Title"], ["", "", "शीर्षक"]] },
      { name: "Hindi", rows: [HEAD, ["प्र", "क", "ख", "A"]] },
    ]);
    expect(ignored).toEqual([]);
    expect(found.map((f) => [f.language, f.details])).toEqual([["hi", { title: "शीर्षक" }]]);
    expect(found[0].rows).toHaveLength(2);
  });

  it("reports a blank language table with no details as having no questions", () => {
    const { found, detailsOnly, ignored } = splitLanguageSheets([{ name: "Marathi", rows: [HEAD] }]);
    expect(found).toEqual([]);
    expect(detailsOnly).toEqual([]);
    expect(ignored).toEqual(['Sheet "Marathi" (no questions filled in)']);
  });

  it("leaves details empty when the file has none", () => {
    const { found } = splitLanguageSheets([{ name: "kn", rows: [HEAD, ["Q", "a", "b", "A"]] }]);
    expect(found[0].details).toEqual({});
  });
});
