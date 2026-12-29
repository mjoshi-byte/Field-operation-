import type { OjtItem } from "@workspace/api-client-react";
import { cn } from "@/lib/utils";
import { Tick } from "@/components/checklist";
import { pct } from "@/components/scorecard";

const SCORE_TONE = ["bg-destructive text-destructive-foreground", "bg-accent text-accent-foreground", "bg-ok text-ok-foreground"];

/** 0 / 1 / 2 picker for one sub-item. */
function ScorePick({ value, onPick, disabled, testId }: { value: number | undefined; onPick: (v: number) => void; disabled?: boolean; testId: string }) {
  return (
    <div className="inline-flex shrink-0 overflow-hidden rounded-lg border-2 border-foreground" role="radiogroup" data-testid={testId}>
      {[0, 1, 2].map((v) => (
        <button
          key={v}
          type="button"
          role="radio"
          aria-checked={value === v}
          disabled={disabled}
          onClick={() => onPick(v)}
          className={cn("h-11 w-11 border-l-2 border-foreground font-mono text-lg font-bold first:border-l-0", value === v ? SCORE_TONE[v] : "bg-card", !disabled && value !== v && "hover:bg-foreground/5")}
          data-testid={`${testId}-${v}`}
        >
          {v}
        </button>
      ))}
    </div>
  );
}

export function scoreTotals(items: OjtItem[], scores: Record<string, number>) {
  const ids = items.flatMap((i) => i.subcheckIds);
  const score = ids.reduce((s, id) => s + (scores[id] ?? 0), 0);
  const max = ids.length * 2;
  return { score, max, scored: ids.filter((id) => scores[id] != null).length, total: ids.length, percent: max ? (score / max) * 100 : 0 };
}

/** Trainer view of a day's checklist with a 0/1/2 score per sub-item. Read-only when onChange is not given. */
export function ScoreSheet({ items, checked, scores, onChange, evidence }: { evidence?: (id: string) => React.ReactNode; items: OjtItem[]; checked: string[]; scores: Record<string, number>; onChange?: (s: Record<string, number>) => void }) {
  const ticked = new Set(checked);
  const set = (id: string, v: number) => onChange?.({ ...scores, [id]: v });
  const copyFirst = (it: OjtItem) => {
    const first = scores[it.subcheckIds[0]];
    if (first == null) return;
    onChange?.({ ...scores, ...Object.fromEntries(it.subcheckIds.map((id) => [id, first])) });
  };
  return (
    <div className="space-y-4">
      {onChange && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-muted-foreground">0 = not done · 1 = partly done · 2 = done well</p>
          <button type="button" className="min-h-10 rounded-full border-2 border-foreground bg-accent px-4 text-sm font-bold" onClick={() => onChange(Object.fromEntries(items.flatMap((i) => i.subcheckIds).map((id) => [id, 2])))} data-testid="button-give-all-2">
            Give all 2
          </button>
        </div>
      )}
      {items.map((it, i) => {
        const t = scoreTotals([it], scores);
        return (
          <section key={i} className="logcard overflow-hidden" data-testid={`card-score-item-${i}`}>
            <div className="flex flex-wrap items-center gap-3 border-b-2 border-foreground/80 bg-secondary px-4 py-3">
              <span className="font-mono text-sm font-bold">{String(i + 1).padStart(2, "0")}</span>
              <h3 className="min-w-0 flex-1 font-display text-lg font-bold leading-tight">{it.title}</h3>
              {onChange && it.subcheckIds.length > 1 && (
                <button type="button" disabled={scores[it.subcheckIds[0]] == null} onClick={() => copyFirst(it)} className="min-h-9 text-sm font-bold underline disabled:opacity-40 disabled:no-underline" data-testid={`button-copy-score-${i}`}>
                  Copy first score to all
                </button>
              )}
              <span className="font-mono text-sm font-bold">{t.score}/{t.max}</span>
            </div>
            <ul>
              {it.subchecks.map((s, j) => {
                const id = it.subcheckIds[j];
                return (
                  <li key={id} className="border-b border-border last:border-b-0">
                    <div className="flex min-h-16 items-center gap-3 px-4 py-2">
                    <Tick on={ticked.has(id)} size={24} />
                    <span className="min-w-0 flex-1 text-[16px]">{s}</span>
                    <ScorePick value={scores[id]} onPick={(v) => set(id, v)} disabled={!onChange} testId={`score-${id}`} />
                    </div>
                    {evidence?.(id)}
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

export function DayScoreLine({ items, scores }: { items: OjtItem[]; scores: Record<string, number> }) {
  const t = scoreTotals(items, scores);
  return (
    <div className="flex flex-wrap items-baseline gap-x-3 font-bold" data-testid="text-day-score">
      <span className="font-display text-2xl">Day score {t.score}/{t.max} · {pct(t.percent)}</span>
      {t.scored < t.total && <span className="text-sm text-muted-foreground">{t.total - t.scored} sub-item{t.total - t.scored === 1 ? "" : "s"} not scored yet</span>}
    </div>
  );
}
