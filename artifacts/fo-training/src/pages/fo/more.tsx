import { useEffect, useRef, useState } from "react";
import { Link } from "wouter";
import { BookOpen, CheckCircle2, ChevronRight, ExternalLink, FileQuestion, Inbox, ShieldCheck, XCircle } from "lucide-react";
import {
  useListLibraryItems, getListLibraryItemsQueryKey, useListUpdates, getListUpdatesQueryKey, useGetUserUpdate, getGetUserUpdateQueryKey, useOpenUpdate, useAcknowledgeUpdate, useGetQuiz, getGetQuizQueryKey,
  useListQuizzes, getListQuizzesQueryKey, useListUserAttempts, getListUserAttemptsQueryKey,
  useGetOjtHistory, getGetOjtHistoryQueryKey,
} from "@workspace/api-client-react";
import { useSession, useRefreshAll } from "@/lib/session";
import { useToast } from "@/hooks/use-toast";
import { errMsg, fmtDate, fmtDateTime, ago } from "@/lib/fmt";
import { cn } from "@/lib/utils";
import { Btn, Countdown, EmptyState, ErrorState, LoadingList, PageTitle, Pill, SkeletonBlock, Stagger, StaggerItem, StatusPill, UPDATE_STATUS, inputCls } from "@/components/bits";
import { QuizRunner } from "@/components/quiz-runner";
import { ItemRow, LibraryBrowser } from "@/components/library-browser";
import { UpdateAttachments } from "@/components/update-attachments";
import { ContentLanguageToggle, langProps, useContentLanguage } from "@/components/content-language";

export function FoUpdates() {
  const { userId } = useSession();
  const q = useListUpdates({ userId }, { query: { queryKey: getListUpdatesQueryKey({ userId }) } });
  return (
    <div>
      <PageTitle kicker="Updates" title="What's changed in the field" sub="Read each update, acknowledge it, then take its short quiz. You have 72 hours." />
      {q.isLoading && <LoadingList />}
      {q.isError && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      {q.data?.length === 0 && <EmptyState icon={Inbox} title="No updates" body="When something changes in the field process, it lands here." />}
      <Stagger className="space-y-3">
        {q.data?.map((u) => (
          <StaggerItem key={u.id}>
            <Link href={`/fo/updates/${u.id}`} className="logcard press flex min-h-24 items-center gap-3 p-4" data-testid={`card-update-${u.id}`}>
              <div className="min-w-0 flex-1">
                <div className="mb-1.5 flex flex-wrap items-center gap-2">
                  <StatusPill map={UPDATE_STATUS} status={u.userStatus ?? "new"} testId={`status-update-${u.id}`} />
                  {u.userStatus !== "passed" && <Countdown deadline={u.deadline} />}
                  {u.bestScore != null && <span className="font-mono text-sm font-bold">{Math.round(u.bestScore)}%</span>}
                </div>
                <div className="text-lg font-bold leading-snug">{u.title}</div>
                <div className="line-clamp-1 text-muted-foreground">{u.description}</div>
              </div>
              <ChevronRight className="h-6 w-6 shrink-0" />
            </Link>
          </StaggerItem>
        ))}
      </Stagger>
    </div>
  );
}

function Unavailable({ section }: { section: 'updates' | 'library' }) {
  const { user } = useSession();
  return <div>
    <EmptyState icon={Inbox} title="Item unavailable" body="This item may have been removed or isn't available to your account." />
    <Link className="inline-flex min-h-11 items-center font-bold underline" href={`/${user?.role === 'fo' ? 'fo' : 'staff'}/${section}`}>Back to {section === 'library' ? 'Library' : 'updates'}</Link>
  </div>;
}

export function LibraryDetail({ id }: { id: number }) {
  const { user, userId } = useSession();
  // The server returns visible parent items, including all folders and their translations.
  const q = useListLibraryItems(undefined, { query: {
    queryKey: [...getListLibraryItemsQueryKey(), 'reader', userId, user?.role, id],
    gcTime: 0,
    refetchInterval: query => {
      const item = query.state.data?.find(i => i.id === id);
      return item?.previewStatus === 'pending' || item?.versions?.some(v => v.previewStatus === 'pending') ? 5000 : false;
    },
  } });
  if (q.isLoading) return <LoadingList rows={2} />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const item = q.data?.find(i => i.id === id);
  if (!item) return <Unavailable section="library" />;
  return <div>
    <Link href={user?.role === 'fo' ? '/fo/library' : '/staff/library'} className="mb-3 inline-flex min-h-11 items-center font-bold hover:underline">&larr; All Library items</Link>
    <div className="mb-2 break-words text-sm font-bold text-muted-foreground">{[item.topic, item.folder].filter(Boolean).join(' / ')}</div>
    <ItemRow key={item.id} item={item} defaultOpen canManage={false} />
  </div>;
}

export function FoUpdateDetail({ id }: { id: number }) {
  const { userId, user } = useSession();
  const isFo = user?.role === 'fo';
  const reader = useGetUserUpdate(userId, id, { query: { enabled: isFo, retry: false, gcTime: 0, queryKey: getGetUserUpdateQueryKey(userId, id) } });
  // Staff already have access through their management list. Preview without creating receipts.
  const preview = useListUpdates(undefined, { query: { enabled: !isFo, gcTime: 0, queryKey: [...getListUpdatesQueryKey(), 'preview', userId, id] } });
  const q = isFo ? reader : preview;
  const open = useOpenUpdate();
  const ack = useAcknowledgeUpdate();
  const refresh = useRefreshAll();
  const { toast } = useToast();
  const opened = useRef(false);
  const [retake, setRetake] = useState(false);
  const u = q.isError ? undefined : isFo ? reader.data : preview.data?.find(post => post.id === id);
  const status = u?.userStatus ?? "new";
  const showQuiz = status === "acknowledged" || retake;
  const [lang, setLang] = useContentLanguage(u?.versions?.map((v) => v.language) ?? []);
  const quiz = useGetQuiz(u?.quizId ?? 0, { query: { enabled: !!u?.quizId && (showQuiz || status === "failed"), queryKey: getGetQuizQueryKey(u?.quizId ?? 0) } });

  useEffect(() => {
    if (isFo && u && status === "new" && !opened.current) {
      opened.current = true;
      open.mutate({ updateId: id, data: { userId } }, { onSuccess: () => refresh() });
    }
  }, [isFo, u, status, id, userId, open, refresh]);

  if (q.isLoading) return <LoadingList rows={3} />;
  if (q.isError && ![403, 404].includes((q.error as { status?: number }).status ?? 0)) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  if (!u) return <Unavailable section="updates" />;
  // The version being read; status, deadline and quiz stay with the one update.
  const shown = (lang !== "en" && u.versions?.find((v) => v.language === lang)) || u;

  const doAck = () =>
    ack.mutate(
      { updateId: id, data: { userId } },
      { onSuccess: () => { refresh(); toast({ title: "Acknowledged", description: "Quiz starting now." }); }, onError: (e) => toast({ title: "Could not acknowledge", description: errMsg(e), variant: "destructive" }) },
    );

  return (
    <div>
      <Link href={isFo ? "/fo/updates" : "/staff/updates"} className="mb-3 inline-flex min-h-11 items-center font-bold hover:underline">&larr; All updates</Link>
      <ContentLanguageToggle available={u.versions?.map((v) => v.language) ?? []} value={lang} onChange={setLang} className="mb-3" testId="toggle-update-language" />
      <div {...langProps(lang)}>
        <PageTitle kicker={`Published ${fmtDate(u.publishedAt)} by ${u.publishedByName}`} title={shown.title} sub={shown.description} />
      </div>
      {isFo && <div className="mb-5 flex flex-wrap gap-2"><StatusPill map={UPDATE_STATUS} status={status} testId="status-update" />{status !== "passed" && <Countdown deadline={u.deadline} />}</div>}

      {!showQuiz && (
        <article className="logcard ruled mb-5 p-5" data-testid="text-update-body">
          <div className="mb-3 font-mono text-xs font-bold uppercase tracking-widest text-muted-foreground">{u.contentType}</div>
          <div {...langProps(lang)} className="whitespace-pre-wrap text-[18px] leading-8">{shown.body}</div>
          {u.contentUrl && (
            <a href={u.contentUrl} target="_blank" rel="noreferrer" className="mt-4 inline-flex min-h-12 items-center gap-2 rounded-xl border-2 border-foreground bg-accent px-4 font-bold" data-testid="link-content">
              Open {u.contentType} <ExternalLink className="h-4 w-4" />
            </a>
          )}
        </article>
      )}
      {!showQuiz && <UpdateAttachments attachments={u.attachments ?? []} onAcked={() => q.refetch()} />}

      {isFo && (status === "new" || status === "opened") && (
        <div className="logcard bg-secondary p-5">
          <p className="mb-3 text-lg">Read the whole update. When you understand it, acknowledge — the quiz starts right away.</p>
          <Btn size="lg" variant="accent" className="w-full" disabled={status !== "opened" || ack.isPending} onClick={doAck} testId="button-acknowledge">
            <ShieldCheck className="h-5 w-5" /> {ack.isPending ? "Saving..." : "I've read and understood this"}
          </Btn>
        </div>
      )}

      {showQuiz && (quiz.isLoading ? <SkeletonBlock className="h-72" /> : quiz.isError ? <ErrorState error={quiz.error} onRetry={() => quiz.refetch()} /> : quiz.data ? <QuizRunner quiz={quiz.data} userId={userId} startLanguage={lang} retrying={status === "failed"} /> : null)}

      {!showQuiz && (status === "passed" || status === "failed") && (
        <div className={cn("rounded-2xl border-2 border-foreground p-5 shadow-[4px_4px_0_hsl(var(--foreground))]", status === "passed" ? "bg-ok text-ok-foreground" : "bg-destructive text-destructive-foreground")}>
          <div className="flex items-center gap-2 font-display text-2xl font-extrabold">
            {status === "passed" ? <CheckCircle2 className="h-7 w-7" /> : <XCircle className="h-7 w-7" />} Quiz {status} {u.bestScore != null && `· ${Math.round(u.bestScore)}%`}
          </div>
          {status === "failed" && quiz.data?.allowRetake && (
            <div className="mt-4">
              <p>You can submit another attempt five minutes after your last submission.</p>
              <Btn variant="outline" className="mt-4" onClick={() => setRetake(true)} testId="button-retake-update">Retake quiz</Btn>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function FoQuizzes() {
  const { userId } = useSession();
  const q = useListQuizzes({ userId }, { query: { queryKey: getListQuizzesQueryKey({ userId }) } });
  const list = (q.data ?? []).filter((x) => x.kind === "standalone");
  return (
    <div>
      <PageTitle kicker="Quizzes" title="Check what you know" />
      {q.isLoading && <LoadingList />}
      {q.isError && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      {q.data && list.length === 0 && <EmptyState icon={FileQuestion} title="No quizzes right now" body="Your trainer will post quizzes here." />}
      <Stagger className="space-y-3">
        {list.map((z) => (
          <StaggerItem key={z.id}>
            <Link href={`/fo/quizzes/${z.id}`} className="logcard press flex min-h-24 items-center gap-3 p-4" data-testid={`card-quiz-${z.id}`}>
              <div className="min-w-0 flex-1">
                <div className="mb-1.5 flex flex-wrap items-center gap-2">
                  {z.passed ? <Pill className="border-ok bg-ok text-ok-foreground">Passed</Pill> : (z.attemptCount ?? 0) > 0 ? <Pill className="border-destructive bg-destructive text-destructive-foreground">Not passed</Pill> : <Pill className="border-foreground bg-accent">To do</Pill>}
                  {!z.passed && <Countdown deadline={z.deadline} />}
                </div>
                <div className="text-lg font-bold">{z.title}</div>
                <div className="text-sm text-muted-foreground">{z.questionCount} questions · pass {z.passMark}%{z.bestScore != null ? ` · best ${Math.round(z.bestScore)}%` : ""}</div>
              </div>
              <ChevronRight className="h-6 w-6" />
            </Link>
          </StaggerItem>
        ))}
      </Stagger>
    </div>
  );
}

export function FoLibrary() {
  return (
    <div>
      <PageTitle kicker="Library" title="Field reference" sub="Guides you can come back to anytime." />
      <LibraryBrowser />
    </div>
  );
}

export function AttemptsList({ userId }: { userId: number }) {
  const q = useListUserAttempts(userId, { query: { enabled: userId > 0, queryKey: getListUserAttemptsQueryKey(userId) } });
  if (q.isLoading) return <LoadingList rows={2} />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  if (!q.data?.length) return <EmptyState icon={FileQuestion} title="No quiz attempts yet" />;
  return (
    <div className="space-y-2">
      {q.data.map((a) => (
        <div key={a.id} className="flex items-center gap-3 rounded-xl border-2 border-foreground/70 bg-card p-3" data-testid={`row-attempt-${a.id}`}>
          <div className={cn("grid h-12 w-14 place-items-center rounded-lg font-mono font-bold", a.passed ? "bg-ok text-ok-foreground" : "bg-destructive text-destructive-foreground")}>{Math.round(a.score)}%</div>
          <div className="min-w-0 flex-1">
            <div className="truncate font-bold">{a.quizTitle}</div>
            <div className="text-sm text-muted-foreground">{a.kind === "ojt_final" ? "Final OJT" : a.kind} · {fmtDateTime(a.createdAt)}</div>
          </div>
        </div>
      ))}
    </div>
  );
}

export function OjtTimeline({ userId }: { userId: number }) {
  const q = useGetOjtHistory(userId, { query: { enabled: userId > 0, queryKey: getGetOjtHistoryQueryKey(userId) } });
  if (q.isLoading) return <LoadingList rows={2} />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  if (!q.data?.length) return <EmptyState icon={BookOpen} title="No OJT events yet" />;
  const tone = { submitted: "bg-info", approved: "bg-ok", needs_redo: "bg-destructive", restarted: "bg-accent" } as const;
  const label = { submitted: "Day {n} submitted", approved: "Day {n} scored and approved", needs_redo: "Day {n} sent back", restarted: "OJT restarted from Day 1" } as const;
  return (
    <ol className="relative ml-2 border-l-2 border-foreground/30">
      {q.data.map((e) => (
        <li key={e.id} className="mb-4 ml-5" data-testid={`event-${e.id}`}>
          <span className={cn("absolute -left-[9px] mt-1.5 h-4 w-4 rounded-full border-2 border-foreground", tone[e.action])} />
          <div className="font-bold">{label[e.action].replace("{n}", String(e.dayNumber))}</div>
          <div className="text-sm text-muted-foreground">{e.actorName} · {fmtDateTime(e.createdAt)}</div>
          {e.comment && <div className="mt-1 rounded-lg bg-secondary p-2 text-[15px]">"{e.comment}"</div>}
        </li>
      ))}
    </ol>
  );
}

export function FoHistory() {
  const { userId } = useSession();
  return (
    <div>
      <PageTitle kicker="Logbook" title="Your history" />
      <div className="grid gap-8 md:grid-cols-2">
        <section><h2 className="mb-3 font-display text-xl font-bold">Quiz attempts</h2><AttemptsList userId={userId} /></section>
        <section><h2 className="mb-3 font-display text-xl font-bold">OJT timeline</h2><OjtTimeline userId={userId} /></section>
      </div>
    </div>
  );
}
