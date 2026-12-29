import { putWithProgress } from "@/lib/put-with-progress";
import { useRef, useState } from "react";
import { CheckCircle2, File as FileIcon, FolderOpen, FolderPlus, FolderUp, Loader2, Lock, Upload, X, XCircle } from "lucide-react";
import { requestUploadUrl, createLibraryUploads, useListLibraryTopics, type LibraryUploadFile } from "@workspace/api-client-react";
import { useToast } from "@/hooks/use-toast";
import { useRefreshAll, useSession } from "@/lib/session";
import { errMsg, errStatus } from "@/lib/fmt";
import { cn } from "@/lib/utils";
import { Btn, Field, inputCls } from "@/components/bits";
import { fmtBytes } from "@/components/library-browser";

type Status = "waiting" | "uploading" | "done" | "failed";
type Entry = { key: string; file: File; folder: string; status: Status; progress: number; error?: string; objectPath?: string };

const MAX_BYTES = 500 * 1024 * 1024;
const PARALLEL = 4;
const SKIP = new Set([".DS_Store", "Thumbs.db", "desktop.ini"]);

function folderOf(file: File) {
  const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath ?? "";
  const parts = rel.split("/");
  return parts.length > 1 ? parts.slice(0, -1).join("/") : "";
}

export { putWithProgress };

type Picked = { file: File; folder: string };

// Read a dropped file or folder (including subfolders) into a flat list.
async function walk(entry: FileSystemEntry, parent: string, out: Picked[]): Promise<void> {
  if (entry.isFile) {
    const file = await new Promise<File>((res, rej) => (entry as FileSystemFileEntry).file(res, rej));
    out.push({ file, folder: parent });
    return;
  }
  const dir = entry as FileSystemDirectoryEntry;
  const path = parent ? `${parent}/${dir.name}` : dir.name;
  const reader = dir.createReader();
  // readEntries returns results in chunks; keep reading until empty.
  for (;;) {
    const batch = await new Promise<FileSystemEntry[]>((res, rej) => reader.readEntries(res, rej));
    if (!batch.length) break;
    for (const child of batch) await walk(child, path, out);
  }
}

/** `target` adds files to an existing folder: topic and folder are fixed, picked sub-folders go inside it. */
export function LibraryUpload({ onDone, target, hideTargetFields = false }: { onDone: () => void; target?: { topic: string; folder: string; supervisorOnly?: boolean }; hideTargetFields?: boolean }) {
  const [topic, setTopic] = useState(target?.topic ?? "");
  const { user } = useSession();
  // Supervisors-only files: FOs never see them. Trainers and admins only; files added to a folder follow that folder.
  const canSup = user?.role === "admin" || user?.role === "trainer";
  const [supOnly, setSupOnly] = useState(!!target?.supervisorOnly);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [busy, setBusy] = useState(false);
  const filesRef = useRef<HTMLInputElement>(null);
  const folderRef = useRef<HTMLInputElement>(null);
  const topics = useListLibraryTopics();
  const refresh = useRefreshAll();
  const { toast } = useToast();

  const [dragOver, setDragOver] = useState(false);
  const add = (list: FileList | null) => {
    if (!list?.length) return;
    addPicked(Array.from(list).map((file) => ({ file, folder: folderOf(file) })));
  };
  const onDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    if (busy) return;
    const roots = Array.from(e.dataTransfer.items ?? [])
      .map((it) => (it.kind === "file" ? it.webkitGetAsEntry?.() : null))
      .filter((x): x is FileSystemEntry => !!x);
    if (!roots.length) { add(e.dataTransfer.files); return; }
    const picked: Picked[] = [];
    for (const r of roots) await walk(r, "", picked);
    addPicked(picked);
  };
  const addPicked = (list: Picked[]) => {
    if (!list.length) return;
    const tooBig: string[] = [];
    const next: Entry[] = [];
    for (const { file, folder: picked } of list) {
      const folder = target ? [target.folder, picked].filter(Boolean).join("/") : picked;
      if (SKIP.has(file.name) || file.name.startsWith("._")) continue;
      if (file.size > MAX_BYTES) { tooBig.push(file.name); continue; }
      next.push({ key: `${folder}/${file.name}/${file.size}/${file.lastModified}`, file, folder, status: "waiting", progress: 0 });
    }
    setEntries((prev) => {
      const seen = new Set(prev.map((e) => e.key));
      return [...prev, ...next.filter((e) => !seen.has(e.key))];
    });
    if (tooBig.length) toast({ title: `${tooBig.length} file${tooBig.length === 1 ? " is" : "s are"} over 500 MB and were skipped`, description: tooBig.slice(0, 3).join(", "), variant: "destructive" });
  };

  const patch = (key: string, p: Partial<Entry>) => setEntries((prev) => prev.map((e) => (e.key === key ? { ...e, ...p } : e)));

  const uploadOne = async (e: Entry): Promise<LibraryUploadFile | null> => {
    patch(e.key, { status: "uploading", progress: 0, error: undefined });
    try {
      const contentType = e.file.type || "application/octet-stream";
      let objectPath = e.objectPath;
      if (!objectPath) {
        const target = await requestUploadUrl({ name: e.file.name, size: e.file.size, contentType });
        await putWithProgress(target.uploadURL, e.file, (p) => patch(e.key, { progress: p }));
        objectPath = target.objectPath;
      }
      patch(e.key, { status: "done", progress: 1, objectPath });
      return { fileName: e.file.name, filePath: objectPath, fileSize: e.file.size, mimeType: contentType, folder: e.folder || undefined };
    } catch (er) {
      patch(e.key, { status: "failed", error: errMsg(er) });
      return null;
    }
  };

  const start = async () => {
    if (!topic.trim()) { toast({ title: "Pick a topic first", variant: "destructive" }); return; }
    const todo = entries.filter((e) => e.status !== "done");
    if (!todo.length) return;
    if (todo.some(e => !e.file.size)) { toast({ title: "Remove empty files before uploading", variant: "destructive" }); return; }
    setBusy(true);
    let published = 0;
    try {
      // Register each group before issuing more URLs, so large folders do not
      // exhaust outstanding transfer slots. Retry held transfers first.
      todo.sort((a, b) => Number(!!b.objectPath) - Number(!!a.objectPath));
      for (let start = 0; start < todo.length; start += 20) {
        const group = todo.slice(start, start + 20);
        const files: LibraryUploadFile[] = [];
        let i = 0;
        await Promise.all(Array.from({ length: Math.min(PARALLEL, group.length) }, async () => {
          while (i < group.length) {
            const file = await uploadOne(group[i++]);
            if (file) files.push(file);
          }
        }));
        if (!files.length) break;
        try {
          await createLibraryUploads({ topic: topic.trim(), supervisorOnly: supOnly || undefined, files });
          published += files.length;
        } catch (er) {
          // A capacity preflight rejects before consuming any transfers.
          const held = errStatus(er) === 429;
          const unconfirmed = new Set(files.map(f => f.filePath));
          setEntries(prev => prev.map(e => e.objectPath && unconfirmed.has(e.objectPath)
            ? { ...e, status: "failed", objectPath: held ? e.objectPath : undefined,
                error: held ? errMsg(er) : "Not confirmed. Check the Library before retrying." } : e));
          toast({ title: held ? "Waiting for preview capacity" : "Some files could not be confirmed", description: errMsg(er), variant: "destructive" });
          return;
        }
      }
      const remaining = todo.length - published;
      toast({ title: published ? `Added ${published} file${published === 1 ? "" : "s"} to the library` : "Nothing uploaded",
        description: remaining ? `${remaining} files not added. Check the file messages and retry.` : undefined,
        variant: remaining ? "destructive" : undefined });
      if (!remaining) onDone();
    } finally {
      refresh();
      setBusy(false);
      setEntries(prev => prev.filter(e => e.status !== "done"));
    }
  };

  const totalSize = entries.reduce((s, e) => s + e.file.size, 0);
  const folders = [...new Set(entries.map((e) => e.folder.split("/")[0]).filter(Boolean))];
  const lockedCls = "flex min-h-12 items-center gap-2 rounded-xl border-2 border-input bg-muted px-3 font-bold";

  return (
    <div className="space-y-4">
      {target ? (hideTargetFields ? null : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Topic"><div className={lockedCls} data-testid="text-upload-topic-locked">{target.topic}<Lock className="ml-auto h-4 w-4 opacity-50" /></div></Field>
          <Field label="Folder"><div className={lockedCls} data-testid="text-upload-folder-locked"><FolderOpen className="h-4 w-4 shrink-0" /><span className="truncate">{target.folder.split("/").join(" / ")}</span><Lock className="ml-auto h-4 w-4 shrink-0 opacity-50" /></div></Field>
        </div>
      )) : (
      <Field label="Topic" hint="All files go under this topic. Folders keep their structure.">
        <input className={inputCls} list="library-topics" value={topic} onChange={(e) => setTopic(e.target.value)} placeholder="e.g. Safety" data-testid="input-upload-topic" />
        <datalist id="library-topics">{topics.data?.map((t) => <option key={t.topic} value={t.topic} />)}</datalist>
      </Field>
      )}
      {!target && canSup && (
        <label className="flex min-h-12 items-center gap-3 rounded-xl border-2 border-foreground/40 bg-card px-3 font-bold" data-testid="label-supervisor-only">
          <input type="checkbox" className="h-6 w-6" checked={supOnly} onChange={(e) => setSupOnly(e.target.checked)} data-testid="checkbox-supervisor-only" />
          <span>Supervisors only <span className="block text-sm font-normal text-muted-foreground">FOs won't see these files and get no email.</span></span>
        </label>
      )}

      <div
        onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
        onDragLeave={() => setDragOver(false)}
        onDrop={onDrop}
        className={cn("space-y-3 rounded-xl border-2 border-dashed p-4 text-center transition-colors", dragOver ? "border-foreground bg-foreground/5" : "border-foreground/40")}
        data-testid="dropzone-upload"
      >
        <p className="font-bold">{target ? "Drag files here" : "Drag files or folders here"}</p>
        <p className="text-sm text-muted-foreground">PDFs, documents, slides, images, videos — any file from this device</p>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Btn variant="outline" size="lg" onClick={() => filesRef.current?.click()} disabled={busy} testId="button-choose-files"><Upload className="h-5 w-5" /> Upload from device</Btn>
          <Btn variant="outline" size="lg" onClick={() => folderRef.current?.click()} disabled={busy} testId="button-choose-folder"><FolderUp className="h-5 w-5" /> {target ? "Add a sub-folder" : "Upload folders"}</Btn>
        </div>
      </div>
      <input ref={filesRef} type="file" multiple hidden onChange={(e) => { add(e.target.files); e.target.value = ""; }} data-testid="input-files" />
      <input ref={folderRef} type="file" multiple hidden {...({ webkitdirectory: "", directory: "" } as object)} onChange={(e) => { add(e.target.files); e.target.value = ""; }} data-testid="input-folder" />
      <p className="text-sm text-muted-foreground">Select many files at once (hold Ctrl or Shift, or tap several on a phone). Click again to add more files or folders before uploading. Files are saved in batches of 20, up to 500 MB per file.</p>

      {entries.length > 0 && (
        <div className="rounded-xl border-2 border-foreground/60">
          <div className="flex items-center justify-between border-b-2 border-foreground/20 px-3 py-2 text-sm">
            <span className="font-bold" data-testid="text-upload-count">{entries.length} file{entries.length === 1 ? "" : "s"} · {fmtBytes(totalSize)}{folders.length ? ` · ${folders.length} folder${folders.length === 1 ? "" : "s"}` : ""}</span>
            {!busy && <button className="font-bold underline" onClick={() => setEntries([])} data-testid="button-clear-uploads">Clear</button>}
          </div>
          <ul className="max-h-72 divide-y divide-foreground/10 overflow-y-auto">
            {entries.map((e) => (
              <li key={e.key} className="flex items-center gap-2 px-3 py-2">
                {e.status === "done" ? <CheckCircle2 className="h-4 w-4 shrink-0 text-ok" /> : e.status === "failed" ? <XCircle className="h-4 w-4 shrink-0 text-destructive" /> : e.status === "uploading" ? <Loader2 className="h-4 w-4 shrink-0 animate-spin" /> : <FileIcon className="h-4 w-4 shrink-0 opacity-60" />}
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-bold">{e.file.name}</div>
                  <div className="truncate text-xs text-muted-foreground">{e.folder ? `${e.folder} · ` : ""}{fmtBytes(e.file.size)}{e.error ? ` · ${e.error}` : ""}</div>
                  {e.status === "uploading" && <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-foreground/10"><div className="h-full bg-accent transition-[width]" style={{ width: `${Math.round(e.progress * 100)}%` }} /></div>}
                </div>
                {!busy && e.status !== "done" && (
                  <button onClick={() => setEntries((p) => p.filter((x) => x.key !== e.key))} className="grid h-8 w-8 place-items-center rounded-lg hover:bg-foreground/5" aria-label={`Remove ${e.file.name}`}><X className="h-4 w-4" /></button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      <Btn variant="accent" size="lg" className={cn("w-full")} disabled={busy || !entries.some((e) => e.status !== "done")} onClick={start} testId="button-start-upload">
        {busy ? <><Loader2 className="h-5 w-5 animate-spin" /> Uploading...</> : entries.some((e) => e.status === "failed") ? "Retry failed uploads" : target ? <><FolderPlus className="h-5 w-5" /> {`Add ${entries.length || ""} file${entries.length === 1 ? "" : "s"} to ${target.folder.split("/").pop() || target.topic}`}</> : `Upload ${entries.length || ""} to library`}
      </Btn>
    </div>
  );
}
