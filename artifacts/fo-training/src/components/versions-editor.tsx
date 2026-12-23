import { useEffect, useState } from "react";
import { Languages, Trash2 } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import {
  useGetUpdateVersions, getGetUpdateVersionsQueryKey, useSetUpdateVersions,
  useGetQuizVersions, getGetQuizVersionsQueryKey, useSetQuizVersions,
  type QuizQuestionInput, type VersionLanguage, type UpdateVersionInput, type QuizVersionInput,
} from "@workspace/api-client-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { errMsg } from "@/lib/fmt";
import { cn } from "@/lib/utils";
import { VERSION_LANGUAGES, languageLabel } from "@/lib/language";
import { Btn, ErrorState, Field, SkeletonBlock, inputCls } from "@/components/bits";
import { QuestionBuilder, validQs } from "@/components/question-builder";
import { AllLanguagesQuizImport, VersionQuizImport, type AllLanguagesResult } from "@/components/version-quiz-import";
import { versionDrift } from "@/lib/quiz-sheet";

type Mode = "update" | "quiz";
export type VersionDraft = {
  language: VersionLanguage;
  title: string;
  description: string;
  body: string;
  /** Updates only: false = FOs reading this language take the English quiz. */
  withQuiz: boolean;
  questions: QuizQuestionInput[];
};

const copyQs = (qs: QuizQuestionInput[]) => qs.map((q) => ({ ...q, options: [...q.options] }));

/** First problem that should stop the language versions being saved, or null. Quiz answers must line up with English so every FO is graded the same way. */
export function validDrafts(drafts: VersionDraft[], mode: Mode, englishQuestions: QuizQuestionInput[]): string | null {
  for (const d of drafts) {
    const name = languageLabel(d.language);
    if (!d.title.trim()) return `Add a title for the ${name} version`;
    if (mode === "quiz" || d.withQuiz) {
      if (!validQs(d.questions)) return `Fill in every question and option in the ${name} version`;
      const drift = versionDrift(d.questions, englishQuestions);
      if (drift) return `The ${name} version doesn't match English: ${drift}`;
    }
  }
  return null;
}

export function draftsToInput(drafts: VersionDraft[], mode: "update"): UpdateVersionInput[];
export function draftsToInput(drafts: VersionDraft[], mode: "quiz"): QuizVersionInput[];
export function draftsToInput(drafts: VersionDraft[], mode: Mode): UpdateVersionInput[] | QuizVersionInput[] {
  return drafts.map((d) =>
    mode === "update"
      ? { language: d.language, title: d.title.trim(), description: d.description, body: d.body, questions: d.withQuiz ? d.questions : [] }
      : { language: d.language, title: d.title.trim(), description: d.description.trim() || undefined, questions: d.questions },
  ) as UpdateVersionInput[] | QuizVersionInput[];
}

/** Add and edit the Hindi / Kannada / Telugu / Marathi versions of an update or quiz. English is edited in the main form. */
export function VersionsEditor({ mode, drafts, setDrafts, englishQuestions }: { mode: Mode; drafts: VersionDraft[]; setDrafts: (d: VersionDraft[]) => void; englishQuestions: QuizQuestionInput[] }) {
  const [active, setActive] = useState<VersionLanguage | null>(drafts[0]?.language ?? null);
  const free = VERSION_LANGUAGES.filter((l) => !drafts.some((d) => d.language === l.code));
  const cur = drafts.find((d) => d.language === active) ?? drafts[0];
  const patch = (p: Partial<VersionDraft>) => setDrafts(drafts.map((d) => (d.language === cur.language ? { ...d, ...p } : d)));

  const addLang = (code: VersionLanguage) => {
    // Start from a copy of the English quiz so only the words need translating; correct answers stay marked.
    setDrafts([...drafts, { language: code, title: "", description: "", body: "", withQuiz: true, questions: copyQs(englishQuestions) }]);
    setActive(code);
  };
  /** Fill in (or add) several languages' questions, and any title / description / body the workbook carried, at once. */
  const importAll = (results: AllLanguagesResult[]) => {
    // Details missing from the file keep whatever was already typed.
    // A language with only details keeps its quiz as it was; a new one copies the English quiz (quizzes) or
    // takes the English quiz (updates, "Quiz in this language too" off).
    const withDetails = (d: VersionDraft, r: AllLanguagesResult): VersionDraft => ({
      ...d,
      withQuiz: r.questions ? true : d.withQuiz,
      questions: r.questions ?? d.questions,
      title: r.details.title ?? d.title,
      description: r.details.description ?? d.description,
      body: mode === "update" ? (r.details.body ?? d.body) : d.body,
    });
    const next = drafts.map((d) => {
      const r = results.find((x) => x.language === d.language);
      return r ? withDetails(d, r) : d;
    });
    for (const r of results) {
      if (next.some((d) => d.language === r.language)) continue;
      const fresh: VersionDraft = r.questions || mode === "quiz"
        ? { language: r.language, title: "", description: "", body: "", withQuiz: true, questions: copyQs(englishQuestions) }
        : { language: r.language, title: "", description: "", body: "", withQuiz: false, questions: [] };
      next.push(withDetails(fresh, r));
    }
    const order = VERSION_LANGUAGES.map((l) => l.code as string);
    next.sort((a, b) => order.indexOf(a.language) - order.indexOf(b.language));
    setDrafts(next);
    if (!cur && results[0]) setActive(results[0].language);
  };
  const removeCur = () => {
    const rest = drafts.filter((d) => d.language !== cur.language);
    setDrafts(rest);
    setActive(rest[0]?.language ?? null);
  };

  return (
    <div className="space-y-3" data-testid={`versions-editor-${mode}`}>
      <div className="notranslate flex flex-wrap items-center gap-2" translate="no">
        <span className="inline-flex items-center gap-1.5 text-sm font-bold"><Languages className="h-4 w-4" /> English +</span>
        {drafts.map((d) => (
          <button key={d.language} type="button" onClick={() => setActive(d.language)} className={cn("min-h-9 rounded-full border-2 border-foreground px-3 text-sm font-bold", cur?.language === d.language ? "bg-foreground text-background" : "bg-card")} data-testid={`tab-version-${d.language}`}>
            {languageLabel(d.language)}
          </button>
        ))}
        {free.length > 0 && (
          <select
            className="min-h-9 rounded-full border-2 border-dashed border-foreground bg-card px-3 text-sm font-bold"
            value=""
            onChange={(e) => e.target.value && addLang(e.target.value as VersionLanguage)}
            aria-label="Add a language"
            data-testid={`select-add-version-${mode}`}
          >
            <option value="">+ Add language</option>
            {free.map((l) => <option key={l.code} value={l.code}>{l.label}</option>)}
          </select>
        )}
      </div>
      {englishQuestions.some((q) => q.question.trim()) && (
        <AllLanguagesQuizImport
          english={englishQuestions}
          existing={drafts.map((d) => d.language)}
          withBody={mode === "update"}
          hasQuiz={(l) => mode === "quiz" || !!drafts.find((d) => d.language === l)?.withQuiz}
          currentFor={(l) => drafts.find((d) => d.language === l && (mode === "quiz" || d.withQuiz))?.questions}
          onImport={importAll}
        />
      )}
      {!cur && <p className="text-sm text-muted-foreground">English only. Add a language so FOs can switch to their own.</p>}
      {cur && (
        <div className="space-y-3 rounded-xl border-2 border-foreground/40 p-3" lang={cur.language} translate="no">
          <div className="flex items-center justify-between">
            <span className="notranslate font-display text-lg font-bold">{languageLabel(cur.language)} version</span>
            <button type="button" onClick={removeCur} className="inline-flex min-h-9 items-center gap-1 rounded-lg px-2 text-sm font-bold text-destructive hover:bg-destructive/10" data-testid={`button-remove-version-${cur.language}`}>
              <Trash2 className="h-4 w-4" /> Remove
            </button>
          </div>
          <Field label="Title"><input className={inputCls} value={cur.title} onChange={(e) => patch({ title: e.target.value })} data-testid={`input-version-title-${cur.language}`} /></Field>
          <Field label={mode === "update" ? "Short description" : "Description"}><input className={inputCls} value={cur.description} onChange={(e) => patch({ description: e.target.value })} data-testid={`input-version-description-${cur.language}`} /></Field>
          {mode === "update" && (
            <Field label="Body"><textarea className={cn(inputCls, "min-h-28")} value={cur.body} onChange={(e) => patch({ body: e.target.value })} data-testid={`input-version-body-${cur.language}`} /></Field>
          )}
          {mode === "update" && (
            <label className="flex items-center gap-3 font-bold">
              <input type="checkbox" className="h-6 w-6" checked={cur.withQuiz} onChange={(e) => patch({ withQuiz: e.target.checked, questions: e.target.checked && !cur.questions.length ? copyQs(englishQuestions) : cur.questions })} data-testid={`checkbox-version-quiz-${cur.language}`} />
              Quiz in this language too
            </label>
          )}
          {(mode === "quiz" || cur.withQuiz) && (
            <>
              <p className="text-sm text-muted-foreground">Copied from English. Translate the words; the correct answers are already marked. Or import a file with the {languageLabel(cur.language)} questions in the same order as English.</p>
              <VersionQuizImport language={cur.language} english={englishQuestions} current={cur.questions} onImport={(qs) => patch({ questions: qs })} />
              <QuestionBuilder qs={cur.questions} setQs={(qs) => patch({ questions: qs })} prefix={`${cur.language}-`} />
            </>
          )}
          {mode === "update" && !cur.withQuiz && <p className="text-sm text-muted-foreground">FOs reading this language will take the English quiz.</p>}
        </div>
      )}
    </div>
  );
}

/** Staff: edit the language versions of an update or quiz that is already published. */
export function VersionsDialog({ kind, id, title, open, onOpenChange }: { kind: Mode; id: number; title: string; open: boolean; onOpenChange: (o: boolean) => void }) {
  const upd = useGetUpdateVersions(id, { query: { enabled: open && kind === "update", queryKey: getGetUpdateVersionsQueryKey(id) } });
  const quiz = useGetQuizVersions(id, { query: { enabled: open && kind === "quiz", queryKey: getGetQuizVersionsQueryKey(id) } });
  const q = kind === "update" ? upd : quiz;
  const saveUpdate = useSetUpdateVersions();
  const saveQuiz = useSetQuizVersions();
  const qc = useQueryClient();
  const { toast } = useToast();
  const [drafts, setDrafts] = useState<VersionDraft[] | null>(null);

  useEffect(() => {
    if (!open) { setDrafts(null); return; }
    if (q.data && drafts === null) {
      setDrafts(
        q.data.versions.map((v) => ({
          language: v.language,
          title: v.title,
          description: v.description ?? "",
          body: "body" in v ? v.body : "",
          withQuiz: !!v.questions?.length,
          questions: v.questions ?? [],
        })),
      );
    }
  }, [open, q.data, drafts]);

  const pending = saveUpdate.isPending || saveQuiz.isPending;
  const save = () => {
    if (!drafts) return;
    const problem = validDrafts(drafts, kind, q.data?.questions ?? []);
    if (problem) { toast({ title: problem, variant: "destructive" }); return; }
    const done = {
      onSuccess: () => {
        void qc.invalidateQueries();
        toast({ title: "Language versions saved" });
        onOpenChange(false);
      },
      onError: (er: unknown) => toast({ title: "Could not save", description: errMsg(er), variant: "destructive" }),
    };
    if (kind === "update") saveUpdate.mutate({ updateId: id, data: { versions: draftsToInput(drafts, "update") } }, done);
    else saveQuiz.mutate({ quizId: id, data: { versions: draftsToInput(drafts, "quiz") } }, done);
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !pending && onOpenChange(o)}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto border-2 border-foreground bg-background sm:max-w-2xl">
        <DialogHeader><DialogTitle className="font-display text-2xl">Languages · {title}</DialogTitle></DialogHeader>
        {q.isLoading && <SkeletonBlock className="h-48" />}
        {q.isError && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
        {drafts && q.data && (
          <>
            <VersionsEditor mode={kind} drafts={drafts} setDrafts={setDrafts} englishQuestions={q.data.questions} />
            <Btn variant="accent" size="lg" className="w-full" disabled={pending} onClick={save} testId="button-save-versions">
              {pending ? "Saving..." : "Save languages"}
            </Btn>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
