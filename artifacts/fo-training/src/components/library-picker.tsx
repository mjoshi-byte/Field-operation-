import { useEffect, useMemo, useState } from "react";
import { Check, ChevronRight, Folder, FolderOpen, Library, Search, X } from "lucide-react";
import { useListLibraryItems, getListLibraryItemsQueryKey, useListLibraryTopics, type LibraryItem } from "@workspace/api-client-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { Btn, EmptyState, ErrorState, LoadingList, inputCls } from "@/components/bits";
import { TypeIcon, fmtBytes } from "@/components/library-browser";

/** Staff: attach Library items to an update. Shows the picked items with remove buttons and an "Add from Library" picker. */
export function LibraryAttachField({ value, onChange }: { value: LibraryItem[]; onChange: (items: LibraryItem[]) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="space-y-2" data-testid="field-library-attachments">
      {value.length > 0 && (
        <ul className="space-y-1.5">
          {value.map((i) => (
            <li key={i.id} className="flex min-h-12 items-center gap-3 rounded-xl border-2 border-foreground/60 bg-card px-3" data-testid={`attached-${i.id}`}>
              <TypeIcon item={i} className="h-5 w-5 shrink-0" />
              <div className="min-w-0 flex-1">
                <div className="truncate font-bold">{i.title}</div>
                <div className="truncate text-xs text-muted-foreground">{[i.topic, i.folder, i.fileName ? fmtBytes(i.fileSize) : i.contentType].filter(Boolean).join(" · ")}</div>
              </div>
              <button type="button" onClick={() => onChange(value.filter((v) => v.id !== i.id))} className="grid h-10 w-10 shrink-0 place-items-center rounded-lg hover:bg-foreground/10" aria-label={`Remove ${i.title}`} data-testid={`button-unattach-${i.id}`}>
                <X className="h-5 w-5" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <Btn variant="outline" onClick={() => setOpen(true)} testId="button-add-from-library">
        <Library className="h-5 w-5" /> Add from Library
      </Btn>
      {open && <PickerDialog initial={value} onClose={() => setOpen(false)} onDone={(items) => { onChange(items); setOpen(false); }} />}
    </div>
  );
}

function PickerDialog({ initial, onClose, onDone }: { initial: LibraryItem[]; onClose: () => void; onDone: (items: LibraryItem[]) => void }) {
  const [picked, setPicked] = useState<LibraryItem[]>(initial);
  const [search, setSearch] = useState("");
  const [deb, setDeb] = useState("");
  const [topic, setTopic] = useState<string | undefined>();
  useEffect(() => {
    const t = setTimeout(() => setDeb(search), 300);
    return () => clearTimeout(t);
  }, [search]);
  const params = { search: deb || undefined, topic };
  const items = useListLibraryItems(params, { query: { queryKey: getListLibraryItemsQueryKey(params) } });
  const topics = useListLibraryTopics();
  const isPicked = (id: number) => picked.some((p) => p.id === id);
  const toggle = (i: LibraryItem) => setPicked(isPicked(i.id) ? picked.filter((p) => p.id !== i.id) : [...picked, i]);

  const grouped = useMemo(() => {
    const m = new Map<string, { loose: LibraryItem[]; folders: Map<string, LibraryItem[]> }>();
    for (const i of items.data ?? []) {
      const g = m.get(i.topic) ?? { loose: [] as LibraryItem[], folders: new Map<string, LibraryItem[]>() };
      if (i.folder) g.folders.set(i.folder, [...(g.folders.get(i.folder) ?? []), i]);
      else g.loose.push(i);
      m.set(i.topic, g);
    }
    return [...m.entries()].map(([t, g]) => ({ topic: t, loose: g.loose, folders: [...g.folders.entries()].sort(([a], [b]) => a.localeCompare(b)) }));
  }, [items.data]);

  const row = (i: LibraryItem) => (
    <PickRow key={i.id} item={i} picked={isPicked(i.id)} onToggle={() => toggle(i)} />
  );

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex max-h-[92dvh] flex-col border-2 border-foreground bg-background sm:max-w-2xl">
        <DialogHeader><DialogTitle className="font-display text-2xl">Add from Library</DialogTitle></DialogHeader>
        <div className="relative">
          <Search className="absolute left-3.5 top-1/2 h-5 w-5 -translate-y-1/2" />
          <input className={cn(inputCls, "pl-11")} placeholder="Search guides, files, folders..." value={search} onChange={(e) => setSearch(e.target.value)} data-testid="input-search-picker" autoFocus />
        </div>
        <div className="flex shrink-0 gap-2 overflow-x-auto pb-1">
          <button type="button" onClick={() => setTopic(undefined)} className={cn("min-h-10 shrink-0 rounded-full border-2 border-foreground px-4 font-bold", !topic ? "bg-foreground text-background" : "bg-card")} data-testid="button-picker-topic-all">All</button>
          {topics.data?.map((t) => (
            <button key={t.topic} type="button" onClick={() => setTopic(t.topic)} className={cn("min-h-10 shrink-0 rounded-full border-2 border-foreground px-4 font-bold", topic === t.topic ? "bg-foreground text-background" : "bg-card")} data-testid={`button-picker-topic-${t.topic}`}>
              {t.topic}
            </button>
          ))}
        </div>
        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto pr-1">
          {items.isLoading && <LoadingList rows={3} />}
          {items.isError && <ErrorState error={items.error} onRetry={() => items.refetch()} />}
          {items.data?.length === 0 && <EmptyState icon={Library} title="Nothing matches" body="Try a different word or topic. New files are added from the Library page." />}
          {grouped.map((g) => (
            <section key={g.topic}>
              <h3 className="mb-2 font-mono text-xs font-bold uppercase tracking-[0.2em]">{g.topic}</h3>
              <div className="space-y-2">
                {g.folders.map(([name, list]) => (
                  <PickFolder key={name} name={name} forceOpen={!!deb} count={list.filter((i) => isPicked(i.id)).length} total={list.length}>
                    {list.map(row)}
                  </PickFolder>
                ))}
                {g.loose.map(row)}
              </div>
            </section>
          ))}
        </div>
        <div className="flex shrink-0 items-center justify-between gap-3 border-t-2 border-dashed pt-3">
          <span className="font-bold" data-testid="text-picked-count">{picked.length} picked</span>
          <Btn variant="accent" onClick={() => onDone(picked)} testId="button-picker-done">Attach {picked.length || ""}</Btn>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function PickFolder({ name, forceOpen, count, total, children }: { name: string; forceOpen: boolean; count: number; total: number; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const shown = open || forceOpen;
  return (
    <div className="rounded-xl border-2 border-foreground/60 bg-secondary/40">
      <button type="button" className="flex min-h-12 w-full items-center gap-3 px-3 text-left" onClick={() => setOpen(!open)} data-testid={`button-picker-folder-${name}`}>
        {shown ? <FolderOpen className="h-5 w-5 shrink-0 text-primary" /> : <Folder className="h-5 w-5 shrink-0 text-primary" />}
        <span className="min-w-0 flex-1 truncate font-bold">{name.split("/").join(" / ")}</span>
        <span className="font-mono text-xs">{count ? `${count}/` : ""}{total}</span>
        <ChevronRight className={cn("h-5 w-5 shrink-0 transition-transform", shown && "rotate-90")} />
      </button>
      {shown && <div className="space-y-2 px-2 pb-2">{children}</div>}
    </div>
  );
}

function PickRow({ item, picked, onToggle }: { item: LibraryItem; picked: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-pressed={picked}
      className={cn("flex min-h-14 w-full items-center gap-3 rounded-xl border-2 px-3 py-2 text-left transition-colors", picked ? "border-foreground bg-accent/40" : "border-foreground/30 bg-card hover:border-foreground")}
      data-testid={`pick-library-${item.id}`}
    >
      <span className={cn("grid h-7 w-7 shrink-0 place-items-center rounded-md border-2 border-foreground", picked && "bg-foreground text-background")}>
        {picked && <Check className="h-4 w-4" />}
      </span>
      <TypeIcon item={item} className="h-5 w-5 shrink-0" />
      <div className="min-w-0 flex-1">
        <div className="truncate font-bold">{item.title}</div>
        <div className="truncate text-xs text-muted-foreground">{item.fileName ? `${item.fileName} · ${fmtBytes(item.fileSize)}` : item.contentType}</div>
      </div>
    </button>
  );
}
