import { useMemo, useState } from "react";
import { useGetUpdateRecipients, getGetUpdateRecipientsQueryKey, type UpdateRecipient } from "@workspace/api-client-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { EmptyState, ErrorState, LoadingList } from "@/components/bits";
import { ago, fmtDateTime } from "@/lib/fmt";
import { cn } from "@/lib/utils";
import { Users } from "lucide-react";

type Status = UpdateRecipient["status"];
const TAG: Record<Status, { label: string; cls: string }> = {
  passed: { label: "Passed quiz", cls: "border-ok text-ok" },
  acknowledged: { label: "Read, quiz pending", cls: "border-accent bg-accent text-accent-foreground" },
  opened: { label: "Opened only", cls: "border-info text-info" },
  not_opened: { label: "Not opened", cls: "border-destructive text-destructive" },
};
type Filter = "all" | "done" | "pending";

/** Staff view of one update: every FO it was sent to, grouped by city, done (passed the quiz) vs pending. */
export function UpdateRecipientsDialog({ updateId, title, deadline, onClose }: { updateId: number; title: string; deadline?: string; onClose: () => void }) {
  const q = useGetUpdateRecipients(updateId, { query: { queryKey: getGetUpdateRecipientsQueryKey(updateId) } });
  const [filter, setFilter] = useState<Filter>("all");
  const all = q.data ?? [];
  const done = all.filter((r) => r.status === "passed").length;
  const groups = useMemo(() => {
    const m = new Map<string, UpdateRecipient[]>();
    for (const r of all) {
      if (filter === "done" && r.status !== "passed") continue;
      if (filter === "pending" && r.status === "passed") continue;
      m.set(r.city, [...(m.get(r.city) ?? []), r]);
    }
    return [...m.entries()];
  }, [all, filter]);
  const cityTotals = useMemo(() => {
    const m = new Map<string, { done: number; pending: number }>();
    for (const r of all) {
      const t = m.get(r.city) ?? { done: 0, pending: 0 };
      if (r.status === "passed") t.done++; else t.pending++;
      m.set(r.city, t);
    }
    return m;
  }, [all]);

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto border-2 border-foreground bg-background sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="font-display text-2xl">{title}</DialogTitle>
          {q.data && (
            <p className="text-sm text-muted-foreground" data-testid="text-recipients-summary">
              Sent to {all.length} FO{all.length === 1 ? "" : "s"} · {done} done · {all.length - done} pending
              {deadline ? ` · 72 h ${new Date(deadline).getTime() < Date.now() ? "ended" : "ends"} ${fmtDateTime(deadline)}` : ""}
            </p>
          )}
        </DialogHeader>
        <div className="grid grid-cols-3 gap-1 rounded-xl border-2 border-foreground bg-card p-1">
          {([["all", `All ${all.length}`], ["done", `Done ${done}`], ["pending", `Pending ${all.length - done}`]] as const).map(([k, label]) => (
            <button key={k} type="button" onClick={() => setFilter(k)} className={cn("min-h-11 rounded-lg px-2 text-sm font-bold", filter === k ? "bg-foreground text-background" : "hover:bg-foreground/5")} data-testid={`tab-recipients-${k}`}>{label}</button>
          ))}
        </div>
        {q.isLoading && <LoadingList />}
        {q.isError && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
        {q.data && groups.length === 0 && <EmptyState icon={Users} title={filter === "pending" ? "Nobody pending" : "Nobody here yet"} body={filter === "pending" ? "Every FO has passed this update's quiz." : "No FO has passed the quiz yet."} />}
        <div className="space-y-3">
          {groups.map(([city, list]) => {
            const t = cityTotals.get(city)!;
            return (
              <div key={city} className="overflow-hidden rounded-xl border-2 border-foreground/50" data-testid={`group-city-${city}`}>
                <div className="flex items-center gap-3 bg-secondary px-3 py-2">
                  <span className="flex-1 font-bold">{city}</span>
                  <span className="text-sm font-bold text-ok">{t.done} done</span>
                  <span className="text-sm font-bold text-destructive">{t.pending} pending</span>
                </div>
                {list.map((r) => (
                  <div key={r.userId} className="flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-foreground/15 bg-card px-3 py-2 text-sm" data-testid={`row-recipient-${r.userId}`}>
                    <span className="min-w-0 flex-1 font-bold">{r.name}</span>
                    <span className="text-xs text-muted-foreground">{r.lastActiveAt ? `Last login ${ago(r.lastActiveAt)}` : "Never logged in"}</span>
                    <span className={cn("shrink-0 rounded-full border-2 px-2 py-0.5 text-xs font-bold", TAG[r.status].cls)}>{TAG[r.status].label}</span>
                  </div>
                ))}
              </div>
            );
          })}
        </div>
      </DialogContent>
    </Dialog>
  );
}
