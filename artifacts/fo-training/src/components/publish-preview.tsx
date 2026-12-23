import { useState } from "react";
import { CheckCircle2, Eye, ExternalLink, Pencil, Send } from "lucide-react";
import type { LibraryItem, QuizQuestionInput } from "@workspace/api-client-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Btn } from "@/components/bits";
import { ContentLanguageToggle, langProps } from "@/components/content-language";
import { ItemRow } from "@/components/library-browser";
import type { VersionDraft } from "@/components/versions-editor";
import { languageLabel } from "@/lib/language";
import { cn } from "@/lib/utils";

export type PreviewContent = {
  kind: "update" | "quiz";
  title: string;
  description: string;
  body?: string;
  contentType?: string;
  contentUrl?: string;
  passMark: number;
  questions: QuizQuestionInput[];
  drafts: VersionDraft[];
  attached?: LibraryItem[];
};

/** Read-only quiz as FOs will see it, with the correct answer marked for staff. */
function QuizPreview({ questions, passMark, lang, note }: { questions: QuizQuestionInput[]; passMark: number; lang: string; note?: string }) {
  return (
    <section className="space-y-3" data-testid="preview-quiz">
      <h3 className="font-mono text-xs font-bold uppercase tracking-[0.2em]">Quiz · {questions.length} questions · pass {passMark}%</h3>
      {note && <p className="text-sm text-muted-foreground">{note}</p>}
      <ol className="space-y-3" {...langProps(lang)}>
        {questions.map((q, i) => (
          <li key={i} className="rounded-xl border-2 border-foreground/60 bg-card p-3">
            <div className="mb-2 font-bold">{i + 1}. {q.question}</div>
            <ul className="space-y-1.5">
              {q.options.map((o, j) => (
                <li key={j} className={cn("flex min-h-10 items-center gap-2 rounded-lg border-2 px-3", j === q.correctIndex ? "border-ok bg-ok/15 font-bold" : "border-foreground/20")}>
                  <span className="font-mono text-xs">{String.fromCharCode(65 + j)}</span>
                  <span className="flex-1">{o}</span>
                  {j === q.correctIndex && <CheckCircle2 className="h-4 w-4 shrink-0 text-ok" aria-label="Correct answer" />}
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ol>
    </section>
  );
}

/**
 * Shows staff exactly what FOs will get, language by language (text, Library files opened in the
 * same viewers, and the quiz), before anything is published.
 */
export function PublishPreview({ open, onOpenChange, content, onPublish, publishing, publishLabel }: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  content: PreviewContent;
  onPublish: () => void;
  publishing: boolean;
  publishLabel: string;
}) {
  const available: string[] = content.drafts.map((d) => d.language);
  const [lang, setLang] = useState("en");
  const cur = available.includes(lang) ? lang : "en";
  const draft = content.drafts.find((d) => d.language === cur);
  const shown = draft
    ? { title: draft.title || content.title, description: draft.description, body: draft.body }
    : { title: content.title, description: content.description, body: content.body ?? "" };
  const ownQuiz = cur === "en" || (content.kind === "quiz" ? true : !!draft?.withQuiz);
  const questions = ownQuiz && draft ? draft.questions : content.questions;
  const attached = content.attached ?? [];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto border-2 border-foreground bg-background sm:max-w-2xl" data-testid="dialog-preview">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 font-display text-2xl"><Eye className="h-6 w-6" /> Preview</DialogTitle>
        </DialogHeader>
        <p className="-mt-2 text-sm text-muted-foreground">This is what FOs will see. Check each language, then publish.</p>
        <ContentLanguageToggle available={available} value={cur} onChange={setLang} testId="toggle-preview-language" />

        <div key={cur} className="space-y-4 rounded-2xl border-2 border-dashed border-foreground/40 p-4">
          <div {...langProps(cur)}>
            <div className="font-mono text-xs font-bold uppercase text-muted-foreground">{content.kind === "update" ? content.contentType : "Quiz"} · {languageLabel(cur)}</div>
            <div className="mt-1 font-display text-2xl font-extrabold" data-testid="preview-title">{shown.title || <span className="text-muted-foreground">(no title)</span>}</div>
            {shown.description && <p className="text-muted-foreground">{shown.description}</p>}
          </div>
          {content.kind === "update" && (
            <article className="logcard ruled p-4" data-testid="preview-body">
              <div {...langProps(cur)} className="whitespace-pre-wrap text-[17px] leading-8">{shown.body || <span className="text-muted-foreground">(no text)</span>}</div>
              {content.contentUrl && (
                <a href={content.contentUrl} target="_blank" rel="noreferrer" className="mt-3 inline-flex min-h-11 items-center gap-2 rounded-xl border-2 border-foreground bg-accent px-4 font-bold">
                  Open {content.contentType} <ExternalLink className="h-4 w-4" />
                </a>
              )}
            </article>
          )}
          {attached.length > 0 && (
            <section className="space-y-2" data-testid="preview-attachments">
              <h3 className="font-mono text-xs font-bold uppercase tracking-[0.2em]">From the Library · {attached.length}</h3>
              {attached.map((item) => (
                <ItemRow key={`${item.id}-${cur}`} item={item} canManage={false} initialLang={cur} defaultOpen={attached.length === 1} />
              ))}
            </section>
          )}
          <QuizPreview
            questions={questions}
            passMark={content.passMark}
            lang={ownQuiz ? cur : "en"}
            note={!ownQuiz ? `No ${languageLabel(cur)} quiz added, so FOs reading ${languageLabel(cur)} take the English quiz.` : undefined}
          />
        </div>

        <div className="grid gap-2 sm:grid-cols-2">
          <Btn variant="outline" size="lg" onClick={() => onOpenChange(false)} testId="button-preview-edit"><Pencil className="h-5 w-5" /> Back to edit</Btn>
          <Btn variant="accent" size="lg" onClick={onPublish} disabled={publishing} testId="button-preview-publish"><Send className="h-5 w-5" /> {publishing ? "Publishing..." : publishLabel}</Btn>
        </div>
      </DialogContent>
    </Dialog>
  );
}
