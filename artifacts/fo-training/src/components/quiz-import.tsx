import { useRef, useState } from "react";
import { AlertTriangle, Check, Download, FileSpreadsheet } from "lucide-react";
import type { QuizQuestionInput } from "@workspace/api-client-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import { downloadCsv, readSheetFile } from "@/lib/sheet-file";
import { LETTERS, parseQuizRows, type Parsed } from "@/lib/quiz-sheet";
import { Btn } from "@/components/bits";

export function downloadQuizTemplate() {
  downloadCsv("quiz-questions-template.csv", [
    ["Question", "Option A", "Option B", "Option C", "Option D", "Correct"],
    ["What must you check before starting a shift?", "Shift time and location", "Nothing", "Only the pay", "", "A"],
    ["Who do you call if a worker doesn't arrive?", "The client", "Your IC", "No one", "The worker's family", "B"],
  ]);
}

/** "Import from file" for quiz questions: read a CSV/Excel file, preview with checks, then fill the question editor. */
export function QuizImport({ current, onImport, prefix = "" }: { current: QuizQuestionInput[]; onImport: (qs: QuizQuestionInput[]) => void; prefix?: string }) {
  const { toast } = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<{ file: string; rows: Parsed[] } | null>(null);

  const read = async (file: File) => {
    try {
      const parsed = parseQuizRows(await readSheetFile(file));
      if ("error" in parsed) { toast({ title: "Couldn't find the columns", description: parsed.error, variant: "destructive" }); return; }
      if (!parsed.rows.length) { toast({ title: "No questions found in that file", variant: "destructive" }); return; }
      setPreview({ file: file.name, rows: parsed.rows });
    } catch (er) {
      toast({ title: "Couldn't read that file", description: (er as Error).message, variant: "destructive" });
    } finally {
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const good = preview?.rows.filter((r) => !r.problem) ?? [];
  const bad = (preview?.rows.length ?? 0) - good.length;
  // The editor starts with one blank question; treat that as empty rather than something to keep.
  const hasCurrent = current.some((q) => q.question.trim() || q.options.some((o) => o.trim()));
  const use = (mode: "replace" | "add") => {
    const qs = good.map(({ question, options, correctIndex }) => ({ question, options, correctIndex }));
    onImport(mode === "add" && hasCurrent ? [...current, ...qs] : qs);
    toast({ title: `${qs.length} question${qs.length === 1 ? "" : "s"} added`, description: bad ? `${bad} row${bad === 1 ? " was" : "s were"} skipped. You can still edit everything below.` : "You can still edit them below." });
    setPreview(null);
  };

  return (
    <>
      <div className="flex flex-wrap gap-2">
        <Btn variant="outline" onClick={() => fileRef.current?.click()} testId={`${prefix}button-quiz-import`}><FileSpreadsheet className="h-4 w-4" /> Import questions from CSV / Excel</Btn>
        <Btn variant="ghost" onClick={downloadQuizTemplate} testId={`${prefix}button-quiz-template`}><Download className="h-4 w-4" /> Template</Btn>
        <input ref={fileRef} type="file" accept=".csv,.xlsx,.xls,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="hidden" onChange={(e) => e.target.files?.[0] && read(e.target.files[0])} data-testid={`${prefix}input-quiz-file`} />
      </div>

      <Dialog open={!!preview} onOpenChange={(b) => !b && setPreview(null)}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto border-2 border-foreground bg-background sm:max-w-2xl">
          <DialogHeader><DialogTitle className="font-display text-2xl">Check the questions</DialogTitle></DialogHeader>
          <p className="text-sm text-muted-foreground" data-testid="text-quiz-import-summary">
            {preview?.file}: <b>{good.length}</b> ready{bad ? <>, <b className="text-destructive">{bad}</b> with problems (these will be skipped — fix them in the file and import again, or add them by hand)</> : null}.
          </p>
          <QuizPreviewList rows={preview?.rows ?? []} />
          <div className="flex flex-wrap gap-2">
            {hasCurrent && <Btn variant="outline" onClick={() => use("add")} disabled={!good.length} testId="button-quiz-import-add">Add after my {current.length} question{current.length === 1 ? "" : "s"}</Btn>}
            <Btn variant="accent" className="flex-1" onClick={() => use("replace")} disabled={!good.length} testId="button-quiz-import-use">
              {hasCurrent ? `Replace with these ${good.length}` : `Use ${good.length} question${good.length === 1 ? "" : "s"}`}
            </Btn>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** The row-by-row preview of an imported quiz file, with problems marked in red. `label` names each row (defaults to its sheet row). */
export function QuizPreviewList({ rows, label = (r) => `Row ${r.line}` }: { rows: Parsed[]; label?: (r: Parsed, i: number) => string }) {
  return (
    <ol className="max-h-[55dvh] space-y-2 overflow-y-auto pr-1">
      {rows.map((r, i) => (
        <li key={i} className={cn("rounded-xl border-2 p-3", r.problem ? "border-destructive bg-destructive/5" : "border-foreground/30 bg-card")} data-testid={`row-quiz-import-${i}`}>
          <div className="flex gap-2">
            <span className="font-mono text-xs font-bold text-muted-foreground">{label(r, i)}</span>
            <span className="font-bold">{r.question || <i className="text-muted-foreground">No question</i>}</span>
          </div>
          {!!r.options.length && (
            <ul className="mt-1.5 grid gap-1 text-sm sm:grid-cols-2">
              {r.options.map((o, oi) => {
                const right = !r.problem && oi === r.correctIndex;
                return (
                  <li key={oi} className={cn("flex items-center gap-1.5 rounded-lg px-2 py-1", right && "bg-ok/15 font-bold")}>
                    <span className="font-mono">{LETTERS[oi]}.</span> {o} {right && <Check className="h-4 w-4 text-ok" />}
                  </li>
                );
              })}
            </ul>
          )}
          {r.problem && <div className="mt-1.5 flex items-start gap-1.5 text-sm font-bold text-destructive" data-testid={`text-quiz-import-problem-${i}`}><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> {r.problem}</div>}
        </li>
      ))}
    </ol>
  );
}
