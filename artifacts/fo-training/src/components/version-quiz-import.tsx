import { useRef, useState } from "react";
import { AlertTriangle, Download, FileSpreadsheet, Layers } from "lucide-react";
import type { QuizQuestionInput, VersionLanguage } from "@workspace/api-client-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { downloadCsv, readSheetFile, readSheetFiles } from "@/lib/sheet-file";
import { LETTERS, languageEnglishName, matchVersionRows, mergeVersionRows, parseQuizRows, splitLanguageSheets, type LanguageDetails, type Parsed } from "@/lib/quiz-sheet";
import { VERSION_LANGUAGES, languageLabel } from "@/lib/language";
import { Btn } from "@/components/bits";
import { cn } from "@/lib/utils";
import { QuizPreviewList } from "@/components/quiz-import";

/** A CSV with the English questions filled in, for translators to overwrite in place (row order and correct letters stay). */
function downloadVersionTemplate(language: VersionLanguage, english: QuizQuestionInput[]) {
  const width = Math.max(2, ...english.map((q) => q.options.length));
  downloadCsv(`quiz-${languageLabel(language).toLowerCase()}-template.csv`, [
    ["Question", ...Array.from({ length: width }, (_, i) => `Option ${LETTERS[i]}`), "Correct"],
    ...english.map((q) => [q.question, ...Array.from({ length: width }, (_, i) => q.options[i] ?? ""), LETTERS[q.correctIndex]]),
  ]);
}

/**
 * Import one language's quiz questions from a CSV/Excel file. Rows are matched to the English questions by order;
 * each must have the same number of options and the same correct answer. Rows with problems keep their current text.
 */
export function VersionQuizImport({ language, english, current, onImport }: { language: VersionLanguage; english: QuizQuestionInput[]; current: QuizQuestionInput[]; onImport: (qs: QuizQuestionInput[]) => void }) {
  const { toast } = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<{ file: string; rows: Parsed[]; countProblem?: string } | null>(null);
  const name = languageLabel(language);
  const hasEnglish = english.some((q) => q.question.trim());

  const read = async (file: File) => {
    try {
      const parsed = parseQuizRows(await readSheetFile(file));
      if ("error" in parsed) { toast({ title: "Couldn't find the columns", description: parsed.error, variant: "destructive" }); return; }
      if (!parsed.rows.length) { toast({ title: "No questions found in that file", variant: "destructive" }); return; }
      setPreview({ file: file.name, ...matchVersionRows(parsed.rows, english) });
    } catch (er) {
      toast({ title: "Couldn't read that file", description: (er as Error).message, variant: "destructive" });
    } finally {
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const good = preview?.rows.filter((r) => !r.problem).length ?? 0;
  const bad = (preview?.rows.length ?? 0) - good;
  const canApply = !!preview && !preview.countProblem && good > 0;

  const apply = () => {
    if (!preview) return;
    onImport(mergeVersionRows(preview.rows, english, current));
    toast({
      title: `${good} ${name} question${good === 1 ? "" : "s"} filled in`,
      description: bad ? `${bad} question${bad === 1 ? "" : "s"} with problems kept the text you already had. You can still edit everything below.` : "You can still edit them below.",
    });
    setPreview(null);
  };

  return (
    <>
      <div className="flex flex-wrap gap-2">
        <Btn variant="outline" onClick={() => fileRef.current?.click()} disabled={!hasEnglish} testId={`${language}-button-quiz-import`}><FileSpreadsheet className="h-4 w-4" /> Import {name} questions from CSV / Excel</Btn>
        <Btn variant="ghost" onClick={() => downloadVersionTemplate(language, english)} disabled={!hasEnglish} testId={`${language}-button-quiz-template`}><Download className="h-4 w-4" /> Template with English questions</Btn>
        <input ref={fileRef} type="file" accept=".csv,.xlsx,.xls,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="hidden" onChange={(e) => e.target.files?.[0] && read(e.target.files[0])} data-testid={`${language}-input-quiz-file`} />
      </div>
      {!hasEnglish && <p className="text-sm text-muted-foreground">Add the English questions first; imported rows are matched to them in order.</p>}

      <Dialog open={!!preview} onOpenChange={(b) => !b && setPreview(null)}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto border-2 border-foreground bg-background sm:max-w-2xl">
          <DialogHeader><DialogTitle className="font-display text-2xl">Check the {name} questions</DialogTitle></DialogHeader>
          <p className="text-sm text-muted-foreground" data-testid="text-version-import-summary">
            {preview?.file}: <b>{good}</b> match the English quiz{bad ? <>, <b className="text-destructive">{bad}</b> with problems (these keep their current text — fix them in the file and import again, or edit them by hand)</> : null}.
            {" "}Row 1 is matched to English question 1, row 2 to question 2, and so on.
          </p>
          {preview?.countProblem && (
            <div className="flex items-start gap-1.5 rounded-xl border-2 border-destructive bg-destructive/5 p-3 text-sm font-bold text-destructive" data-testid="text-version-import-count-problem">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> {preview.countProblem}
            </div>
          )}
          <QuizPreviewList rows={preview?.rows ?? []} label={(r, i) => `Q${i + 1} · Row ${r.line}`} />
          <Btn variant="accent" className="w-full" onClick={apply} disabled={!canApply} testId="button-version-import-use">
            {preview?.countProblem ? "Fix the question count to continue" : `Use ${good} ${name} question${good === 1 ? "" : "s"}`}
          </Btn>
        </DialogContent>
      </Dialog>
    </>
  );
}

/**
 * A CSV with English columns filled in and empty Hindi / Kannada / Telugu / Marathi columns beside them, sharing one Correct column.
 * Each language also gets Title / Description (and Body for updates) columns; only the first row of those is read.
 */
function downloadAllLanguagesTemplate(english: QuizQuestionInput[], withBody: boolean) {
  const width = Math.max(2, ...english.map((q) => q.options.length));
  const langs = ["en", ...VERSION_LANGUAGES.map((l) => l.code)];
  const detailNames = withBody ? ["Title", "Description", "Body"] : ["Title", "Description"];
  const group = (lang: string) => [
    `${languageEnglishName(lang)} Question`,
    ...Array.from({ length: width }, (_, i) => `${languageEnglishName(lang)} Option ${LETTERS[i]}`),
    ...(lang === "en" ? [] : detailNames.map((d) => `${languageEnglishName(lang)} ${d}`)),
  ];
  const blanks = width + 1 + detailNames.length;
  downloadCsv("quiz-all-languages-template.csv", [
    [...langs.flatMap(group), "Correct"],
    ...english.map((q) => [q.question, ...Array.from({ length: width }, (_, i) => q.options[i] ?? ""), ...langs.slice(1).flatMap(() => Array(blanks).fill("")), LETTERS[q.correctIndex]]),
  ]);
}

/** `questions` is left out for a language that only brought details (no questions in the file). */
export type AllLanguagesResult = { language: VersionLanguage; questions?: QuizQuestionInput[]; details: LanguageDetails };

type DetailsOnlyPreview = { language: VersionLanguage; source: string; details: LanguageDetails };

type LangPreview = { language: VersionLanguage; source: string; error?: string; rows: Parsed[]; countProblem?: string; details: LanguageDetails };

const langPreviewUsable = (p: LangPreview) => !p.error && !p.countProblem && p.rows.some((r) => !r.problem);

/**
 * Import several languages from one workbook: a sheet per language (named Hindi, Kannada…) or language-prefixed columns
 * (Hindi Question, Hindi Option A…). Each language is checked against English the same way as the single-language import.
 */
export function AllLanguagesQuizImport({ english, currentFor, existing, withBody, onImport, hasQuiz }: {
  english: QuizQuestionInput[];
  /** Updates have a body as well as a title and description. */
  withBody: boolean;
  currentFor: (language: VersionLanguage) => QuizQuestionInput[] | undefined;
  /** Languages that already have a version (the rest will be added). */
  existing: VersionLanguage[];
  /** Whether a language that already has a version has its own quiz (updates can use the English quiz instead). */
  hasQuiz: (language: VersionLanguage) => boolean;
  onImport: (results: AllLanguagesResult[]) => void;
}) {
  const { toast } = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<{ file: string; langs: LangPreview[]; detailsOnly: DetailsOnlyPreview[]; ignored: string[] } | null>(null);
  const hasEnglish = english.some((q) => q.question.trim());

  const read = async (file: File) => {
    try {
      const { found, detailsOnly: onlyDetails, ignored } = splitLanguageSheets(await readSheetFiles(file));
      const known = new Set<string>(VERSION_LANGUAGES.map((l) => l.code));
      const pick = (d: LanguageDetails): LanguageDetails => (withBody ? d : { title: d.title, description: d.description });
      const langs: LangPreview[] = [];
      const detailsOnly: DetailsOnlyPreview[] = [];
      for (const d of onlyDetails) {
        if (!known.has(d.language)) continue;
        const details = pick(d.details);
        // A quiz has no body, so a language that only brought a body has nothing to use.
        if (!details.title && !details.description && !details.body) { ignored.push(`${d.source} (only a body for ${languageEnglishName(d.language)}; quizzes have no body)`); continue; }
        detailsOnly.push({ language: d.language as VersionLanguage, source: d.source, details });
      }
      for (const f of found) {
        if (!known.has(f.language)) continue;
        const parsed = parseQuizRows(f.rows);
        const language = f.language as VersionLanguage;
        const details = pick(f.details);
        if ("error" in parsed) langs.push({ language, source: f.source, error: parsed.error, rows: [], details });
        else if (!parsed.rows.length) ignored.push(`${f.source} (no questions filled in)`);
        else langs.push({ language, source: f.source, ...matchVersionRows(parsed.rows, english), details });
      }
      if (!langs.length && !detailsOnly.length) {
        toast({
          title: "No language tables found in that file",
          description: "Name each sheet after its language (Hindi, Kannada, Telugu, Marathi), or start the column headings with the language (Hindi Question, Hindi Option A…). Download the all-languages template to see the layout.",
          variant: "destructive",
        });
        return;
      }
      const byOrder = (a: { language: string }, b: { language: string }) => VERSION_LANGUAGES.findIndex((l) => l.code === a.language) - VERSION_LANGUAGES.findIndex((l) => l.code === b.language);
      langs.sort(byOrder);
      detailsOnly.sort(byOrder);
      setPreview({ file: file.name, langs, detailsOnly, ignored });
    } catch (er) {
      toast({ title: "Couldn't read that file", description: (er as Error).message, variant: "destructive" });
    } finally {
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const usable = preview?.langs.filter(langPreviewUsable) ?? [];
  const detailsOnly = preview?.detailsOnly ?? [];
  const names = (ps: { language: VersionLanguage }[]) => ps.map((p) => languageEnglishName(p.language)).join(", ");
  const useLabel = [usable.length ? names(usable) : "", detailsOnly.length ? `${names(detailsOnly)} details` : ""].filter(Boolean).join(" and ");

  const apply = () => {
    if (!preview) return;
    onImport([
      ...usable.map((p) => ({ language: p.language, questions: mergeVersionRows(p.rows, english, currentFor(p.language) ?? english), details: p.details })),
      ...detailsOnly.map((p) => ({ language: p.language, details: p.details })),
    ]);
    const added = [...usable, ...detailsOnly].filter((p) => !existing.includes(p.language));
    const untitled = added.filter((p) => !p.details.title);
    const skipped = preview.langs.length - usable.length;
    const copied = withBody ? [] : detailsOnly.filter((p) => !existing.includes(p.language));
    toast({
      title: [usable.length ? `Questions filled in for ${names(usable)}` : "", detailsOnly.length ? `Details filled in for ${names(detailsOnly)}` : ""].filter(Boolean).join("; "),
      description: [
        added.length ? `Added ${names(added)}.` : "",
        copied.length ? `${names(copied)} ${copied.length === 1 ? "has" : "have"} the English questions copied in; translate them before saving.` : "",
        untitled.length ? `Give ${untitled.map((p) => languageEnglishName(p.language)).join(", ")} a title before saving.` : "",
        skipped ? `${skipped} language${skipped === 1 ? "" : "s"} with problems ${skipped === 1 ? "was" : "were"} left as ${skipped === 1 ? "it was" : "they were"}.` : "",
        usable.length ? "Questions with problems kept their current text." : "",
        "You can still edit everything.",
      ].filter(Boolean).join(" "),
    });
    setPreview(null);
  };

  return (
    <>
      <div className="flex flex-wrap gap-2">
        <Btn variant="outline" onClick={() => fileRef.current?.click()} disabled={!hasEnglish} testId="button-quiz-import-all-languages"><Layers className="h-4 w-4" /> Import all languages from one file</Btn>
        <Btn variant="ghost" onClick={() => downloadAllLanguagesTemplate(english, withBody)} disabled={!hasEnglish} testId="button-quiz-template-all-languages"><Download className="h-4 w-4" /> All-languages template</Btn>
        <input ref={fileRef} type="file" accept=".csv,.xlsx,.xls,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="hidden" onChange={(e) => e.target.files?.[0] && read(e.target.files[0])} data-testid="input-quiz-file-all-languages" />
      </div>

      <Dialog open={!!preview} onOpenChange={(b) => !b && setPreview(null)}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto border-2 border-foreground bg-background sm:max-w-2xl">
          <DialogHeader><DialogTitle className="font-display text-2xl">Check each language</DialogTitle></DialogHeader>
          <p className="text-sm text-muted-foreground" data-testid="text-all-languages-summary">
            {preview?.file}: {preview?.langs.length ? <>found questions for {names(preview?.langs ?? [])}. </> : null}
            {detailsOnly.length ? <>Only a title / description{withBody ? " / body" : ""} for {names(detailsOnly)} (no questions in the file). </> : null}
            {preview?.langs.length ? <>Row 1 of each is matched to English question 1, row 2 to question 2, and so on. </> : null}A title or description found in the file replaces what is typed; missing ones keep what is there.
            {preview?.ignored.length ? <> Not used: {preview.ignored.join("; ")}.</> : null}
          </p>
          <div className="space-y-5">
            {preview?.langs.map((p) => {
              const good = p.rows.filter((r) => !r.problem).length;
              const bad = p.rows.length - good;
              const isNew = !existing.includes(p.language);
              return (
                <section key={p.language} className="space-y-2" data-testid={`section-all-languages-${p.language}`}>
                  <h3 className="font-display text-lg font-bold">
                    <span className="notranslate" translate="no">{languageLabel(p.language)}</span> · {languageEnglishName(p.language)}
                    {isNew && <span className="ml-2 rounded-full border-2 border-foreground px-2 text-xs">new</span>}
                  </h3>
                  <p className="text-sm text-muted-foreground" data-testid={`text-all-languages-status-${p.language}`}>
                    {p.source}: {p.error ? <b className="text-destructive">can't be used</b> : <><b>{good}</b> match English{bad ? <>, <b className="text-destructive">{bad}</b> with problems (these keep their current text)</> : null}</>}.
                  </p>
                  {(p.error || p.countProblem) && (
                    <div className="flex items-start gap-1.5 rounded-xl border-2 border-destructive bg-destructive/5 p-3 text-sm font-bold text-destructive" data-testid={`text-all-languages-problem-${p.language}`}>
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> {p.error ?? p.countProblem} This language will be skipped.
                    </div>
                  )}
                  <DetailsPreview language={p.language} details={p.details} withBody={withBody} />
                  {!p.error && <QuizPreviewList rows={p.rows} label={(r, i) => `Q${i + 1} · Row ${r.line}`} />}
                </section>
              );
            })}
            {detailsOnly.map((p) => {
              const isNew = !existing.includes(p.language);
              const name = languageEnglishName(p.language);
              const quizNote = withBody
                ? (isNew || !hasQuiz(p.language) ? `FOs reading ${name} will take the English quiz ("Quiz in this language too" stays off).` : `The ${name} quiz you already have is kept as it is.`)
                : (isNew ? `The English questions are copied in for you to translate before saving.` : `The ${name} questions you already have are kept as they are.`);
              return (
                <section key={`details-${p.language}`} className="space-y-2" data-testid={`section-all-languages-details-only-${p.language}`}>
                  <h3 className="font-display text-lg font-bold">
                    <span className="notranslate" translate="no">{languageLabel(p.language)}</span> · {name}
                    <span className="ml-2 rounded-full border-2 border-foreground px-2 text-xs">details only</span>
                    {isNew && <span className="ml-2 rounded-full border-2 border-foreground px-2 text-xs">new</span>}
                  </h3>
                  <p className="text-sm text-muted-foreground" data-testid={`text-all-languages-status-${p.language}`}>
                    {p.source}: no {name} questions in the file. {quizNote}
                  </p>
                  <DetailsPreview language={p.language} details={p.details} withBody={withBody} />
                </section>
              );
            })}
          </div>
          <Btn variant="accent" className="w-full" onClick={apply} disabled={!usable.length && !detailsOnly.length} testId="button-all-languages-import-use">
            {useLabel ? `Use ${useLabel}` : "Fix the problems to continue"}
          </Btn>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** The title / description / body a language brought with it; missing ones are left for typing in by hand. */
function DetailsPreview({ language, details, withBody }: { language: VersionLanguage; details: LanguageDetails; withBody: boolean }) {
  const fields: { key: keyof LanguageDetails; label: string }[] = [
    { key: "title", label: "Title" },
    { key: "description", label: withBody ? "Short description" : "Description" },
    ...(withBody ? [{ key: "body" as const, label: "Body" }] : []),
  ];
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 rounded-xl border-2 border-foreground/30 p-3 text-sm" data-testid={`details-all-languages-${language}`}>
      {fields.map(({ key, label }) => (
        <div key={key} className="contents">
          <dt className="font-bold">{label}</dt>
          <dd className="min-w-0" data-testid={`text-all-languages-${key}-${language}`}>
            {details[key]
              ? <span lang={language} translate="no" className={cn("notranslate break-words", key === "body" && "line-clamp-3 whitespace-pre-line")}>{details[key]}</span>
              : <span className="text-muted-foreground">Not in the file — {key === "title" ? "type it in before saving" : "fill in by hand if needed"}</span>}
          </dd>
        </div>
      ))}
    </dl>
  );
}
