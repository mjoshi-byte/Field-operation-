import { useMemo, useState } from "react";
import { Check, ChevronDown, ChevronRight, Folder, FolderOpen, FolderPlus, Lock, Search, ShieldCheck } from "lucide-react";
import { useListLibraryItems, getListLibraryItemsQueryKey } from "@workspace/api-client-react";
import { cn } from "@/lib/utils";
import { Btn, ErrorState, LoadingList, inputCls } from "@/components/bits";
import { LibraryUpload } from "@/components/library-upload";

type Node = { key: string; topic: string; folder: string; name: string; depth: number; count: number; sup: boolean; children: Node[] };

/** Build topic → folder → sub-folder tree from Library items. Counts include everything inside. */
function buildTree(items: { topic: string; folder?: string | null; supervisorOnly?: boolean }[]): Node[] {
  const map = new Map<string, Node>();
  const roots: Node[] = [];
  const get = (topic: string, folder: string): Node => {
    const key = `${topic}\u0000${folder}`;
    let n = map.get(key);
    if (n) return n;
    const parts = folder ? folder.split("/") : [];
    n = { key, topic, folder, name: parts.length ? parts[parts.length - 1] : topic, depth: parts.length, count: 0, sup: true, children: [] };
    map.set(key, n);
    if (!parts.length) roots.push(n);
    else get(topic, parts.slice(0, -1).join("/")).children.push(n);
    return n;
  };
  for (const i of items) {
    const parts = i.folder ? i.folder.split("/").filter(Boolean) : [];
    for (let d = 0; d <= parts.length; d++) {
      const n = get(i.topic, parts.slice(0, d).join("/"));
      n.count++;
      if (!i.supervisorOnly) n.sup = false;
    }
  }
  const sort = (l: Node[]) => { l.sort((a, b) => a.name.localeCompare(b.name)); l.forEach((n) => sort(n.children)); };
  sort(roots);
  return roots;
}

const pathLabel = (t: { topic: string; folder: string }) => [t.topic, ...(t.folder ? t.folder.split("/") : [])].join(" / ");

/** "Add to a folder": pick any existing topic, folder or sub-folder (or make a new sub-folder) and upload into it. */
export function LibraryFolderPicker({ onDone }: { onDone: () => void }) {
  const params = {};
  const items = useListLibraryItems(params, { query: { queryKey: getListLibraryItemsQueryKey(params) } });
  const tree = useMemo(() => buildTree(items.data ?? []), [items.data]);
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [sel, setSel] = useState<Node | null>(null);
  const [newSub, setNewSub] = useState<string | null>(null);
  const [sub, setSub] = useState("");

  const q = search.trim().toLowerCase();
  // Flatten visible rows. While searching, show every match with its parents opened.
  const rows: Node[] = [];
  const matches = (n: Node): boolean => n.name.toLowerCase().includes(q) || n.children.some(matches);
  const walk = (l: Node[]) => {
    for (const n of l) {
      if (q && !matches(n)) continue;
      rows.push(n);
      if (q || open.has(n.key)) walk(n.children);
    }
  };
  walk(tree);

  const subName = sub.trim().replace(/\//g, "-");
  const target = sel ? { topic: sel.topic, folder: [sel.folder, newSub !== null ? subName : ""].filter(Boolean).join("/"), supervisorOnly: sel.sup } : null;
  const ready = target && (newSub === null || subName);

  return (
    <div className="space-y-4">
      <div>
        <div className="mb-1.5 text-sm font-bold uppercase tracking-wide">1. Pick the folder</div>
        <div className="relative">
          <Search className="absolute left-3.5 top-1/2 h-5 w-5 -translate-y-1/2" />
          <input className={cn(inputCls, "pl-11")} placeholder="Search folders..." value={search} onChange={(e) => setSearch(e.target.value)} data-testid="input-search-folders" />
        </div>
        <div className="mt-2 max-h-64 space-y-0.5 overflow-y-auto rounded-xl border-2 border-foreground/40 bg-card p-1.5" data-testid="list-folder-tree">
          {items.isLoading && <LoadingList />}
          {items.isError && <ErrorState error={items.error} onRetry={() => items.refetch()} />}
          {items.data && !rows.length && <div className="p-3 text-sm text-muted-foreground">{q ? "No folder matches." : "The Library is empty. Use \"Upload files / folders\" first."}</div>}
          {rows.map((n) => {
            const on = sel?.key === n.key;
            const isOpen = !!q || open.has(n.key);
            return (
              <div key={n.key} className={cn("flex min-h-11 items-center gap-1 rounded-lg pr-2 text-sm", on ? "bg-foreground text-background" : "hover:bg-foreground/5")} style={{ paddingLeft: 4 + n.depth * 22 }}>
                <button type="button" aria-label={isOpen ? "Close" : "Open"} disabled={!n.children.length}
                  onClick={() => setOpen((s) => { const x = new Set(s); if (x.has(n.key)) x.delete(n.key); else x.add(n.key); return x; })}
                  className={cn("grid h-9 w-8 shrink-0 place-items-center", !n.children.length && "invisible")}>
                  {isOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                </button>
                <button type="button" onClick={() => { setSel(n); setNewSub(null); setSub(""); }} className="flex min-h-11 min-w-0 flex-1 items-center gap-2 text-left" data-testid={`folder-${n.topic}-${n.folder || "root"}`}>
                  {isOpen && n.children.length ? <FolderOpen className="h-4 w-4 shrink-0" /> : <Folder className="h-4 w-4 shrink-0" />}
                  <span className="truncate font-bold">{n.name}</span>
                  {n.sup && <ShieldCheck className="h-4 w-4 shrink-0" aria-label="Supervisors only" />}
                  <span className="ml-auto font-mono text-xs opacity-70">{n.count}</span>
                  {on && <Check className="h-4 w-4 shrink-0" />}
                </button>
              </div>
            );
          })}
        </div>
        {sel && (newSub === null ? (
          <button type="button" onClick={() => setNewSub("")} className="mt-2 inline-flex min-h-10 items-center gap-1.5 text-sm font-bold underline" data-testid="button-new-subfolder">
            <FolderPlus className="h-4 w-4" /> New sub-folder inside "{sel.name}"
          </button>
        ) : (
          <div className="mt-2 flex gap-2">
            <input autoFocus className={inputCls} placeholder={`Sub-folder name inside "${sel.name}"`} value={sub} onChange={(e) => setSub(e.target.value)} data-testid="input-new-subfolder" />
            <Btn variant="outline" onClick={() => { setNewSub(null); setSub(""); }}>Cancel</Btn>
          </div>
        ))}
      </div>

      {target && (
        <div className="flex min-h-11 items-center gap-2 rounded-xl bg-secondary px-3 text-sm font-bold" data-testid="text-going-to">
          <Lock className="h-4 w-4 shrink-0" /> <span className="truncate">Going to: {pathLabel(target)}{newSub !== null && !subName ? " / …" : ""}</span>
          {target.supervisorOnly && <span className="ml-auto shrink-0 rounded-full border border-current px-2 text-xs">Supervisors only</span>}
        </div>
      )}

      <div>
        <div className="mb-1.5 text-sm font-bold uppercase tracking-wide">2. Add files</div>
        {ready ? (
          <LibraryUpload key={`${sel!.key}|${newSub !== null}`} target={target} hideTargetFields onDone={onDone} />
        ) : (
          <div className="rounded-xl border-2 border-dashed border-foreground/30 p-4 text-center text-sm text-muted-foreground">
            {sel ? "Type the sub-folder name first." : "Pick a folder above first."}
          </div>
        )}
      </div>
    </div>
  );
}
