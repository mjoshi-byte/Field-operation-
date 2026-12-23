// @vitest-environment jsdom
import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { readSheetFile, readSheetFiles, SheetError } from "@/lib/sheet-file";
import { parseQuizRows, splitLanguageSheets } from "@/lib/quiz-sheet";

/** Reading every sheet of a real .xlsx workbook (zip of XML parts, as Excel writes it). */

type Cell = string | number | { inline: string } | { bool: boolean };

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const colName = (i: number) => (i >= 26 ? String.fromCharCode(64 + Math.floor(i / 26)) : "") + String.fromCharCode(65 + (i % 26));

/**
 * Builds an .xlsx the way Excel does: strings in sharedStrings.xml, cells with r="B2" references
 * (empty cells omitted), and sheets listed in workbook.xml in tab order. Each sheet's file number is
 * the reverse of its tab position, so a reader that goes by file name gets the order wrong.
 */
function xlsx(sheets: { name: string; rows: Cell[][] }[]): Uint8Array {
  const shared: string[] = [];
  const sid = (s: string) => (shared.includes(s) ? shared.indexOf(s) : shared.push(s) - 1);
  const files: Record<string, Uint8Array> = {};
  const fileNo = (i: number) => sheets.length - i;
  sheets.forEach((sh, i) => {
    const rows = sh.rows
      .map((r, ri) => {
        const cells = r
          .map((c, ci) => {
            const ref = `${colName(ci)}${ri + 1}`;
            if (c === "") return "";
            if (typeof c === "number") return `<c r="${ref}"><v>${c}</v></c>`;
            if (typeof c === "string") return `<c r="${ref}" t="s"><v>${sid(c)}</v></c>`;
            if ("inline" in c) return `<c r="${ref}" t="inlineStr"><is><t>${esc(c.inline)}</t></is></c>`;
            return `<c r="${ref}" t="b"><v>${c.bool ? 1 : 0}</v></c>`;
          })
          .join("");
        return `<row r="${ri + 1}">${cells}</row>`;
      })
      .join("");
    files[`xl/worksheets/sheet${fileNo(i)}.xml`] = strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rows}</sheetData></worksheet>`,
    );
  });
  files["xl/workbook.xml"] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets
      .map((sh, i) => `<sheet name="${esc(sh.name)}" sheetId="${i + 1}" r:id="rId${fileNo(i)}"/>`)
      .join("")}</sheets></workbook>`,
  );
  files["xl/_rels/workbook.xml.rels"] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets
      .map((_, i) => `<Relationship Id="rId${fileNo(i)}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${fileNo(i)}.xml"/>`)
      .join("")}<Relationship Id="rId99" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/></Relationships>`,
  );
  files["xl/sharedStrings.xml"] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${shared.length}" uniqueCount="${shared.length}">${shared
      .map((s) => `<si><t xml:space="preserve">${esc(s)}</t></si>`)
      .join("")}</sst>`,
  );
  files["[Content_Types].xml"] = strToU8(`<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>`);
  return zipSync(files);
}

const file = (bytes: Uint8Array | string, name: string) => new File([bytes], name);

const HEAD = ["Question", "Option A", "Option B", "Option C", "Correct"];

describe("readSheetFiles (.xlsx)", () => {
  const workbook = xlsx([
    { name: "English", rows: [HEAD, ["Q1", "a", "b", "c", "B"]] },
    { name: "हिंदी", rows: [HEAD, ["प्र1", "क", "ख", "ग", "B"], ["", "", "", "", ""], ["  प्र2 ", { inline: "क" }, "ख", "", 1]] },
    { name: "ಕನ್ನಡ", rows: [HEAD, ["ಪ್ರ1", "ಅ", "", "ಇ", "C"]] },
    { name: "Notes", rows: [["Fill & check", { bool: true }]] },
  ]);

  it("reads every sheet in tab order, with names, shared and inline strings, numbers and booleans", async () => {
    const sheets = await readSheetFiles(file(workbook, "Quiz.xlsx"));
    expect(sheets.map((s) => s.name)).toEqual(["English", "हिंदी", "ಕನ್ನಡ", "Notes"]);
    // Blank rows dropped, cells trimmed.
    expect(sheets[1].rows).toEqual([HEAD, ["प्र1", "क", "ख", "ग", "B"], ["प्र2", "क", "ख", "", "1"]]);
    // A skipped (empty) cell keeps later cells in their own column.
    expect(sheets[2].rows[1]).toEqual(["ಪ್ರ1", "ಅ", "", "ಇ", "C"]);
    expect(sheets[3].rows).toEqual([["Fill & check", "TRUE"]]);
  });

  it("feeds every language sheet into the quiz import, leaving English out", async () => {
    const { found, ignored } = splitLanguageSheets(await readSheetFiles(file(workbook, "Quiz.xlsx")));
    expect(found.map((f) => f.language)).toEqual(["hi", "kn"]);
    expect(ignored).toEqual(['Sheet "English" (English comes from the main form)', 'Sheet "Notes"']);
    const kn = parseQuizRows(found[1].rows);
    if ("error" in kn) throw new Error(kn.error);
    expect(kn.rows.map((r) => [r.options, r.correctIndex, r.problem])).toEqual([[["ಅ", "ಇ"], 1, undefined]]);
  });

  it("readSheetFile still returns just the first tab", async () => {
    expect(await readSheetFile(file(workbook, "Quiz.xlsx"))).toEqual([HEAD, ["Q1", "a", "b", "c", "B"]]);
  });

  it("explains files it can't read", async () => {
    await expect(readSheetFiles(file("not a zip", "Quiz.xlsx"))).rejects.toThrow(SheetError);
    await expect(readSheetFiles(file("x", "Quiz.xls"))).rejects.toThrow(/Old Excel files/);
    await expect(readSheetFiles(file("x", "Quiz.pdf"))).rejects.toThrow(/\.csv or \.xlsx/);
  });
});

describe("readSheetFiles (.csv)", () => {
  it("returns one sheet named after the file, so a language-named CSV is recognised", async () => {
    const csv = "\uFEFFQuestion,Option A,Option B,Correct\r\nప్ర1,అ,ఆ,B\r\n,,,\r\n";
    const sheets = await readSheetFiles(file(csv, "Telugu.csv"));
    expect(sheets).toEqual([{ name: "Telugu", rows: [["Question", "Option A", "Option B", "Correct"], ["ప్ర1", "అ", "ఆ", "B"]] }]);
    expect(splitLanguageSheets(sheets).found.map((f) => f.language)).toEqual(["te"]);
  });
});
