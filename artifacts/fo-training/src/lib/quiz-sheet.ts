import { matchHeaders } from "./sheet-file";

/** Turning quiz spreadsheet rows (Question, Option A…F, Correct) into questions. */

export type Parsed = { line: number; question: string; options: string[]; correctIndex: number; problem?: string };

const MAX_OPTIONS = 6;
export const LETTERS = "ABCDEF";

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
/** "Option A", "Option 1", "Choice B", "A", "Opt 3" → 0-based position; anything else → -1. */
function optionPos(header: string) {
  const m = norm(header).match(/^(?:option|choice|opt|answeroption)?([a-f]|[1-6])$/);
  if (!m) return -1;
  return /[a-f]/.test(m[1]) ? m[1].charCodeAt(0) - 97 : Number(m[1]) - 1;
}

/** Turns spreadsheet rows into questions, with a reason for any row that can't be used. */
export function parseQuizRows(sheet: string[][]): { rows: Parsed[] } | { error: string } {
  const found = matchHeaders(sheet, { question: ["question", "questions", "question text", "q"], correct: ["correct", "answer", "correct answer", "correct option", "right answer", "key"] }, ["question", "correct"]);
  if (!found) return { error: "The first row needs headings: Question, Option A, Option B, … and Correct. Download the template to see the layout." };
  const header = sheet[found.headerRow - 1];
  const optCols = header
    .map((h, col) => ({ col, pos: col === found.cols.question || col === found.cols.correct ? -1 : optionPos(h) }))
    .filter((o) => o.pos >= 0 && o.pos < MAX_OPTIONS)
    .sort((a, b) => a.pos - b.pos);
  if (optCols.length < 2) return { error: "Couldn't find the option columns. Name them Option A, Option B, Option C… (up to F)." };

  const rows = found.body.map((r, i): Parsed => {
    const line = found.headerRow + i + 1;
    const question = (r[found.cols.question] ?? "").trim();
    const raw = optCols.map((o) => (r[o.col] ?? "").trim());
    const correctRaw = (r[found.cols.correct] ?? "").trim();
    // Which written option is correct: a letter, a number, or the option's own text.
    let rawIdx = -1;
    if (/^[a-f]$/i.test(correctRaw)) rawIdx = optCols.findIndex((o) => o.pos === correctRaw.toUpperCase().charCodeAt(0) - 65);
    else if (/^[1-6]$/.test(correctRaw)) rawIdx = optCols.findIndex((o) => o.pos === Number(correctRaw) - 1);
    else if (correctRaw) rawIdx = raw.findIndex((o) => o.toLowerCase() === correctRaw.toLowerCase());
    const kept = raw.map((o, idx) => ({ o, idx })).filter((x) => x.o);
    const options = kept.map((x) => x.o);
    const correctIndex = kept.findIndex((x) => x.idx === rawIdx);
    const problem = !question
      ? "Question is blank"
      : options.length < 2
        ? "Needs at least 2 options"
        : !correctRaw
          ? "Correct answer is blank"
          : rawIdx < 0
            ? `Correct answer "${correctRaw}" doesn't match an option. Use a letter (A, B…) or the option's exact text.`
            : correctIndex < 0
              ? `Correct answer ${correctRaw} points to a blank option`
              : new Set(options.map((o) => o.toLowerCase())).size !== options.length
                ? "Two options are the same"
                : undefined;
    return { line, question, options, correctIndex: Math.max(0, correctIndex), problem };
  });
  return { rows };
}

export type EnglishQ = { question: string; options: string[]; correctIndex: number };
export type VersionMatch = { rows: Parsed[]; countProblem?: string };

/**
 * Lines up a translated quiz file with the English questions by row order (row 1 → question 1, …).
 * Each row must have the same number of options and the same correct answer as its English question.
 * A count mismatch means the order can't be trusted, so it is reported for the whole file.
 */
/** The questions to keep after an import: matched rows replace the text, rows with problems keep what was there. */
export function mergeVersionRows(rows: Parsed[], english: EnglishQ[], current: EnglishQ[]): EnglishQ[] {
  return english.map((en, i) => {
    const r = rows[i];
    if (r && !r.problem) return { question: r.question, options: r.options, correctIndex: r.correctIndex };
    const keep = current[i] ?? en;
    return { ...keep, options: [...keep.options] };
  });
}

export function matchVersionRows(parsed: Parsed[], english: EnglishQ[]): VersionMatch {
  const rows = parsed.map((r, i): Parsed => {
    if (r.problem) return r;
    const en = english[i];
    if (!en) return { ...r, problem: `There is no English question ${i + 1} to match this row to` };
    const enOpts = en.options.filter((o) => o.trim()).length;
    if (r.options.length !== enOpts) return { ...r, problem: `Has ${r.options.length} options, but English question ${i + 1} has ${enOpts}` };
    if (r.correctIndex !== en.correctIndex) return { ...r, problem: `Correct answer is ${LETTERS[r.correctIndex]}, but in English question ${i + 1} it is ${LETTERS[en.correctIndex]}` };
    return r;
  });
  const countProblem = parsed.length === english.length
    ? undefined
    : `The file has ${parsed.length} question${parsed.length === 1 ? "" : "s"}, but the English quiz has ${english.length}. Rows are matched in order, so the counts must be the same.`;
  return { rows, countProblem };
}

/**
 * Checks a hand-edited language version against English before saving: same number of questions,
 * same number of options, and the same correct answer for each. Returns the first difference
 * (naming the question) or null when they line up.
 */
export function versionDrift(questions: EnglishQ[], english: EnglishQ[]): string | null {
  if (questions.length !== english.length) {
    const n = (c: number) => `${c} question${c === 1 ? "" : "s"}`;
    return `has ${n(questions.length)}, but the English quiz has ${n(english.length)}. Add or remove questions so they match English.`;
  }
  for (let i = 0; i < questions.length; i++) {
    const q = questions[i];
    const en = english[i];
    if (q.options.length !== en.options.length) return `question ${i + 1} has ${q.options.length} options, but English question ${i + 1} has ${en.options.length}`;
    if (q.correctIndex !== en.correctIndex) return `question ${i + 1} marks ${LETTERS[q.correctIndex] ?? "?"} as correct, but English question ${i + 1} marks ${LETTERS[en.correctIndex] ?? "?"}`;
  }
  return null;
}

/** Names a sheet or column prefix can use for each language: code, English name, and the language's own script. */
const LANGUAGE_NAMES: Record<string, string[]> = {
  en: ["en", "english", "eng"],
  hi: ["hi", "hindi", "हिन्दी", "हिंदी"],
  kn: ["kn", "kannada", "ಕನ್ನಡ"],
  te: ["te", "telugu", "తెలుగు"],
  mr: ["mr", "marathi", "मराठी"],
};

/** "hi" → "Hindi". */
export const languageEnglishName = (code: string) => (LANGUAGE_NAMES[code]?.[1] ?? code).replace(/^./, (c) => c.toUpperCase());

/** Words in a sheet name or header ("Hindi Option A", "Question (हिन्दी)", "hi_question" → ["hindi","option","a"]…). */
const words = (s: string) => s.toLowerCase().split(/[\s_\-–—()[\]{}:/\\|.,]+/u).filter(Boolean);
function languageOfWord(w: string): string | null {
  for (const [code, names] of Object.entries(LANGUAGE_NAMES)) if (names.includes(w)) return code;
  return null;
}

/** The language a sheet name refers to ("Hindi", "Kannada questions", "తెలుగు", "mr"), or null. */
export function languageOfSheetName(name: string): string | null {
  const ws = words(name);
  const found = new Set(ws.map(languageOfWord).filter((c): c is string => !!c));
  return found.size === 1 ? [...found][0] : null;
}

const CORRECT_HEADERS = ["correct", "answer", "correctanswer", "correctoption", "rightanswer", "key"];

/** Optional translated title / description / update body carried in the workbook next to a language's questions. */
export type LanguageDetails = { title?: string; description?: string; body?: string };
type DetailKey = keyof LanguageDetails;
const DETAIL_HEADERS: Record<DetailKey, string[]> = {
  title: ["title", "heading"],
  description: ["description", "shortdescription", "desc", "summary"],
  body: ["body", "bodytext", "message", "content"],
};
/** "Title", "Short description", "Body:" → the detail it names, or null. */
function detailOf(header: string): DetailKey | null {
  const n = norm(header);
  for (const k of Object.keys(DETAIL_HEADERS) as DetailKey[]) if (DETAIL_HEADERS[k].includes(n)) return k;
  return null;
}
const isQuestionHeader = (cell: string) => ["question", "questions", "questiontext", "q"].includes(norm(cell));

/**
 * Pulls the details out of one language's sheet and returns the rows left for the questions.
 * Details can be label rows above the question headings ("Title | …", "Description | …", "Body | …")
 * or Title / Description / Body columns beside the questions (the first filled-in cell is used).
 */
export function takeSheetDetails(rows: string[][]): { details: LanguageDetails; rows: string[][] } {
  const details: LanguageDetails = {};
  const set = (k: DetailKey, v: string | undefined) => { const t = (v ?? "").trim(); if (t && !details[k]) details[k] = t; };
  const headerAt = rows.findIndex((r) => r.some(isQuestionHeader));
  const kept: string[][] = [];
  rows.forEach((r, i) => {
    if (headerAt < 0 || i < headerAt) {
      const first = r.findIndex((c) => (c ?? "").trim());
      const key = first >= 0 ? detailOf(r[first]) : null;
      // Kept as an empty row so the question headings keep their row number in messages.
      if (key) { set(key, r.slice(first + 1).find((c) => (c ?? "").trim())); kept.push([]); return; }
    }
    kept.push(r);
  });
  if (headerAt >= 0) {
    const h = kept.findIndex((r) => r.some(isQuestionHeader));
    const header = kept[h];
    const detailCols = header.map((c, col) => ({ col, key: detailOf(c) })).filter((x): x is { col: number; key: DetailKey } => !!x.key);
    if (detailCols.length) {
      for (const { col, key } of detailCols) set(key, kept.slice(h + 1).map((r) => r[col]).find((c) => (c ?? "").trim()));
      const drop = new Set(detailCols.map((d) => d.col));
      const strip = (r: string[]) => r.filter((_, col) => !drop.has(col));
      // Rows that only carried details (no question cells) are dropped so they aren't read as blank questions.
      return { details, rows: [...kept.slice(0, h), strip(header), ...kept.slice(h + 1).map(strip).filter((r) => r.some((c) => (c ?? "").trim()))] };
    }
  }
  return { details, rows: kept };
}

export type LanguageSheet = { language: string; source: string; rows: string[][]; details: LanguageDetails };
/** A language that only has a title / description / body in the workbook, with no questions of its own. */
export type LanguageDetailsOnly = { language: string; source: string; details: LanguageDetails };

const hasDetails = (d: LanguageDetails) => Object.values(d).some((v) => (v ?? "").trim());
/** True when a table has nothing but (at most) its heading row: no question filled in. */
const noQuestionCells = (rows: string[][]) => {
  const blank = (r: string[]) => !r.some((c) => (c ?? "").trim());
  const h = rows.findIndex((r) => r.some(isQuestionHeader));
  return h < 0 ? rows.every(blank) : rows.slice(h + 1).every(blank);
};

/**
 * Splits a workbook into one table per language.
 * Layout 1: a sheet per language, named after it (Hindi, Kannada…).
 * Layout 2: one sheet with language-prefixed columns (Hindi Question, Hindi Option A… Hindi Correct).
 *   A shared, unprefixed Correct column is used for any language that has no Correct column of its own.
 * English sheets / columns are left out: the English questions come from the main form.
 * Each language may also carry a title / description / body (see takeSheetDetails), either in its own table or on a
 * separate details sheet (Language, Title, Description, Body); these come back as `details`.
 * Languages with details but no questions in the file (a details-sheet row, Title-only columns, or a language
 * table whose questions are blank) come back in `detailsOnly`.
 */
export function splitLanguageSheets(sheets: { name: string; rows: string[][] }[]): { found: LanguageSheet[]; detailsOnly: LanguageDetailsOnly[]; ignored: string[] } {
  const found: LanguageSheet[] = [];
  const detailsOnly: LanguageDetailsOnly[] = [];
  const addDetailsOnly = (language: string, source: string, d: LanguageDetails) => {
    if (language === "en" || !hasDetails(d)) return;
    const x = detailsOnly.find((y) => y.language === language);
    if (!x) { detailsOnly.push({ language, source, details: { ...d } }); return; }
    for (const k of Object.keys(d) as DetailKey[]) if (d[k] && !x.details[k]) x.details[k] = d[k];
    if (!x.source.includes(source)) x.source += `, ${source}`;
  };
  const ignored: string[] = [];
  const seen = new Set<string>();
  const detailsSheet = new Map<string, LanguageDetails>();
  const detailsFrom: string[] = [];
  const add = (s: LanguageSheet) => {
    if (s.language === "en") { ignored.push(`${s.source} (English comes from the main form)`); return; }
    if (seen.has(s.language)) {
      // A blank table (e.g. empty template columns) gives way to a later one with questions; its details are kept as gap-fillers.
      const i = found.findIndex((x) => x.language === s.language);
      if (i >= 0 && noQuestionCells(found[i].rows) && !noQuestionCells(s.rows)) {
        const prev = found[i];
        for (const k of Object.keys(prev.details) as DetailKey[]) if (prev.details[k] && !s.details[k]) s.details[k] = prev.details[k];
        found[i] = s;
        return;
      }
      ignored.push(`${s.source} (a second ${languageEnglishName(s.language)} table)`);
      return;
    }
    seen.add(s.language);
    found.push(s);
  };

  for (const sheet of sheets) {
    const lang = languageOfSheetName(sheet.name);
    if (lang) { add({ language: lang, source: `Sheet "${sheet.name}"`, ...takeSheetDetails(sheet.rows) }); continue; }
    if (readDetailsSheet(sheet.rows, detailsSheet)) { detailsFrom.push(`sheet "${sheet.name}"`); continue; }

    // Language-prefixed columns: look for the header row within the first 5 rows.
    let split = false;
    for (let h = 0; h < Math.min(5, sheet.rows.length) && !split; h++) {
      const header = sheet.rows[h];
      const groups = new Map<string, { col: number; base: string }[]>();
      const shared: { col: number; base: string }[] = [];
      header.forEach((cell, col) => {
        const ws = words(cell);
        const langs = ws.map(languageOfWord);
        const hit = langs.findIndex(Boolean);
        if (hit < 0) { if (cell) shared.push({ col, base: cell }); return; }
        const base = ws.filter((_, i) => i !== hit).join(" ");
        const code = langs[hit]!;
        groups.set(code, [...(groups.get(code) ?? []), { col, base }]);
      });
      const usable = [...groups.entries()].filter(([, cols]) => cols.some((c) => norm(c.base).startsWith("question")));
      // Title / Description / Body columns for a language with no question column (e.g. "Marathi Title").
      const detailOnlyGroups = [...groups.entries()].filter(([, cols]) => !cols.some((c) => norm(c.base).startsWith("question")) && cols.some((c) => detailOf(c.base)));
      if (!usable.length && !detailOnlyGroups.length) continue;
      split = true;
      for (const [code, all] of detailOnlyGroups) {
        const details: LanguageDetails = {};
        for (const c of all) {
          const key = detailOf(c.base);
          const v = key && sheet.rows.slice(h + 1).map((r) => (r[c.col] ?? "").trim()).find(Boolean);
          if (key && v && !details[key]) details[key] = v;
        }
        addDetailsOnly(code, `${languageEnglishName(code)} columns${sheets.length > 1 ? ` on sheet "${sheet.name}"` : ""}`, details);
      }
      for (const [code, all] of usable) {
        // Title / Description / Body columns: the first filled-in cell is the language's detail, not part of the questions.
        const details: LanguageDetails = {};
        for (const c of all) {
          const key = detailOf(c.base);
          const v = key && sheet.rows.slice(h + 1).map((r) => (r[c.col] ?? "").trim()).find(Boolean);
          if (key && v && !details[key]) details[key] = v;
        }
        const cols = all.filter((c) => !detailOf(c.base));
        const bases = cols.map((c) => norm(c.base));
        const hasCorrect = bases.some((b) => CORRECT_HEADERS.includes(b));
        const extra = hasCorrect ? [] : shared.filter((c) => CORRECT_HEADERS.includes(norm(c.base)));
        const pick = [...cols, ...extra];
        // Rows where this language's own cells are blank are skipped (a shared Correct value alone isn't a question).
        const body = sheet.rows.slice(h + 1).filter((r) => cols.some((c) => r[c.col]));
        const rows = [pick.map((c) => c.base), ...body.map((r) => pick.map((c) => r[c.col] ?? ""))];
        add({ language: code, source: `${languageEnglishName(code)} columns${sheets.length > 1 ? ` on sheet "${sheet.name}"` : ""}`, rows, details });
      }
    }
    if (!split && sheet.rows.length) ignored.push(`Sheet "${sheet.name}"`);
  }
  const fill = (into: LanguageDetails, d: LanguageDetails) => { for (const k of Object.keys(d) as DetailKey[]) if (d[k] && !into[k]) into[k] = d[k]; };
  // Language tables with no questions filled in (e.g. blank template columns) don't count as question tables;
  // whatever details they carry go with the language's details-only entry, ahead of other sources.
  const blank = found.filter((f) => noQuestionCells(f.rows));
  for (const f of blank) found.splice(found.indexOf(f), 1);
  // A details sheet fills in whatever the language's own table didn't carry.
  const detailsSheetSource = detailsFrom.map((x) => x[0].toUpperCase() + x.slice(1)).join(", ");
  for (const [code, d] of detailsSheet) {
    const f = found.find((x) => x.language === code);
    if (f) fill(f.details, d);
    else addDetailsOnly(code, detailsSheetSource, d);
  }
  // Details-only column groups for a language that also has a question table elsewhere are merged into that table.
  for (let i = detailsOnly.length - 1; i >= 0; i--) {
    const f = found.find((x) => x.language === detailsOnly[i].language);
    if (!f) continue;
    fill(f.details, detailsOnly[i].details);
    detailsOnly.splice(i, 1);
  }
  for (const f of blank) {
    const x = detailsOnly.find((y) => y.language === f.language);
    if (x) {
      // The language's own table wins over a details sheet or other columns.
      const merged: LanguageDetails = { ...f.details };
      fill(merged, x.details);
      x.details = merged;
      if (hasDetails(f.details)) x.source = `${f.source}, ${x.source}`;
    } else if (hasDetails(f.details)) addDetailsOnly(f.language, f.source, f.details);
    else ignored.push(`${f.source} (no questions filled in)`);
  }
  return { found, detailsOnly, ignored };
}

/**
 * A details sheet: one row per language with Language, Title, Description, Body columns.
 * Fills `into` and returns true when the sheet has that shape.
 */
function readDetailsSheet(rows: string[][], into: Map<string, LanguageDetails>): boolean {
  for (let h = 0; h < Math.min(5, rows.length); h++) {
    const header = rows[h];
    const langCol = header.findIndex((c) => ["language", "lang", "languagename"].includes(norm(c)));
    const cols = header.map((c, col) => ({ col, key: detailOf(c) })).filter((x): x is { col: number; key: DetailKey } => !!x.key);
    if (langCol < 0 || !cols.length) continue;
    for (const r of rows.slice(h + 1)) {
      const code = languageOfSheetName(r[langCol] ?? "");
      if (!code) continue;
      const d = into.get(code) ?? {};
      for (const { col, key } of cols) { const v = (r[col] ?? "").trim(); if (v && !d[key]) d[key] = v; }
      into.set(code, d);
    }
    return true;
  }
  return false;
}
