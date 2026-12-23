import type { QuizVersions, StoredQuestion, UpdateVersions } from "@workspace/db";
import { HttpError } from "./http";

/** Content can have versions in these languages besides the main English one. */
export const VERSION_LANGS = ["hi", "kn", "te", "mr"] as const;
const NAMES: Record<string, string> = { hi: "Hindi", kn: "Kannada", te: "Telugu", mr: "Marathi" };
export const langName = (code: string) => NAMES[code] ?? code;

export function checkQuestions(qs: StoredQuestion[], where = "") {
  for (const q of qs) {
    if (q.correctIndex < 0 || q.correctIndex >= q.options.length) throw new HttpError(400, `Pick a correct option for "${q.question}"${where}`);
  }
}

function checkLanguages(langs: string[]) {
  const seen = new Set<string>();
  for (const l of langs) {
    if (seen.has(l)) throw new HttpError(400, `${langName(l)} is added twice`);
    seen.add(l);
  }
}

const LETTERS = "ABCDEF";
type QuizShape = { options: string[]; correctIndex: number };

/**
 * First way a language version's quiz differs from English (question count, option count or
 * correct answer), naming the question; null when they line up. Same rules as versionDrift in the app.
 */
export function versionDrift(questions: QuizShape[], english: QuizShape[]): string | null {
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

/** Refuses a language version whose quiz would be graded differently from English. */
function checkMatchesEnglish(language: string, questions: StoredQuestion[], english: StoredQuestion[]) {
  const drift = versionDrift(questions, english);
  if (drift) throw new HttpError(400, `The ${langName(language)} version doesn't match English: ${drift}`);
}

type QuizVersionIn = { language: string; title: string; description?: string; questions: StoredQuestion[] };
export function toQuizVersions(input: QuizVersionIn[] = [], english: StoredQuestion[]): QuizVersions {
  checkLanguages(input.map((v) => v.language));
  const out: QuizVersions = {};
  for (const v of input) {
    checkQuestions(v.questions, ` (${langName(v.language)})`);
    checkMatchesEnglish(v.language, v.questions, english);
    out[v.language] = { title: v.title.trim(), description: v.description?.trim() || null, questions: v.questions };
  }
  return out;
}

type UpdateVersionIn = { language: string; title: string; description: string; body: string; questions?: StoredQuestion[] };
/** Splits update versions into the update's text versions and its quiz's question versions. */
export function toUpdateVersions(input: UpdateVersionIn[] = [], english: StoredQuestion[]): { update: UpdateVersions; quiz: QuizVersions } {
  checkLanguages(input.map((v) => v.language));
  const update: UpdateVersions = {};
  const quiz: QuizVersions = {};
  for (const v of input) {
    update[v.language] = { title: v.title.trim(), description: v.description, body: v.body };
    if (v.questions?.length) {
      checkQuestions(v.questions, ` (${langName(v.language)})`);
      checkMatchesEnglish(v.language, v.questions, english);
      quiz[v.language] = { title: `${v.title.trim()} - Quiz`, description: null, questions: v.questions };
    }
  }
  return { update, quiz };
}

/** Versions as sent to the app, in a fixed language order. */
export function listVersions<T>(versions: Record<string, T> | null | undefined) {
  return VERSION_LANGS.filter((l) => versions?.[l]).map((l) => ({ language: l, ...versions![l] }));
}

export const hideAnswers = (qs: StoredQuestion[]) => qs.map(({ question, options }) => ({ question, options }));
