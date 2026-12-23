import { Plus, Trash2 } from "lucide-react";
import type { QuizQuestionInput } from "@workspace/api-client-react";
import { cn } from "@/lib/utils";
import { Btn, inputCls } from "@/components/bits";

export const blankQ = (): QuizQuestionInput => ({ question: "", options: ["", ""], correctIndex: 0 });

/** Edit quiz questions. `prefix` keeps test ids unique when several builders are on screen (e.g. one per language). */
export function QuestionBuilder({ qs, setQs, prefix = "" }: { qs: QuizQuestionInput[]; setQs: (q: QuizQuestionInput[]) => void; prefix?: string }) {
  const upd = (i: number, patch: Partial<QuizQuestionInput>) => setQs(qs.map((q, j) => (j === i ? { ...q, ...patch } : q)));
  return (
    <div className="space-y-4">
      {qs.map((q, i) => (
        <div key={i} className="rounded-xl border-2 border-foreground/60 bg-card p-3">
          <div className="mb-2 flex items-center justify-between">
            <span className="font-mono text-xs font-bold uppercase">Question {i + 1}</span>
            {qs.length > 1 && <button type="button" onClick={() => setQs(qs.filter((_, j) => j !== i))} className="text-destructive" aria-label="Remove question" data-testid={`${prefix}button-remove-q-${i}`}><Trash2 className="h-4 w-4" /></button>}
          </div>
          <input className={inputCls} placeholder="Question" value={q.question} onChange={(e) => upd(i, { question: e.target.value })} data-testid={`${prefix}input-q-${i}`} />
          <div className="mt-2 space-y-2">
            {q.options.map((o, oi) => (
              <div key={oi} className="flex items-center gap-2">
                <button type="button" onClick={() => upd(i, { correctIndex: oi })} className={cn("grid h-10 w-10 shrink-0 place-items-center rounded-full border-2 border-foreground font-mono font-bold", q.correctIndex === oi ? "bg-ok text-ok-foreground" : "bg-card")} title="Mark correct" data-testid={`${prefix}button-correct-${i}-${oi}`}>
                  {String.fromCharCode(65 + oi)}
                </button>
                <input className={cn(inputCls, "min-h-10 py-1.5")} placeholder={`Option ${oi + 1}`} value={o} onChange={(e) => upd(i, { options: q.options.map((x, k) => (k === oi ? e.target.value : x)) })} data-testid={`${prefix}input-opt-${i}-${oi}`} />
                {q.options.length > 2 && <button type="button" onClick={() => upd(i, { options: q.options.filter((_, k) => k !== oi), correctIndex: q.correctIndex >= oi && q.correctIndex > 0 ? q.correctIndex - 1 : q.correctIndex })} aria-label="Remove option"><Trash2 className="h-4 w-4" /></button>}
              </div>
            ))}
          </div>
          <button type="button" className="mt-2 text-sm font-bold underline" onClick={() => upd(i, { options: [...q.options, ""] })}>+ Add option</button>
          <div className="mt-1 text-xs text-muted-foreground">Tap a letter to mark the correct answer.</div>
        </div>
      ))}
      <Btn variant="outline" onClick={() => setQs([...qs, blankQ()])} testId={`${prefix}button-add-question`}><Plus className="h-4 w-4" /> Add question</Btn>
    </div>
  );
}

export function validQs(qs: QuizQuestionInput[]) {
  return qs.every((q) => q.question.trim() && q.options.length >= 2 && q.options.every((o) => o.trim()));
}
