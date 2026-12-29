import { ShareLink } from "@/components/share-link";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  BookOpen, CheckCircle2, Loader2, ChevronRight, ExternalLink, File as FileIcon, FileImage, FileText, FileVideo, Folder, FolderOpen, Plus, Presentation, Search, Trash2,
} from "lucide-react";
import {
  useListLibraryItems, getListLibraryItemsQueryKey, useListLibraryTopics, useDeleteLibraryItem, useAcknowledgeLibraryItem, type LibraryItem,
} from "@workspace/api-client-react";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useRefreshAll, useSession } from "@/lib/session";
import { useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { ago, errMsg } from "@/lib/fmt";
import { cn } from "@/lib/utils";
import { Btn, Countdown, EmptyState, ErrorState, LoadingList, Pill, inputCls } from "@/components/bits";
import { PdfScroller } from "@/components/pdf-scroller";
import { ContentLanguageToggle, langProps, useContentLanguage } from "@/components/content-language";
import { LibraryVersionsManager } from "@/components/library-versions";

export function fileUrl(item: Pick<LibraryItem, "filePath" | "fileName">, download = false) {
  if (!item.filePath) return "";
  const q = new URLSearchParams();
  if (item.fileName) q.set("name", item.fileName);
  if (download) q.set("download", "1");
  return `${import.meta.env.BASE_URL}api/storage${item.filePath}?${q}`;
}

export function fmtBytes(n?: number | null) {
  if (n == null) return "";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

const TYPE_ICON = { document: FileText, pdf: FileText, slides: Presentation, video: FileVideo, image: FileImage } as const;

/** Body text in its own scroll box; reports once scrolled to the end (or if it all fits). */
function ScrollText({ text, onEnd }: { text: string; onEnd: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const fired = useRef(false);
  const check = () => {
    const el = ref.current;
    if (!el || fired.current) return;
    if (el.scrollTop + el.clientHeight >= el.scrollHeight - 16) {
      fired.current = true;
      onEnd();
    }
  };
  useEffect(() => {
    requestAnimationFrame(check);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div ref={ref} onScroll={check} className="max-h-[60vh] overflow-y-auto whitespace-pre-wrap rounded-lg leading-7">
      {text}
    </div>
  );
}

export function TypeIcon({ item, className }: { item: Pick<LibraryItem, "filePath" | "contentType">; className?: string }) {
  const Icon = item.filePath ? (TYPE_ICON[item.contentType] ?? FileIcon) : BookOpen;
  return <Icon className={className} />;
}

/** One Library item with the in-app viewers and (for FOs) the acknowledge step. Also used for items attached to an update. */
export function ItemRow({ item, canManage, onRemove, onAcked, initialLang, defaultOpen = false }: { item: LibraryItem; canManage: boolean; onRemove?: (i: LibraryItem) => void; onAcked?: () => void; initialLang?: string; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  const { user } = useSession();
  const isFo = user?.role === "fo";
  const canEdit = canManage && (user?.role === "admin" || user?.role === "trainer" ||
    (user?.role === "supervisor" && !item.supervisorOnly));
  const acked = !!item.acknowledgedAt;
  const qc = useQueryClient();
  const { toast } = useToast();
  const ack = useAcknowledgeLibraryItem();
  const [pdfDone, setPdfDone] = useState(false);
  const [pdfFailed, setPdfFailed] = useState(false);
  const [bodyDone, setBodyDone] = useState(false);
  const [opened, setOpened] = useState(false);
  const [videoFailed, setVideoFailed] = useState(false);
  const available = item.versions?.map((v) => v.language) ?? [];
  const [lang, pickLang] = useContentLanguage(available, initialLang);
  // Switching language shows another version; the reading steps start over for it. Reading any version counts for the item.
  const switchLang = (code: string) => {
    pickLang(code);
    setPdfDone(false); setPdfFailed(false); setBodyDone(false); setOpened(false); setVideoFailed(false);
  };
  const shown = (lang !== "en" && item.versions?.find((v) => v.language === lang)) || item;

  const Icon = item.filePath ? (TYPE_ICON[item.contentType] ?? FileIcon) : BookOpen;
  const url = fileUrl(shown);
  const isPdf = !!shown.filePath && shown.contentType === "pdf";
  const isVideo = !!shown.filePath && shown.contentType === "video";
  const inlineMedia = !!shown.filePath && (shown.contentType === "image" || isVideo);
  // Videos play from a web-ready copy once the server has made one (the original plays meanwhile).
  const videoSrc = isVideo && shown.previewStatus === "ready" && shown.previewPath ? fileUrl({ filePath: shown.previewPath, fileName: `${shown.title}.mp4` }) : url;
  // Keep the source picked when the player first showed, so a copy finishing mid-watch doesn't restart it.
  const playing = useRef<string | null>(null);
  if (!open || !isVideo || videoFailed) playing.current = null;
  else if (!playing.current) playing.current = videoSrc;
  const playSrc = playing.current ?? videoSrc;
  // Slides and Word files are shown through a PDF copy the server makes from them.
  const preparing = shown.previewStatus === "pending" && !isVideo;
  // Files the server couldn't prepare are never handed out as downloads; the server tries again later.
  const notReady = shown.previewStatus === "failed" && !isVideo;
  const pdfSource = isPdf ? url : shown.previewStatus === "ready" && shown.previewPath ? fileUrl({ filePath: shown.previewPath, fileName: `${shown.title}.pdf` }) : "";
  const showsPdf = !!pdfSource && !pdfFailed;
  // Files shown inside the app don't get an "Open file" link; only files the app can't show do.
  const showsInside = inlineMedia || showsPdf || preparing || notReady;

  // What the FO must do before Acknowledge unlocks.
  const steps: { done: boolean; hint: string }[] = [];
  if (showsPdf) steps.push({ done: pdfDone, hint: "Scroll to the last page" });
  else if (preparing || notReady) steps.push({ done: false, hint: "Wait for the pages to be ready" });
  else if (shown.filePath && !inlineMedia) steps.push({ done: opened, hint: "Open the file" });
  if (shown.body.trim()) steps.push({ done: bodyDone, hint: "Read to the end" });
  if (!shown.filePath && shown.contentUrl) steps.push({ done: opened, hint: "Open the link" });
  const ready = steps.every((st) => st.done);
  const nextHint = steps.find((st) => !st.done)?.hint;

  const doAck = () =>
    ack.mutate(
      { itemId: item.id },
      {
        onSuccess: () => {
          void qc.invalidateQueries({ queryKey: ["/api/library"] });
          onAcked?.();
          toast({ title: `Acknowledged "${item.title}"` });
        },
        onError: (er) => toast({ title: "Could not acknowledge", description: errMsg(er), variant: "destructive" }),
      },
    );
  const markOpened = () => setOpened(true);

  return (
    <div className={cn("logcard overflow-hidden", isFo && !acked && "border-accent")} data-testid={`card-library-${item.id}`}>
      <div className="flex min-h-16 items-center gap-1 pr-2">
        <button className="flex min-w-0 flex-1 items-center gap-3 p-4 text-left" onClick={() => setOpen(!open)} data-testid={`button-open-library-${item.id}`}>
          <Icon className="h-6 w-6 shrink-0" />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="truncate text-lg font-bold">{item.title}</span>
              {available.length > 0 && (
                <span className="notranslate font-mono text-xs font-bold uppercase text-muted-foreground" translate="no" title="Language versions">EN · {available.join(" · ")}</span>
              )}
              {item.supervisorOnly && <Pill className="border-foreground bg-foreground text-background" testId={`badge-supervisor-only-${item.id}`}>Supervisors only</Pill>}
              {isFo && !acked && <Pill className="border-foreground bg-accent text-accent-foreground">To acknowledge</Pill>}
              {isFo && !acked && item.deadline && <Countdown deadline={item.deadline} testId={`countdown-library-${item.id}`} />}
              {isFo && acked && (
                <span className="inline-flex items-center gap-1 text-sm font-bold text-primary" data-testid={`text-acked-${item.id}`}>
                  <CheckCircle2 className="h-4 w-4" /> Acknowledged
                </span>
              )}
            </div>
            <div className="truncate text-sm text-muted-foreground">
              {item.fileName ? `${item.fileName} · ${fmtBytes(item.fileSize)}` : item.contentType} · updated {ago(item.updatedAt)}
            </div>
          </div>
          <ChevronRight className={cn("h-5 w-5 shrink-0 transition-transform", open && "rotate-90")} />
        </button>
        {canEdit && onRemove && (
          <button onClick={() => onRemove(item)} className="grid h-11 w-11 shrink-0 place-items-center rounded-xl text-destructive hover:bg-destructive/10" aria-label={`Remove ${item.title}`} data-testid={`button-remove-library-${item.id}`}>
            <Trash2 className="h-5 w-5" />
          </button>
        )}
      </div>
      {canManage && <div className="px-4"><ShareLink kind="library" id={item.id} /></div>}
      {open && (
        <div className="space-y-3 border-t-2 border-dashed px-4 pb-4 pt-3">
          <ContentLanguageToggle available={available} value={lang} onChange={switchLang} testId={`toggle-library-language-${item.id}`} />
          {lang !== "en" && <div {...langProps(lang)} className="text-lg font-bold">{shown.title}</div>}
          <div key={lang} {...langProps(lang)} className="space-y-3">
          {shown.body.trim() && <ScrollText text={shown.body} onEnd={() => setBodyDone(true)} />}
          {shown.filePath && shown.contentType === "image" && <img src={url} alt={shown.title} className="max-h-[60vh] rounded-lg border-2 border-foreground/20" />}
          {isVideo && !videoFailed && (
            <video key={playSrc} src={playSrc} controls playsInline preload="metadata" controlsList="nodownload" onContextMenu={(e) => e.preventDefault()} onError={() => setVideoFailed(true)} className="max-h-[60vh] w-full rounded-lg bg-black" data-testid={`video-${item.id}`} />
          )}
          {isVideo && shown.previewStatus === "pending" && !videoFailed && (
            <p className="flex items-center gap-2 text-sm text-muted-foreground" data-testid={`video-preparing-${item.id}`}><Loader2 className="h-4 w-4 animate-spin" /> Making this video play smoother. If it doesn't start, wait a minute and open it again.</p>
          )}
          {isVideo && videoFailed && (
            <div className="flex h-40 flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed border-foreground/30 bg-muted/60 p-3 text-center text-sm" data-testid={`video-failed-${item.id}`}>
              <span className="font-bold">This video couldn't play here.</span>
              <span className="text-muted-foreground">{shown.previewStatus === "pending" ? "It's being made ready now. Try again in a few minutes." : "Check your connection and try again."}</span>
              <button className="font-bold underline" onClick={() => setVideoFailed(false)}>Try again</button>
            </div>
          )}
          {showsPdf && (
            <PdfScroller key={pdfSource} url={pdfSource}
              shareName={canManage && user?.role === "admin" && !inlineMedia ? (isPdf && shown.fileName || shown.title || "Document") : undefined} onReachedEnd={() => setPdfDone(true)} onFail={() => setPdfFailed(true)} testId={`pdf-preview-${item.id}`} />
          )}
          {preparing && (
            <div className="flex h-40 flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed border-foreground/30 bg-muted/60 text-center text-sm" data-testid={`preview-preparing-${item.id}`}>
              <Loader2 className="h-6 w-6 animate-spin" />
              <span className="font-bold">Getting the pages ready…</span>
              <span className="text-muted-foreground">This can take a minute for big files. It will open here by itself.</span>
            </div>
          )}
          {notReady && (
            <div className="flex h-40 flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed border-foreground/30 bg-muted/60 p-3 text-center text-sm" data-testid={`preview-failed-${item.id}`}>
              <span className="font-bold">The pages aren't ready yet.</span>
              <span className="text-muted-foreground">The app will try again on its own. Check back in a few minutes.</span>
            </div>
          )}
          <div className="flex flex-wrap gap-4">
            {shown.filePath && !showsInside && (
              <a href={url} target="_blank" rel="noreferrer" onClick={markOpened} className="inline-flex items-center gap-1 font-bold underline" data-testid={`link-view-${item.id}`}>
                Open file <ExternalLink className="h-4 w-4" />
              </a>
            )}
            {shown.contentUrl && (
              <a href={shown.contentUrl} target="_blank" rel="noreferrer" onClick={markOpened} className="inline-flex items-center gap-1 font-bold underline">
                Open {shown.contentType} link <ExternalLink className="h-4 w-4" />
              </a>
            )}
          </div>
          </div>
          {canEdit && <LibraryVersionsManager item={item} />}
          {isFo && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border-2 border-foreground/60 bg-secondary/40 p-3">
              {acked ? (
                <span className="inline-flex items-center gap-2 font-bold">
                  <CheckCircle2 className="h-5 w-5 text-primary" /> You acknowledged this {ago(item.acknowledgedAt!)}
                </span>
              ) : (
                <>
                  <span className="text-sm">{ready ? "Done reading? Confirm below." : `${nextHint} to unlock Acknowledge.`}</span>
                  <Btn variant="accent" onClick={doAck} disabled={!ready || ack.isPending} testId={`button-ack-library-${item.id}`}>
                    <CheckCircle2 className="h-5 w-5" /> {ack.isPending ? "Saving..." : "I have read this"}
                  </Btn>
                </>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function FolderGroup({ name, items, forceOpen, canManage, onRemove, onAdd }: { name: string; items: LibraryItem[]; forceOpen: boolean; canManage: boolean; onRemove: (i: LibraryItem) => void; onAdd?: () => void }) {
  const [open, setOpen] = useState(false);
  const shown = open || forceOpen;
  const size = items.reduce((s, i) => s + (i.fileSize ?? 0), 0);
  return (
    <div className="rounded-xl border-2 border-foreground/60 bg-secondary/40">
      <div className="flex items-center gap-2 pr-3">
        <button className="flex min-h-14 min-w-0 flex-1 items-center gap-3 pl-4 text-left" onClick={() => setOpen(!open)} data-testid={`button-folder-${name}`}>
          {shown ? <FolderOpen className="h-6 w-6 shrink-0 text-primary" /> : <Folder className="h-6 w-6 shrink-0 text-primary" />}
          <div className="min-w-0 flex-1">
            <div className="truncate font-bold">{name.split("/").join(" / ")}</div>
            <div className="text-sm text-muted-foreground">{items.length} file{items.length === 1 ? "" : "s"}{size ? ` · ${fmtBytes(size)}` : ""}</div>
          </div>
        </button>
        {canManage && onAdd && (
          <Btn variant="outline" className="min-h-10 shrink-0 px-3 text-sm" onClick={onAdd} testId={`button-add-to-folder-${name}`}>
            <Plus className="h-4 w-4" /> <span className="hidden sm:inline">Add files</span><span className="sm:hidden">Add</span>
          </Btn>
        )}
        <button onClick={() => setOpen(!open)} className="grid h-10 w-8 shrink-0 place-items-center" aria-label={shown ? "Close folder" : "Open folder"}>
          <ChevronRight className={cn("h-5 w-5 transition-transform", shown && "rotate-90")} />
        </button>
      </div>
      {shown && (
        <div className="space-y-2 px-3 pb-3">
          {items.map((i) => <ItemRow key={i.id} item={i} canManage={canManage} onRemove={onRemove} />)}
        </div>
      )}
    </div>
  );
}

/** onlySupervisor: show only supervisor-only items (the Supervisor page). */
export function LibraryBrowser({ canManage = false, onAddToFolder, onlySupervisor = false }: { canManage?: boolean; onAddToFolder?: (topic: string, folder: string, supervisorOnly: boolean) => void; onlySupervisor?: boolean }) {
  const [search, setSearch] = useState("");
  const [deb, setDeb] = useState("");
  const [topic, setTopic] = useState<string | undefined>();
  const [removing, setRemoving] = useState<LibraryItem | null>(null);
  const [onlyTodo, setOnlyTodo] = useState(false);
  const { user } = useSession();
  const isFo = user?.role === "fo";
  const del = useDeleteLibraryItem();
  const refresh = useRefreshAll();
  const { toast } = useToast();
  useEffect(() => {
    const t = setTimeout(() => setDeb(search), 300);
    return () => clearTimeout(t);
  }, [search]);
  const params = { search: deb || undefined, topic };
  const items = useListLibraryItems(params, {
    query: {
      queryKey: getListLibraryItemsQueryKey(params),
      // Check back while slides/Word files are still being turned into pages.
      refetchInterval: (q) => (q.state.data?.some((i) => i.previewStatus === "pending") ? 5000 : false),
    },
  });
  const topics = useListLibraryTopics();

  // topic -> { loose items, folder -> items }
  const grouped = useMemo(() => {
    const m = new Map<string, { loose: LibraryItem[]; folders: Map<string, LibraryItem[]> }>();
    for (const i of items.data ?? []) {
      if (isFo && onlyTodo && i.acknowledgedAt) continue;
      if (onlySupervisor && !i.supervisorOnly) continue;
      const g = m.get(i.topic) ?? { loose: [] as LibraryItem[], folders: new Map<string, LibraryItem[]>() };
      if (i.folder) g.folders.set(i.folder, [...(g.folders.get(i.folder) ?? []), i]);
      else g.loose.push(i);
      m.set(i.topic, g);
    }
    return [...m.entries()].map(([t, g]) => ({ topic: t, loose: g.loose, folders: [...g.folders.entries()].sort(([a], [b]) => a.localeCompare(b)) }));
  }, [items.data, isFo, onlyTodo, onlySupervisor]);
  const todoCount = (items.data ?? []).filter((i) => !i.acknowledgedAt).length;

  const confirmRemove = () => {
    if (!removing) return;
    const it = removing;
    del.mutate(
      { itemId: it.id },
      {
        onSuccess: () => { refresh(); toast({ title: `Removed "${it.title}"` }); setRemoving(null); },
        onError: (er) => { toast({ title: "Could not remove", description: errMsg(er), variant: "destructive" }); setRemoving(null); },
      },
    );
  };

  return (
    <div>
      <div className="relative mb-3">
        <Search className="absolute left-3.5 top-1/2 h-5 w-5 -translate-y-1/2" />
        <input className={cn(inputCls, "pl-11")} placeholder="Search guides, files, folders..." value={search} onChange={(e) => setSearch(e.target.value)} data-testid="input-search-library" />
      </div>
      <div className="mb-5 flex gap-2 overflow-x-auto pb-1">
        <button onClick={() => setTopic(undefined)} className={cn("min-h-10 shrink-0 rounded-full border-2 border-foreground px-4 font-bold", !topic ? "bg-foreground text-background" : "bg-card")} data-testid="button-topic-all">All</button>
        {topics.data?.map((t) => (
          <button key={t.topic} onClick={() => setTopic(t.topic)} className={cn("min-h-10 shrink-0 rounded-full border-2 border-foreground px-4 font-bold", topic === t.topic ? "bg-foreground text-background" : "bg-card")} data-testid={`button-topic-${t.topic}`}>
            {t.topic} <span className="font-mono text-xs opacity-70">{t.count}</span>
          </button>
        ))}
      </div>
      {isFo && items.data && (
        <div className={cn("mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border-2 border-foreground p-3", todoCount ? "bg-accent/30" : "bg-secondary")} data-testid="banner-library-todo">
          <span className="font-bold">
            {todoCount ? `${todoCount} item${todoCount === 1 ? "" : "s"} to read and acknowledge` : "All caught up. You have acknowledged everything here."}
          </span>
          {todoCount > 0 && (
            <button onClick={() => setOnlyTodo(!onlyTodo)} className={cn("min-h-10 rounded-full border-2 border-foreground px-4 text-sm font-bold", onlyTodo ? "bg-foreground text-background" : "bg-card")} data-testid="button-only-todo">
              {onlyTodo ? "Show everything" : "Show only these"}
            </button>
          )}
        </div>
      )}
      {items.isLoading && <LoadingList />}
      {items.isError && <ErrorState error={items.error} onRetry={() => items.refetch()} />}
      {onlySupervisor && items.data && items.data.length > 0 && grouped.length === 0 && <EmptyState icon={BookOpen} title="No supervisor documents yet" body="Trainers and admins add them on the Library page with “Supervisors only” ticked." />}
      {items.data?.length === 0 && <EmptyState icon={BookOpen} title="Nothing matches" body="Try a different word or topic." />}
      <div className="space-y-6">
        {grouped.map((g) => (
          <section key={g.topic}>
            <h2 className="mb-2 font-mono text-xs font-bold uppercase tracking-[0.2em]">{g.topic}</h2>
            <div className="space-y-2">
              {g.folders.map(([name, list]) => (
                <FolderGroup key={name} name={name} items={list} forceOpen={!!deb} canManage={canManage} onRemove={setRemoving} onAdd={onAddToFolder && (() => onAddToFolder(g.topic, name, list.every((i) => i.supervisorOnly)))} />
              ))}
              {g.loose.map((i) => <ItemRow key={i.id} item={i} canManage={canManage} onRemove={setRemoving} />)}
            </div>
          </section>
        ))}
      </div>

      <AlertDialog open={!!removing} onOpenChange={(b) => !b && setRemoving(null)}>
        <AlertDialogContent className="border-2 border-foreground">
          <AlertDialogHeader>
            <AlertDialogTitle>Remove "{removing?.title}"?</AlertDialogTitle>
            <AlertDialogDescription>It will disappear from the library for everyone.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel data-testid="button-cancel-remove-library">Keep</AlertDialogCancel>
            <AlertDialogAction onClick={confirmRemove} className="bg-destructive text-destructive-foreground" data-testid="button-confirm-remove-library">Remove</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
