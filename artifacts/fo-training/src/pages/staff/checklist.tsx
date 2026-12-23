import { useEffect, useState } from "react";
import { ArrowDown, ArrowUp, ClipboardCheck, Plus, Save, Trash2, Undo2 } from "lucide-react";
import { useGetOjtChecklist, useSaveOjtChecklist, type OjtDay, type OjtDayInput } from "@workspace/api-client-react";
import { useSession, useRefreshAll } from "@/lib/session";
import { useToast } from "@/hooks/use-toast";
import { errMsg } from "@/lib/fmt";
import { cn } from "@/lib/utils";
import { Btn, EmptyState, ErrorState, LoadingList, PageTitle, inputCls } from "@/components/bits";

type Draft = OjtDayInput[];

const toDraft = (days: OjtDay[]): Draft =>
  days.map((d) => ({ dayNumber: d.dayNumber, title: d.title, items: d.items.map((it) => ({ title: it.title, subchecks: it.subchecks.map((text, j) => ({ id: it.subcheckIds[j], text })) })) }));

function move<T>(list: T[], i: number, by: number): T[] {
  const j = i + by;
  if (j < 0 || j >= list.length) return list;
  const out = [...list];
  [out[i], out[j]] = [out[j], out[i]];
  return out;
}

const iconBtn = "grid h-10 w-10 shrink-0 place-items-center rounded-lg border-2 border-foreground/40 bg-card hover:border-foreground disabled:opacity-30";

/** Admin only: edit the five-day OJT checklist. */
export function StaffChecklist() {
  const { user } = useSession();
  const q = useGetOjtChecklist();
  const save = useSaveOjtChecklist();
  const refresh = useRefreshAll();
  const { toast } = useToast();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [dayIdx, setDayIdx] = useState(0);

  useEffect(() => { if (q.data && !draft) setDraft(toDraft(q.data)); }, [q.data, draft]);

  if (user && user.role !== "admin") return <EmptyState icon={ClipboardCheck} title="Admins only" body="Only admins can edit the OJT checklist." />;
  if (q.isLoading || (!draft && !q.isError)) return <LoadingList rows={4} />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const d = draft![dayIdx];
  const dirty = JSON.stringify(draft) !== JSON.stringify(toDraft(q.data!));

  const setDay = (next: OjtDayInput) => setDraft(draft!.map((x, i) => (i === dayIdx ? next : x)));
  const setItem = (i: number, next: OjtDayInput["items"][number]) => setDay({ ...d, items: d.items.map((x, k) => (k === i ? next : x)) });

  const onSave = () =>
    save.mutate(
      { data: draft! },
      {
        onSuccess: (saved) => { setDraft(toDraft(saved)); refresh(); toast({ title: "Checklist saved", description: "FOs see the new checklist on days that aren't scored yet." }); },
        onError: (e) => toast({ title: "Not saved", description: errMsg(e), variant: "destructive" }),
      },
    );

  return (
    <div className="pb-28">
      <PageTitle kicker="Admin" title="OJT checklist" sub="Edit the five days' titles, main items and sub-items. Days already scored keep the checklist they were scored on." />
      <div className="mb-5 grid grid-cols-5 gap-2" role="tablist">
        {draft!.map((x, i) => (
          <button
            key={x.dayNumber}
            type="button"
            role="tab"
            aria-selected={i === dayIdx}
            onClick={() => setDayIdx(i)}
            className={cn("min-h-12 rounded-xl border-2 font-bold", i === dayIdx ? "border-foreground bg-foreground text-background" : "border-foreground/40 bg-card hover:border-foreground")}
            data-testid={`tab-checklist-day-${x.dayNumber}`}
          >
            Day {x.dayNumber}
          </button>
        ))}
      </div>

      <label className="mb-5 block">
        <span className="mb-1.5 block text-sm font-bold uppercase tracking-wide">Day {d.dayNumber} title</span>
        <input className={inputCls} value={d.title} onChange={(e) => setDay({ ...d, title: e.target.value })} data-testid="input-day-title" />
      </label>

      <div className="space-y-4">
        {d.items.map((it, i) => (
          <section key={i} className="logcard overflow-hidden" data-testid={`card-edit-item-${i}`}>
            <div className="flex items-center gap-2 border-b-2 border-foreground/80 bg-secondary p-3">
              <span className="font-mono text-sm font-bold">{String(i + 1).padStart(2, "0")}</span>
              <input className={cn(inputCls, "flex-1 font-bold")} value={it.title} placeholder="Main item" onChange={(e) => setItem(i, { ...it, title: e.target.value })} data-testid={`input-item-title-${i}`} />
              <button type="button" className={iconBtn} aria-label="Move up" disabled={i === 0} onClick={() => setDay({ ...d, items: move(d.items, i, -1) })}><ArrowUp className="h-4 w-4" /></button>
              <button type="button" className={iconBtn} aria-label="Move down" disabled={i === d.items.length - 1} onClick={() => setDay({ ...d, items: move(d.items, i, 1) })}><ArrowDown className="h-4 w-4" /></button>
              <button type="button" className={cn(iconBtn, "text-destructive")} aria-label="Remove main item" disabled={d.items.length === 1} onClick={() => setDay({ ...d, items: d.items.filter((_, k) => k !== i) })} data-testid={`button-remove-item-${i}`}><Trash2 className="h-4 w-4" /></button>
            </div>
            <ul className="space-y-2 p-3">
              {it.subchecks.map((s, j) => (
                <li key={s.id ?? `new-${j}`} className="flex items-center gap-2">
                  <span className="w-6 shrink-0 text-center font-mono text-xs text-muted-foreground">{j + 1}</span>
                  <input className={cn(inputCls, "flex-1")} value={s.text} placeholder="Sub-item" onChange={(e) => setItem(i, { ...it, subchecks: it.subchecks.map((x, k) => (k === j ? { ...x, text: e.target.value } : x)) })} data-testid={`input-sub-${i}-${j}`} />
                  <button type="button" className={iconBtn} aria-label="Move up" disabled={j === 0} onClick={() => setItem(i, { ...it, subchecks: move(it.subchecks, j, -1) })}><ArrowUp className="h-4 w-4" /></button>
                  <button type="button" className={iconBtn} aria-label="Move down" disabled={j === it.subchecks.length - 1} onClick={() => setItem(i, { ...it, subchecks: move(it.subchecks, j, 1) })}><ArrowDown className="h-4 w-4" /></button>
                  <button type="button" className={cn(iconBtn, "text-destructive")} aria-label="Remove sub-item" disabled={it.subchecks.length === 1} onClick={() => setItem(i, { ...it, subchecks: it.subchecks.filter((_, k) => k !== j) })} data-testid={`button-remove-sub-${i}-${j}`}><Trash2 className="h-4 w-4" /></button>
                </li>
              ))}
              <li>
                <button type="button" className="inline-flex min-h-10 items-center gap-1.5 font-bold underline" onClick={() => setItem(i, { ...it, subchecks: [...it.subchecks, { text: "" }] })} data-testid={`button-add-sub-${i}`}>
                  <Plus className="h-4 w-4" /> Add sub-item
                </button>
              </li>
            </ul>
          </section>
        ))}
        <Btn variant="outline" onClick={() => setDay({ ...d, items: [...d.items, { title: "", subchecks: [{ text: "" }] }] })} testId="button-add-item"><Plus className="h-4 w-4" /> Add main item</Btn>
      </div>

      <div className="fixed inset-x-0 bottom-0 z-20 border-t-2 border-foreground bg-background/95 p-3 backdrop-blur md:left-64">
        <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-end gap-3">
          <span className="mr-auto text-sm text-muted-foreground">{dirty ? "Unsaved changes" : "No changes"}</span>
          <Btn variant="ghost" disabled={!dirty || save.isPending} onClick={() => setDraft(toDraft(q.data!))} testId="button-reset-checklist"><Undo2 className="h-4 w-4" /> Undo changes</Btn>
          <Btn variant="accent" size="lg" disabled={!dirty || save.isPending} onClick={onSave} testId="button-save-checklist"><Save className="h-5 w-5" /> {save.isPending ? "Saving..." : "Save checklist"}</Btn>
        </div>
      </div>
    </div>
  );
}
