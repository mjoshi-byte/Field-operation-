import { ShareLink } from "@/components/share-link";
import { useState } from "react";
import { Award, BookPlus, Eye, FileQuestion, Languages, Megaphone, Paperclip, Plus, Printer, Users } from "lucide-react";
import {
  useListUsers, type Audience,
  useListUpdates, useGetUpdateStats, useCreateUpdate, useListQuizzes, useCreateQuiz, useCreateLibraryItem, useListCertificates,
  type QuizQuestionInput, type Certificate, type LibraryItem,
} from "@workspace/api-client-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useSession, useRefreshAll } from "@/lib/session";
import { useToast } from "@/hooks/use-toast";
import { errMsg, fmtDate } from "@/lib/fmt";
import { cn } from "@/lib/utils";
import { Btn, EmptyState, ErrorState, Field, LoadingList, PageTitle, Pill, Stagger, StaggerItem, inputCls } from "@/components/bits";
import { CertificateView } from "@/components/certificate";
import { LibraryBrowser } from "@/components/library-browser";
import { LibraryUpload } from "@/components/library-upload";
import { LibraryFolderPicker } from "@/components/library-folder-picker";
import { LibraryAttachField } from "@/components/library-picker";
import { QuestionBuilder, blankQ, validQs } from "@/components/question-builder";
import { QuizImport } from "@/components/quiz-import";
import { VersionsDialog, VersionsEditor, draftsToInput, validDrafts, type VersionDraft } from "@/components/versions-editor";
import { languageLabel } from "@/lib/language";
import { PublishPreview } from "@/components/publish-preview";
import { ALL_FOS, AudiencePicker, SentTo, isEmptyAudience, publishLabel, recipientsOf } from "@/components/audience-picker";
import { UpdateRecipientsDialog } from "@/components/update-recipients";

function LangBadges({ codes }: { codes: string[] }) {
  if (!codes.length) return null;
  return <span className="notranslate font-mono text-xs font-bold uppercase text-muted-foreground" translate="no">EN · {codes.map(languageLabel).join(" · ")}</span>;
}

const TYPES = ["document", "pdf", "slides", "video", "image"] as const;
type CType = (typeof TYPES)[number];
function Funnel({ label, n, of, cls }: { label: string; n: number; of: number; cls: string }) {
  return (
    <div>
      <div className="flex justify-between text-xs font-bold uppercase"><span>{label}</span><span className="font-mono">{n}</span></div>
      <div className="mt-1 h-2.5 overflow-hidden rounded-full bg-foreground/10"><div className={cn("h-full rounded-full", cls)} style={{ width: `${of ? (n / of) * 100 : 0}%` }} /></div>
    </div>
  );
}

export function StaffUpdates() {
  const { userId, user } = useSession();
  const canSup = user?.role === "admin" || user?.role === "trainer";
  const list = useListUpdates();
  const stats = useGetUpdateStats();
  const create = useCreateUpdate();
  const refresh = useRefreshAll();
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ title: "", description: "", body: "", contentType: "document" as CType, contentUrl: "", passMark: "70", allowRetake: true });
  const [qs, setQs] = useState<QuizQuestionInput[]>([blankQ()]);
  const [drafts, setDrafts] = useState<VersionDraft[]>([]);
  const [attached, setAttached] = useState<LibraryItem[]>([]);
  const [audience, setAudience] = useState<Audience>(ALL_FOS);
  const people = useListUsers();
  const reach = recipientsOf(audience, people.data ?? []).length;
  const [langsFor, setLangsFor] = useState<{ id: number; title: string } | null>(null);
  const [whoFor, setWhoFor] = useState<{ id: number; title: string; deadline?: string } | null>(null);
  const [preview, setPreview] = useState(false);
  const publish = (e: React.FormEvent) => {
    e.preventDefault();
    if (!f.title.trim() || !validQs(qs)) { toast({ title: "Fill in the title and every question and option", variant: "destructive" }); return; }
    const problem = validDrafts(drafts, "update", qs);
    if (problem) { toast({ title: problem, variant: "destructive" }); return; }
    if (isEmptyAudience(audience) || (!audience.all && !reach)) { toast({ title: "Pick at least one FO, IC or city that has FOs", variant: "destructive" }); return; }
    setPreview(true);
  };
  const doPublish = () => {
    create.mutate(
      { data: { title: f.title.trim(), description: f.description, body: f.body, contentType: f.contentType, contentUrl: f.contentUrl || undefined, passMark: Number(f.passMark), allowRetake: f.allowRetake, questions: qs, versions: draftsToInput(drafts, "update"), libraryItemIds: attached.map((i) => i.id), audience, actorId: userId } },
      { onSuccess: () => { refresh(); setPreview(false); setOpen(false); setQs([blankQ()]); setDrafts([]); setAttached([]); setAudience(ALL_FOS); setF({ title: "", description: "", body: "", contentType: "document", contentUrl: "", passMark: "70", allowRetake: true }); toast({ title: "Update published", description: audience.all ? "Every FO has 72 hours." : `${reach} FO${reach === 1 ? "" : "s"} have 72 hours.` }); }, onError: (er) => toast({ title: "Could not publish", description: errMsg(er), variant: "destructive" }) },
    );
  };
  return (
    <div>
      <PageTitle kicker="Updates" title="Field process updates" action={<Btn variant="accent" onClick={() => setOpen(true)} testId="button-publish-update"><Megaphone className="h-5 w-5" /> Publish update</Btn>} />
      {(list.isLoading || stats.isLoading) && <LoadingList />}
      {list.isError && <ErrorState error={list.error} onRetry={() => list.refetch()} />}
      {list.data?.length === 0 && <EmptyState icon={Megaphone} title="No updates yet" body="Publish one to notify all FOs or the ones you choose." />}
      <Stagger className="grid gap-4 md:grid-cols-2">
        {list.data?.map((u) => {
          const s = stats.data?.find((x) => x.updateId === u.id);
          return (
            <StaggerItem key={u.id}>
              <div className="logcard p-5" data-testid={`card-update-${u.id}`}>
                <div className="font-mono text-xs font-bold uppercase text-muted-foreground">{fmtDate(u.publishedAt)} · {u.publishedByName} · {u.contentType}</div>
                <div className="mt-1 text-xl font-bold">{u.title}</div>
                <p className="text-muted-foreground">{u.description}</p>
                {!!u.attachments?.length && (
                  <ul className="mt-2 space-y-0.5 text-sm" data-testid={`attachments-update-${u.id}`}>
                    {u.attachments.map((a) => (
                      <li key={a.itemId} className={cn("flex items-center gap-1.5", !a.item && "text-muted-foreground")}>
                        <Paperclip className="h-3.5 w-3.5 shrink-0" />
                        <span className={cn("truncate", !a.item && "line-through")}>{a.title}</span>
                        {!a.item && <span className="shrink-0">(removed from Library)</span>}
                      </li>
                    ))}
                  </ul>
                )}
                <SentTo audience={u.audience} recipientIds={u.recipientIds} testId={`sent-to-update-${u.id}`} />
                <div className="mt-2 flex flex-wrap items-center gap-3">
                  <LangBadges codes={u.versions?.map((v) => v.language) ?? []} />
                  {(!u.audience?.supervisors || canSup) && <button type="button" onClick={() => setLangsFor({ id: u.id, title: u.title })} className="inline-flex min-h-9 items-center gap-1 text-sm font-bold underline" data-testid={`button-languages-update-${u.id}`}>
                    <Languages className="h-4 w-4" /> Languages
                  </button>}
                </div>
                <p className="mt-2 text-sm text-muted-foreground">Share this update and quiz. FOs must read and acknowledge the update first.</p>
                <ShareLink kind="updates" id={u.id} />
                {s && (
                  <div className="mt-4 space-y-2">
                    <Funnel label="Assigned" n={s.assigned} of={s.assigned} cls="bg-primary" />
                    <Funnel label="Opened" n={s.opened} of={s.assigned} cls="bg-info" />
                    <Funnel label="Acknowledged" n={s.acknowledged} of={s.assigned} cls="bg-accent" />
                    <Funnel label="Passed" n={s.passed} of={s.assigned} cls="bg-ok" />
                    <div className="flex gap-2 pt-1">
                      <Pill className="border-destructive bg-destructive text-destructive-foreground">{s.failed} failed</Pill>
                      <Pill className="border-foreground bg-card">{s.overdue} overdue</Pill>
                    </div>
                  </div>
                )}
                <Btn variant="accent" className="mt-4 w-full" onClick={() => setWhoFor({ id: u.id, title: u.title, deadline: u.deadline ?? undefined })} testId={`button-who-did-update-${u.id}`}>
                  <Users className="h-5 w-5" /> See who did it · city-wise
                </Btn>
              </div>
            </StaggerItem>
          );
        })}
      </Stagger>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[92dvh] overflow-y-auto border-2 border-foreground bg-background sm:max-w-2xl">
          <DialogHeader><DialogTitle className="font-display text-2xl">Publish update</DialogTitle></DialogHeader>
          <form onSubmit={publish} className="space-y-4">
            <Field label="Title"><input className={inputCls} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} data-testid="input-update-title" /></Field>
            <Field label="Short description"><input className={inputCls} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} data-testid="input-update-description" /></Field>
            <Field label="Body"><textarea className={cn(inputCls, "min-h-32")} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} data-testid="input-update-body" /></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Content type"><select className={inputCls} value={f.contentType} onChange={(e) => setF({ ...f, contentType: e.target.value as CType })} data-testid="select-update-type">{TYPES.map((t) => <option key={t} value={t}>{t}</option>)}</select></Field>
              <Field label="Pass mark %"><input type="number" min={0} max={100} className={inputCls} value={f.passMark} onChange={(e) => setF({ ...f, passMark: e.target.value })} data-testid="input-update-passmark" /></Field>
            </div>
            <div><span className="mb-1.5 block text-sm font-bold uppercase tracking-wide">Library files (optional)</span><LibraryAttachField value={attached} onChange={setAttached} /></div>
            <Field label="Content link (optional)"><input className={inputCls} value={f.contentUrl} onChange={(e) => setF({ ...f, contentUrl: e.target.value })} data-testid="input-update-url" /></Field>
            <label className="flex items-center gap-3 font-bold"><input type="checkbox" className="h-6 w-6 accent-[hsl(var(--primary))]" checked={f.allowRetake} onChange={(e) => setF({ ...f, allowRetake: e.target.checked })} data-testid="checkbox-update-retake" /> Allow retake</label>
            <div className="space-y-3 border-t-2 border-dashed pt-4"><h3 className="font-display text-lg font-bold">Quiz questions</h3><QuizImport current={qs} onImport={setQs} prefix="update-" /><QuestionBuilder qs={qs} setQs={setQs} /></div>
            <div className="border-t-2 border-dashed pt-4"><h3 className="mb-3 font-display text-lg font-bold">Other languages (optional)</h3><VersionsEditor mode="update" drafts={drafts} setDrafts={setDrafts} englishQuestions={qs} /></div>
            <div className="border-t-2 border-dashed pt-4"><AudiencePicker value={audience} onChange={setAudience} /></div>
            <Btn type="submit" variant="accent" size="lg" className="w-full" testId="button-submit-update"><Eye className="h-5 w-5" /> Preview before publishing</Btn>
          </form>
        </DialogContent>
      </Dialog>
      <PublishPreview
        open={preview}
        onOpenChange={setPreview}
        content={{ kind: "update", title: f.title.trim(), description: f.description, body: f.body, contentType: f.contentType, contentUrl: f.contentUrl, passMark: Number(f.passMark), questions: qs, drafts, attached }}
        onPublish={doPublish}
        publishing={create.isPending}
        publishLabel={publishLabel(audience, reach)}
      />
      {whoFor && <UpdateRecipientsDialog updateId={whoFor.id} title={whoFor.title} deadline={whoFor.deadline} onClose={() => setWhoFor(null)} />}
      {langsFor && <VersionsDialog kind="update" id={langsFor.id} title={langsFor.title} open onOpenChange={(o) => !o && setLangsFor(null)} />}
    </div>
  );
}

export function StaffQuizzes() {
  const { userId, user } = useSession();
  const canSup = user?.role === "admin" || user?.role === "trainer";
  const list = useListQuizzes();
  const create = useCreateQuiz();
  const refresh = useRefreshAll();
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ title: "", description: "", passMark: "70", allowRetake: true });
  const [qs, setQs] = useState<QuizQuestionInput[]>([blankQ()]);
  const [drafts, setDrafts] = useState<VersionDraft[]>([]);
  const [audience, setAudience] = useState<Audience>(ALL_FOS);
  const people = useListUsers();
  const reach = recipientsOf(audience, people.data ?? []).length;
  const [langsFor, setLangsFor] = useState<{ id: number; title: string } | null>(null);
  const [preview, setPreview] = useState(false);
  const quizzes = (list.data ?? []).filter((q) => q.kind === "standalone");
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!f.title.trim() || !validQs(qs)) { toast({ title: "Fill in the title and every question and option", variant: "destructive" }); return; }
    const problem = validDrafts(drafts, "quiz", qs);
    if (problem) { toast({ title: problem, variant: "destructive" }); return; }
    if (isEmptyAudience(audience) || (!audience.all && !reach)) { toast({ title: audience.supervisors ? "There are no supervisors on People yet" : audience.stage ? "No FOs are in that stage right now" : "Pick at least one FO, IC or city that has FOs", variant: "destructive" }); return; }
    setPreview(true);
  };
  const doCreate = () => {
    create.mutate(
      { data: { title: f.title.trim(), description: f.description || undefined, passMark: Number(f.passMark), allowRetake: f.allowRetake, questions: qs, versions: draftsToInput(drafts, "quiz"), audience, actorId: userId } },
      { onSuccess: () => { refresh(); setPreview(false); setOpen(false); setQs([blankQ()]); setDrafts([]); setAudience(ALL_FOS); setF({ title: "", description: "", passMark: "70", allowRetake: true }); toast({ title: "Quiz created", description: audience.all ? "Sent to every FO." : audience.supervisors ? `Sent to ${reach} supervisor${reach === 1 ? "" : "s"}.` : `Sent to ${reach} FO${reach === 1 ? "" : "s"}.` }); }, onError: (er) => toast({ title: "Could not create", description: errMsg(er), variant: "destructive" }) },
    );
  };
  return (
    <div>
      <PageTitle kicker="Quizzes" title="Standalone quizzes" action={<Btn variant="accent" onClick={() => setOpen(true)} testId="button-create-quiz"><Plus className="h-5 w-5" /> Create quiz</Btn>} />
      {list.isLoading && <LoadingList />}
      {list.isError && <ErrorState error={list.error} onRetry={() => list.refetch()} />}
      {list.data && quizzes.length === 0 && <EmptyState icon={FileQuestion} title="No standalone quizzes" body="Create one to check knowledge across the team." />}
      <Stagger className="grid gap-3 md:grid-cols-2">
        {quizzes.map((q) => (
          <StaggerItem key={q.id}>
            <div className="logcard p-4" data-testid={`card-quiz-${q.id}`}>
              <div className="text-lg font-bold">{q.title}</div>
              {q.description && <p className="text-muted-foreground">{q.description}</p>}
              <div className="mt-2 flex flex-wrap gap-2 text-sm"><Pill className="border-foreground bg-card">{q.questionCount} questions</Pill><Pill className="border-foreground bg-accent">Pass {q.passMark}%</Pill><span className="text-muted-foreground">Created {fmtDate(q.createdAt)}</span></div>
              <ShareLink kind={q.audience?.supervisors ? "supervisor-quizzes" : "quizzes"} id={q.id} />
              <SentTo audience={q.audience} recipientIds={q.recipientIds} testId={`sent-to-quiz-${q.id}`} />
              <div className="mt-2 flex flex-wrap items-center gap-3">
                <LangBadges codes={q.languages ?? []} />
                {(!q.audience?.supervisors || canSup) && <button type="button" onClick={() => setLangsFor({ id: q.id, title: q.title })} className="inline-flex min-h-9 items-center gap-1 text-sm font-bold underline" data-testid={`button-languages-quiz-${q.id}`}>
                  <Languages className="h-4 w-4" /> Languages
                </button>}
              </div>
            </div>
          </StaggerItem>
        ))}
      </Stagger>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[92dvh] overflow-y-auto border-2 border-foreground bg-background sm:max-w-2xl">
          <DialogHeader><DialogTitle className="font-display text-2xl">Create quiz</DialogTitle></DialogHeader>
          <form onSubmit={submit} className="space-y-4">
            <Field label="Title"><input className={inputCls} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} data-testid="input-quiz-title" /></Field>
            <Field label="Description"><input className={inputCls} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} data-testid="input-quiz-description" /></Field>
            <div className="grid grid-cols-2 items-end gap-3">
              <Field label="Pass mark %"><input type="number" min={0} max={100} className={inputCls} value={f.passMark} onChange={(e) => setF({ ...f, passMark: e.target.value })} data-testid="input-quiz-passmark" /></Field>
              <label className="flex min-h-12 items-center gap-3 font-bold"><input type="checkbox" className="h-6 w-6" checked={f.allowRetake} onChange={(e) => setF({ ...f, allowRetake: e.target.checked })} data-testid="checkbox-quiz-retake" /> Allow retake</label>
            </div>
            <div className="space-y-3 border-t-2 border-dashed pt-4"><h3 className="font-display text-lg font-bold">Questions</h3><QuizImport current={qs} onImport={setQs} /><QuestionBuilder qs={qs} setQs={setQs} /></div>
            <div className="border-t-2 border-dashed pt-4"><h3 className="mb-3 font-display text-lg font-bold">Other languages (optional)</h3><VersionsEditor mode="quiz" drafts={drafts} setDrafts={setDrafts} englishQuestions={qs} /></div>
            <div className="border-t-2 border-dashed pt-4"><AudiencePicker value={audience} onChange={setAudience} allowStage allowSupervisors={canSup} /></div>
            <Btn type="submit" variant="accent" size="lg" className="w-full" testId="button-submit-quiz-create"><Eye className="h-5 w-5" /> Preview before publishing</Btn>
          </form>
        </DialogContent>
      </Dialog>
      <PublishPreview
        open={preview}
        onOpenChange={setPreview}
        content={{ kind: "quiz", title: f.title.trim(), description: f.description, passMark: Number(f.passMark), questions: qs, drafts }}
        onPublish={doCreate}
        publishing={create.isPending}
        publishLabel={publishLabel(audience, reach)}
      />
      {langsFor && <VersionsDialog kind="quiz" id={langsFor.id} title={langsFor.title} open onOpenChange={(o) => !o && setLangsFor(null)} />}
    </div>
  );
}

export function StaffLibrary() {
  const { userId } = useSession();
  const create = useCreateLibraryItem();
  const refresh = useRefreshAll();
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<"upload" | "folder" | "write">("upload");
  const [addTo, setAddTo] = useState<{ topic: string; folder: string; supervisorOnly: boolean } | null>(null);
  const [f, setF] = useState({ title: "", topic: "", contentType: "document" as CType, body: "", contentUrl: "" });
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!f.title.trim() || !f.topic.trim()) { toast({ title: "Title and topic are required", variant: "destructive" }); return; }
    create.mutate(
      { data: { title: f.title.trim(), topic: f.topic.trim(), contentType: f.contentType, body: f.body, contentUrl: f.contentUrl || undefined, actorId: userId } },
      { onSuccess: () => { refresh(); setOpen(false); setF({ title: "", topic: "", contentType: "document", body: "", contentUrl: "" }); toast({ title: "Added to library" }); }, onError: (er) => toast({ title: "Could not add", description: errMsg(er), variant: "destructive" }) },
    );
  };
  return (
    <div>
      <PageTitle kicker="Library" title="Reference library" action={<Btn variant="accent" onClick={() => setOpen(true)} testId="button-add-library"><BookPlus className="h-5 w-5" /> Add to library</Btn>} />
      <LibraryBrowser canManage onAddToFolder={(topic, folder, supervisorOnly) => setAddTo({ topic, folder, supervisorOnly })} />
      <Dialog open={!!addTo} onOpenChange={(b) => !b && setAddTo(null)}>
        <DialogContent className="max-h-[92dvh] overflow-y-auto border-2 border-foreground bg-background sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="font-display text-2xl">Add files to this folder</DialogTitle>
            <p className="text-sm text-muted-foreground">{addTo?.supervisorOnly ? "Supervisors-only folder: FOs won't see the new files." : "New files join the folder. FOs get an email and must acknowledge them."}</p>
          </DialogHeader>
          {addTo && <LibraryUpload key={`${addTo.topic}/${addTo.folder}`} target={addTo} onDone={() => setAddTo(null)} />}
        </DialogContent>
      </Dialog>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[92dvh] overflow-y-auto border-2 border-foreground bg-background sm:max-w-lg">
          <DialogHeader><DialogTitle className="font-display text-2xl">Add to library</DialogTitle></DialogHeader>
          <div className="grid grid-cols-3 gap-1 rounded-xl border-2 border-foreground bg-card p-1">
            {([["upload", "Upload files / folders"], ["folder", "Add to a folder"], ["write", "Write a guide"]] as const).map(([k, label]) => (
              <button key={k} type="button" onClick={() => setMode(k)} className={cn("min-h-11 rounded-lg px-2 text-sm font-bold", mode === k ? "bg-foreground text-background" : "hover:bg-foreground/5")} data-testid={`tab-library-${k}`}>{label}</button>
            ))}
          </div>
          {mode === "upload" ? <LibraryUpload onDone={() => setOpen(false)} /> : mode === "folder" ? <LibraryFolderPicker onDone={() => setOpen(false)} /> : (
          <form onSubmit={submit} className="space-y-4">
            <Field label="Title"><input className={inputCls} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} data-testid="input-lib-title" /></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Topic"><input className={inputCls} value={f.topic} onChange={(e) => setF({ ...f, topic: e.target.value })} data-testid="input-lib-topic" /></Field>
              <Field label="Type"><select className={inputCls} value={f.contentType} onChange={(e) => setF({ ...f, contentType: e.target.value as CType })} data-testid="select-lib-type">{TYPES.map((t) => <option key={t} value={t}>{t}</option>)}</select></Field>
            </div>
            <Field label="Body"><textarea className={cn(inputCls, "min-h-32")} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} data-testid="input-lib-body" /></Field>
            <Field label="Link (optional)"><input className={inputCls} value={f.contentUrl} onChange={(e) => setF({ ...f, contentUrl: e.target.value })} data-testid="input-lib-url" /></Field>
            <Btn type="submit" variant="accent" size="lg" className="w-full" disabled={create.isPending} testId="button-submit-library">{create.isPending ? "Saving..." : "Add to library"}</Btn>
          </form>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

export function StaffCertificates() {
  const list = useListCertificates();
  const [sel, setSel] = useState<Certificate | null>(null);
  return (
    <div>
      <PageTitle kicker="Certificates" title="Issued certificates" />
      {list.isLoading && <LoadingList />}
      {list.isError && <ErrorState error={list.error} onRetry={() => list.refetch()} />}
      {list.data?.length === 0 && <EmptyState icon={Award} title="None issued yet" body="Certificates appear here when FOs pass the final OJT quiz." />}
      <Stagger className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {list.data?.map((c) => (
          <StaggerItem key={c.id}>
            <button onClick={() => setSel(c)} className="logcard press w-full p-4 text-left" data-testid={`card-cert-${c.id}`}>
              <div className="flex items-start justify-between gap-2">
                <div><div className="text-lg font-bold">{c.userName}</div><div className="text-sm text-muted-foreground">{c.city}</div></div>
                <Award className="h-7 w-7 text-ok" />
              </div>
              <div className="mt-3 flex flex-wrap gap-2"><Pill className="border-foreground bg-card font-mono normal-case">{c.certificateNumber}</Pill><Pill className="border-ok bg-ok text-ok-foreground">{Math.round(c.quizScore)}%</Pill></div>
              <div className="mt-2 text-sm text-muted-foreground">Issued {fmtDate(c.issuedAt)}</div>
            </button>
          </StaggerItem>
        ))}
      </Stagger>
      <Dialog open={!!sel} onOpenChange={(o) => !o && setSel(null)}>
        <DialogContent className="max-w-5xl border-2 border-foreground bg-background p-4 sm:max-w-5xl">
          <DialogHeader><DialogTitle className="font-display">Certificate · {sel?.userName}</DialogTitle></DialogHeader>
          {sel && <CertificateView cert={sel} />}
          <Btn variant="accent" onClick={() => window.print()} testId="button-print-cert"><Printer className="h-4 w-4" /> Print / Save as PDF</Btn>
        </DialogContent>
      </Dialog>
    </div>
  );
}
