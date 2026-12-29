import { useState } from "react";
import { Languages, Plus, Trash2 } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { requestUploadUrl, useAddLibraryVersion, useDeleteLibraryItem, type LibraryItem, type VersionLanguage } from "@workspace/api-client-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { errMsg } from "@/lib/fmt";
import { cn } from "@/lib/utils";
import { VERSION_LANGUAGES, languageLabel } from "@/lib/language";
import { Btn, Field, inputCls } from "@/components/bits";
import { putWithProgress } from "@/components/library-upload";
import { fmtBytes } from "@/components/library-browser";

const MAX_BYTES = 500 * 1024 * 1024;

/** Staff: list, add and remove the other-language versions of one Library item. */
export function LibraryVersionsManager({ item }: { item: LibraryItem }) {
  const versions = item.versions ?? [];
  const [open, setOpen] = useState(false);
  const del = useDeleteLibraryItem();
  const qc = useQueryClient();
  const { toast } = useToast();
  const refresh = () => qc.invalidateQueries({ queryKey: ["/api/library"] });

  const remove = (id: number, label: string) => {
    if (!window.confirm(`Remove the ${label} version?`)) return;
    del.mutate({ itemId: id }, {
      onSuccess: () => { void refresh(); toast({ title: `Removed the ${label} version` }); },
      onError: (er) => toast({ title: "Could not remove", description: errMsg(er), variant: "destructive" }),
    });
  };

  return (
    <div className="rounded-xl border-2 border-dashed border-foreground/40 p-3" data-testid={`versions-library-${item.id}`}>
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-sm font-bold"><Languages className="h-4 w-4" /> Language versions</span>
        <Btn variant="outline" onClick={() => setOpen(true)} testId={`button-add-version-${item.id}`}><Plus className="h-4 w-4" /> Add language</Btn>
      </div>
      {versions.length === 0 ? (
        <p className="text-sm text-muted-foreground">English only. Add a Hindi, Kannada, Telugu or Marathi version so FOs can read it in their language.</p>
      ) : (
        <ul className="space-y-1.5">
          {versions.map((v) => (
            <li key={v.id} className="flex items-center gap-2 text-sm">
              <span className="notranslate w-20 shrink-0 font-bold" translate="no">{languageLabel(v.language)}</span>
              <span className="min-w-0 flex-1 truncate" translate="no">
                {v.title}{v.fileName ? ` · ${v.fileName} · ${fmtBytes(v.fileSize)}` : ""}
                {v.previewStatus === "pending" && " · preparing pages"}
                {v.previewStatus === "failed" && " · can't show inside the app"}
              </span>
              <button onClick={() => remove(v.id, languageLabel(v.language))} className="grid h-9 w-9 shrink-0 place-items-center rounded-lg text-destructive hover:bg-destructive/10" aria-label={`Remove ${v.language} version`} data-testid={`button-remove-version-${v.id}`}>
                <Trash2 className="h-4 w-4" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <AddVersionDialog item={item} open={open} onOpenChange={setOpen} onSaved={() => void refresh()} />
    </div>
  );
}

function AddVersionDialog({ item, open, onOpenChange, onSaved }: { item: LibraryItem; open: boolean; onOpenChange: (o: boolean) => void; onSaved: () => void }) {
  const taken = new Set(item.versions?.map((v) => v.language));
  const firstFree = VERSION_LANGUAGES.find((l) => !taken.has(l.code))?.code ?? "hi";
  const [lang, setLang] = useState<VersionLanguage>(firstFree as VersionLanguage);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [link, setLink] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const add = useAddLibraryVersion();
  const { toast } = useToast();
  const needsFile = !!item.filePath;

  const reset = () => { setTitle(""); setBody(""); setLink(""); setFile(null); setProgress(null); };
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) { toast({ title: "Add a title in this language", variant: "destructive" }); return; }
    if (!file && !body.trim() && !link.trim()) { toast({ title: needsFile ? "Pick the file in this language" : "Add the text in this language", variant: "destructive" }); return; }
    if (file?.size === 0) { toast({ title: "Select a non-empty file", variant: "destructive" }); return; }
    if (file && file.size > MAX_BYTES) { toast({ title: "File is over 500 MB", variant: "destructive" }); return; }
    try {
      let uploaded;
      if (file) {
        const contentType = file.type || "application/octet-stream";
        setProgress(0);
        const { uploadURL, objectPath } = await requestUploadUrl({ name: file.name, size: file.size, contentType });
        await putWithProgress(uploadURL, file, setProgress);
        uploaded = { fileName: file.name, filePath: objectPath, fileSize: file.size, mimeType: contentType };
      }
      await add.mutateAsync({ itemId: item.id, data: { language: lang, title: title.trim(), body, contentUrl: link.trim() || undefined, file: uploaded } });
      toast({ title: `${languageLabel(lang)} version added`, description: taken.has(lang) ? "It replaced the earlier one." : undefined });
      reset();
      onSaved();
      onOpenChange(false);
    } catch (er) {
      setProgress(null);
      toast({ title: "Could not add the version", description: errMsg(er), variant: "destructive" });
    }
  };
  const busy = add.isPending || (progress !== null && progress < 1);

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!busy) onOpenChange(o); }}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto border-2 border-foreground bg-background sm:max-w-lg">
        <DialogHeader><DialogTitle className="font-display text-2xl">Add a language version</DialogTitle></DialogHeader>
        <p className="text-sm text-muted-foreground">For "{item.title}". FOs can switch to it; reading any version counts.</p>
        <form onSubmit={submit} className="space-y-4">
          <Field label="Language">
            <select className={cn(inputCls, "notranslate")} translate="no" value={lang} onChange={(e) => setLang(e.target.value as VersionLanguage)} data-testid="select-version-language">
              {VERSION_LANGUAGES.map((l) => <option key={l.code} value={l.code}>{l.label}{taken.has(l.code) ? " (replace)" : ""}</option>)}
            </select>
          </Field>
          <Field label="Title in this language"><input className={inputCls} value={title} onChange={(e) => setTitle(e.target.value)} data-testid="input-version-title" /></Field>
          <Field label={needsFile ? "File in this language" : "File (optional)"}>
            <input type="file" className={cn(inputCls, "py-2")} onChange={(e) => setFile(e.target.files?.[0] ?? null)} data-testid="input-version-file" />
          </Field>
          {progress !== null && (
            <div className="h-2.5 overflow-hidden rounded-full bg-foreground/10"><div className="h-full rounded-full bg-primary transition-all" style={{ width: `${Math.round(progress * 100)}%` }} /></div>
          )}
          <Field label={needsFile ? "Text (optional)" : "Text in this language"}>
            <textarea className={cn(inputCls, "min-h-28")} value={body} onChange={(e) => setBody(e.target.value)} data-testid="input-version-body" />
          </Field>
          <Field label="Link (optional)"><input className={inputCls} value={link} onChange={(e) => setLink(e.target.value)} data-testid="input-version-url" /></Field>
          <Btn type="submit" variant="accent" size="lg" className="w-full" disabled={busy} testId="button-submit-version">{busy ? "Saving..." : "Save version"}</Btn>
        </form>
      </DialogContent>
    </Dialog>
  );
}
