import { useState } from "react";
import { AlarmClock, BookOpen, ChevronDown, FileQuestion, MailWarning, Megaphone } from "lucide-react";
import { useListOverdue, useListNotifications, type NotifyKind } from "@workspace/api-client-react";
import { fmtDateTime } from "@/lib/fmt";
import { cn } from "@/lib/utils";
import { Pill } from "@/components/bits";

const KIND: Record<NotifyKind, { label: string; icon: typeof Megaphone }> = {
  update: { label: "Update", icon: Megaphone },
  quiz: { label: "Quiz", icon: FileQuestion },
  library: { label: "Library", icon: BookOpen },
};

/** Staff dashboard: items whose 72 hours are up and the FOs who haven't finished them. */
export function OverduePanel() {
  const overdue = useListOverdue();
  const log = useListNotifications();
  const [openKey, setOpenKey] = useState<string | null>(null);
  const failing = (log.data ?? []).filter((n) => n.error && n.error !== "Item was removed").slice(0, 1)[0];
  const items = overdue.data ?? [];
  if (!items.length && !failing) return null;

  return (
    <section className="logcard mt-8 border-destructive p-5" data-testid="panel-overdue">
      <div className="mb-3 flex items-center gap-2">
        <AlarmClock className="h-6 w-6 text-destructive" />
        <h2 className="font-display text-xl font-bold">Not finished in 72 hours</h2>
        {items.length > 0 && <Pill className="border-destructive bg-destructive text-destructive-foreground">{items.reduce((n, i) => n + i.pending.length, 0)} pending</Pill>}
      </div>

      {failing && (
        <div className="mb-3 flex gap-2 rounded-xl border-2 border-destructive bg-destructive/10 p-3 text-sm" data-testid="text-email-error">
          <MailWarning className="mt-0.5 h-5 w-5 shrink-0" />
          <div>
            <b>Some emails haven't gone out yet.</b> "{failing.title}" ({fmtDateTime(failing.sentAt)}): {failing.error}. The app tries again every 10 minutes.
          </div>
        </div>
      )}

      <div className="space-y-2">
        {items.map((it) => {
          const key = `${it.kind}-${it.refId}`;
          const K = KIND[it.kind];
          const open = openKey === key;
          return (
            <div key={key} className="rounded-xl border-2 border-foreground/60" data-testid={`row-overdue-${key}`}>
              <button className="flex w-full items-center gap-3 p-3 text-left" onClick={() => setOpenKey(open ? null : key)}>
                <K.icon className="h-5 w-5 shrink-0" />
                <div className="min-w-0 flex-1">
                  <div className="truncate font-bold">{it.title}</div>
                  <div className="text-sm text-muted-foreground">{K.label} · due {fmtDateTime(it.deadline)}</div>
                </div>
                <Pill className="border-destructive text-destructive">{it.pending.length} FO{it.pending.length === 1 ? "" : "s"}</Pill>
                <ChevronDown className={cn("h-5 w-5 shrink-0 transition-transform", open && "rotate-180")} />
              </button>
              {open && (
                <ul className="divide-y-2 divide-dashed border-t-2 border-dashed px-3">
                  {it.pending.map((p) => (
                    <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm" data-testid={`row-overdue-fo-${key}-${p.id}`}>
                      <span className="font-bold">{p.name}</span>
                      <span className="text-muted-foreground">{p.city}{p.email ? ` · ${p.email}` : ""}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
