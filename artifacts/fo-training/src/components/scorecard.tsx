import { EvidencePreview } from "./ojt-evidence";
import { motion } from "framer-motion";
import type { OjtProgress, OjtResult } from "@workspace/api-client-react";
import { cn } from "@/lib/utils";
import { fmtDate } from "@/lib/fmt";
import { Pill } from "@/components/bits";

/** One decimal, no trailing ".0". */
export const pct = (n: number) => `${Math.round(n * 10) / 10}%`;

export const RESULT: Record<OjtResult, { label: string; cls: string }> = {
  pass: { label: "Pass", cls: "border-ok bg-ok text-ok-foreground" },
  retraining: { label: "Retraining", cls: "border-foreground bg-accent text-accent-foreground" },
  fail: { label: "Fail", cls: "border-destructive bg-destructive text-destructive-foreground" },
};

export function ResultPill({ result, testId }: { result: OjtResult; testId?: string }) {
  return <Pill className={RESULT[result].cls} testId={testId}>{RESULT[result].label}</Pill>;
}

const barTone = (p: number) => (p >= 90 ? "bg-ok" : p >= 80 ? "bg-accent" : "bg-destructive");

/** Day-wise OJT scores, the overall average and the result. Shown to the FO and to staff. */
export function Scorecard({ progress, ready }: { progress: OjtProgress; ready?: boolean }) {
  const sc = progress.scorecard;
  const allLegacy = sc.scoredDays === 0 && progress.days.every((d) => d.status === "approved");
  return (
    <div data-testid="card-scorecard">
      <div className="flex flex-wrap items-end gap-3">
        <div>
          <div className="font-mono text-[11px] font-bold uppercase tracking-[0.16em] text-muted-foreground">Overall average</div>
          <div className="font-display text-4xl font-extrabold tabular-nums" data-testid="text-scorecard-average">{sc.averagePercent != null ? pct(sc.averagePercent) : "—"}</div>
        </div>
        <div className="mb-1.5 flex flex-wrap gap-2">
          {sc.result && <ResultPill result={sc.result} testId="status-scorecard-result" />}
          {ready && <Pill className="border-ok bg-ok text-ok-foreground">Ready for Production</Pill>}
          {!sc.result && sc.scoredDays > 0 && <Pill className="border-border bg-secondary">{sc.scoredDays} of 5 days scored</Pill>}
        </div>
      </div>
      <div className="mt-4 space-y-2">
        {progress.days.map((d, i) => (
          <div key={d.dayNumber} className="grid grid-cols-[3.5rem_1fr_auto] items-center gap-3" data-testid={`row-score-day-${d.dayNumber}`}>
            <span className="font-mono text-xs font-bold uppercase">Day {d.dayNumber}</span>
            <div className="h-5 overflow-hidden rounded-full border-2 border-foreground bg-card">
              {d.percent != null && (
                <motion.div className={cn("h-full", barTone(d.percent))} initial={{ width: 0 }} animate={{ width: `${d.percent}%` }} transition={{ duration: 0.6, delay: i * 0.06 }} />
              )}
            </div>
            <span className="min-w-[5.5rem] text-right font-mono text-sm font-bold tabular-nums">
              {d.percent != null ? `${d.score}/${d.maxScore} · ${pct(d.percent)}` : d.status === "approved" ? "not scored" : "—"}
            </span>
          </div>
        ))}
      </div>
      <div className="mt-4 rounded-xl bg-secondary p-3 text-sm">
        <div><b>90% and above</b> → Pass. Then pass the final quiz to be Ready for Production.</div>
        <div><b>80–89%</b> → Retraining · <b>below 80%</b> → Fail. Both restart OJT from Day 1.</div>
        {allLegacy && <div className="mt-1 text-muted-foreground">These days were approved before scoring started, so they have no score.</div>}
      </div>
      {progress.pastAttempts.length > 0 && (
        <div className="mt-4" data-testid="list-past-attempts">
          <h3 className="mb-2 font-display text-lg font-bold">Past attempts</h3>
          <ul className="space-y-2">
            {progress.pastAttempts.map((a) => (
              <li key={a.id} className="rounded-xl border-2 border-foreground/40 p-3" data-testid={`row-attempt-${a.id}`}>
                <div className="flex flex-wrap items-center gap-2">
                  <b>Attempt {a.attemptNumber}</b>
                  {a.days.some(day => day.percent != null) && <span className="font-mono text-sm">average {pct(a.averagePercent)}</span>}
                  {a.result === "admin_restart" ? <Pill className="border-foreground bg-secondary">Admin restart</Pill> : <ResultPill result={a.result} />}
                  <span className="ml-auto text-sm text-muted-foreground">restarted {fmtDate(a.createdAt)}</span>
                </div>
                <div className="mt-1 font-mono text-xs text-muted-foreground">
                  {a.days.map((d) => `D${d.dayNumber} ${d.percent != null ? pct(d.percent) : "—"}`).join(" · ")}
                </div>
                {progress.evidence.filter(f => f.ready && f.attemptNumber === a.attemptNumber).map(file => (
                  <div key={file.id} className="mt-2 border-t pt-2 text-sm">
                    Day {file.dayNumber} · {file.label}
                    <EvidencePreview file={file} userId={progress.userId} />
                  </div>
                ))}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
