import { useDayEvidence } from "@/components/ojt-evidence";
import { TrainerLine, TrainerSelect } from "@/components/ojt-trainer";
import { useDailyAttendance } from "../attendance";
import { useMemo, useState } from "react";
import { Link, useParams } from "wouter";
import { ArrowRight, Award, Download, ClipboardCheck, PauseCircle, PlayCircle, RotateCcw, Trophy, UserPlus, Users, X, Check, Factory, GraduationCap } from "lucide-react";
import {
  getGetOjtOverviewQueryKey, useGetOjtOverview, useGetProductionOverview, useGetReviewQueue, useGetOjtLeaderboard, useListActivity, useGetOjtProgress, getGetOjtProgressQueryKey, useReviewOjtDay,
  useCreateUser, useUpdateUser, useListUsers, useGetUser, getGetUserQueryKey, useSetUserStage, useHoldUser, useReleaseUser, useGetUserCertificate, getGetUserCertificateQueryKey,
  type Language, type ReviewQueueItem, type Stage,
} from "@workspace/api-client-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useSession, useRefreshAll } from "@/lib/session";
import { useToast } from "@/hooks/use-toast";
import { ago, errMsg, fmtDate, fmtDateTime, LANG, ROLE } from "@/lib/fmt";
import { cn } from "@/lib/utils";
import { Avatar, Btn, DAY_STATUS, EmptyState, ErrorState, Field, FO_STATUS, LoadingList, PageTitle, Pill, SkeletonBlock, Stagger, StaggerItem, Stat, StatusPill, inputCls } from "@/components/bits";
import { CityInput } from "@/components/city-input";
import { GoogleConnectionCard } from "@/components/google-connection-card";
import { Checklist } from "@/components/checklist";
import { CertificateView } from "@/components/certificate";
import { DayStrip } from "@/pages/fo/ojt";
import { downloadCsv, sheetSafe } from "@/lib/sheet-file";
import { format } from "date-fns";
import { AttemptsList, OjtTimeline } from "@/pages/fo/more";
import { Scorecard, ResultPill, pct } from "@/components/scorecard";
import { DayScoreLine, ScoreSheet, scoreTotals } from "@/components/score-sheet";

type OverviewTab = "ojt" | "production";

export function StaffOverview() {
  const { user } = useSession();
  const ov = useGetOjtOverview();
  const act = useListActivity();
  const [tab, setTabState] = useState<OverviewTab>(() => (new URLSearchParams(window.location.search).get("tab") === "production" ? "production" : "ojt"));
  const setTab = (t: OverviewTab) => {
    setTabState(t);
    const url = new URL(window.location.href);
    url.searchParams.set("tab", t);
    window.history.replaceState(null, "", url);
  };
  const o = ov.data;
  const tabs: { key: OverviewTab; label: string; icon: typeof Users; count?: number }[] = [
    { key: "ojt", label: "OJT", icon: GraduationCap, count: o?.inOjt },
    { key: "production", label: "Production", icon: Factory, count: o?.inProduction },
  ];
  return (
    <div>
      <PageTitle kicker={`${user?.name} · ${user?.role}`} title="Field training, at a glance" />
      {/* Only the app owner sees the Google card (user's request); the server enforces the same rule. */}
      {user?.role === "admin" && user.email?.toLowerCase() === "mjoshi@ailabs.instawork.com" && <GoogleConnectionCard isAdmin />}
      <div className="mb-5 grid grid-cols-2 gap-2 sm:max-w-md" role="tablist">
        {tabs.map((t) => (
          <button key={t.key} role="tab" aria-selected={tab === t.key} onClick={() => setTab(t.key)} data-testid={`tab-overview-${t.key}`}
            className={cn("flex min-h-14 items-center justify-between gap-2 rounded-xl border-2 border-foreground px-4 py-2 text-left font-bold", tab === t.key ? "bg-foreground text-background shadow-[3px_3px_0_hsl(var(--accent))]" : "bg-card hover:bg-accent/15")}>
            <span className="flex items-center gap-2"><t.icon className="h-5 w-5 shrink-0" /> {t.label}</span>
            {t.count != null && <span className="font-mono text-2xl font-extrabold leading-none">{t.count}</span>}
          </button>
        ))}
      </div>
      {tab === "ojt" ? <OjtOverviewTab /> : <ProductionOverviewTab />}
      <section className="mt-6">
        <h2 className="mb-3 font-display text-xl font-bold">Recent activity</h2>
        {act.isLoading && <LoadingList rows={3} />}
        {act.isError && <ErrorState error={act.error} onRetry={() => act.refetch()} />}
        {act.data?.length === 0 && <EmptyState icon={Users} title="Quiet so far" />}
        <div className="divide-y-2 divide-dashed divide-border rounded-xl border-2 border-foreground bg-card">
          {act.data?.slice(0, 12).map((a) => (
            <div key={a.id} className="flex items-start gap-3 p-3" data-testid={`row-activity-${a.id}`}>
              <span className="mt-1 h-2.5 w-2.5 shrink-0 rounded-full bg-accent ring-2 ring-foreground" />
              <div className="flex-1"><b>{a.actorName}</b> {a.summary}</div>
              <span className="shrink-0 font-mono text-xs text-muted-foreground">{ago(a.createdAt)}</span>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

function AttachmentCounts({ photoCount, videoCount }: ReviewQueueItem) {
  return (
    <div className="text-xs font-medium tabular-nums">
      {photoCount} {photoCount === 1 ? "photo" : "photos"} · {videoCount} {videoCount === 1 ? "video" : "videos"}
    </div>
  );
}

function OjtOverviewTab() {
  const ov = useGetOjtOverview();
  const queue = useGetReviewQueue();
  const lb = useGetOjtLeaderboard();
  const o = ov.data;
  return (
    <div data-testid="panel-overview-ojt">
      {ov.isLoading && <div className="grid grid-cols-2 gap-3 md:grid-cols-3">{Array.from({ length: 8 }).map((_, i) => <SkeletonBlock key={i} className="h-24" />)}</div>}
      {ov.isError && <ErrorState error={ov.error} onRetry={() => ov.refetch()} />}
      {o && (
        <Stagger className="grid grid-cols-2 gap-3 md:grid-cols-3">
          <StaggerItem><Stat label="In OJT" value={o.inOjt} tone="primary" testId="stat-in-ojt" /></StaggerItem>
          <StaggerItem><Stat label="Waiting review" value={o.waitingReview} tone="accent" testId="stat-waiting" /></StaggerItem>
          <StaggerItem><Stat label="Sent back" value={o.sentBack} tone="danger" testId="stat-sent-back" /></StaggerItem>
          <StaggerItem><Stat label="OJT complete" value={o.ojtComplete} tone="info" testId="stat-complete" /></StaggerItem>
          <StaggerItem><Stat label="Certified" value={o.certified} tone="ok" testId="stat-certified" /></StaggerItem>
          <StaggerItem><Stat label="Retraining" value={o.retraining} testId="stat-retraining" /></StaggerItem>
          <StaggerItem><Stat label="Ready for Production" value={o.readyForProduction} tone="ok" testId="stat-ready-production" /></StaggerItem>
          <StaggerItem><Stat label="Moved to Production" value={o.movedToProduction} tone="primary" testId="stat-moved-production" /></StaggerItem>
        </Stagger>
      )}
      <div className="mt-8 grid gap-6 lg:grid-cols-[3fr_2fr]">
        <section className="logcard p-5">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="font-display text-xl font-bold">Review queue</h2>
            <Link href="/staff/reviews" className="inline-flex items-center gap-1 font-bold hover:underline" data-testid="link-all-reviews">All <ArrowRight className="h-4 w-4" /></Link>
          </div>
          {queue.isLoading && <LoadingList rows={3} />}
          {queue.isError && <ErrorState error={queue.error} onRetry={() => queue.refetch()} />}
          {queue.data?.length === 0 && <EmptyState icon={ClipboardCheck} title="Queue is clear" body="No days waiting for review." />}
          <div className="space-y-2">
            {queue.data?.slice(0, 5).map((r) => (
              <Link key={`${r.userId}-${r.dayNumber}`} href={`/staff/reviews?u=${r.userId}&d=${r.dayNumber}`} className="flex items-center gap-3 rounded-xl border-2 border-foreground/60 p-3 hover:border-foreground hover:bg-accent/15" data-testid={`row-queue-${r.userId}-${r.dayNumber}`}>
                <Avatar name={r.userName} />
                <div className="min-w-0 flex-1">
                  <div className="truncate font-bold">{r.userName} <span className="font-normal text-muted-foreground">· {r.city}</span></div>
                  <div className="text-sm">Day {r.dayNumber}: {r.dayTitle}</div>
                  <AttachmentCounts {...r} />
                </div>
                <span className="font-mono text-xs text-muted-foreground">{ago(r.submittedAt)}</span>
              </Link>
            ))}
          </div>
        </section>
        <section className="logcard p-5">
          <h2 className="mb-4 flex items-center gap-2 font-display text-xl font-bold"><Trophy className="h-5 w-5" /> OJT leaderboard</h2>
          {lb.isLoading && <LoadingList rows={3} />}
          {lb.isError && <ErrorState error={lb.error} onRetry={() => lb.refetch()} />}
          {lb.data?.length === 0 && <EmptyState icon={Trophy} title="No one ranked yet" />}
          <ol className="space-y-2">
            {lb.data?.slice(0, 8).map((e) => (
              <li key={e.userId}>
                <Link href={`/staff/fos/${e.userId}`} className="flex items-center gap-3 rounded-lg p-2 hover:bg-accent/15" data-testid={`row-leader-${e.userId}`}>
                  <span className={cn("grid h-9 w-9 place-items-center rounded-full border-2 border-foreground font-mono font-bold", e.rank === 1 ? "bg-accent" : "bg-card")}>{e.rank}</span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-bold">{e.name}</div>
                    <div className="text-xs text-muted-foreground">{e.city} · {e.redoCount} redos</div>
                  </div>
                  <div className="flex gap-0.5">{[1, 2, 3, 4, 5].map((n) => <span key={n} className={cn("h-4 w-2 rounded-sm", n <= e.approvedCount ? "bg-ok" : "bg-foreground/15")} />)}</div>
                  {e.certified && <Award className="h-5 w-5 text-ok" />}
                </Link>
              </li>
            ))}
          </ol>
        </section>
      </div>
    </div>
  );
}

function ProductionOverviewTab() {
  const pv = useGetProductionOverview();
  const p = pv.data;
  const [showAllQuizzes, setShowAllQuizzes] = useState(false);
  if (pv.isLoading) return <div className="grid grid-cols-2 gap-3 md:grid-cols-5">{Array.from({ length: 5 }).map((_, i) => <SkeletonBlock key={i} className="h-24" />)}</div>;
  if (pv.isError || !p) return <ErrorState error={pv.error} onRetry={() => pv.refetch()} />;
  const quizzes = showAllQuizzes ? p.quizzes : p.quizzes.slice(0, 6);
  return (
    <div data-testid="panel-overview-production">
      <Stagger className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <StaggerItem><Stat label="In production" value={p.inProduction} tone="primary" testId="stat-prod-in-production" /></StaggerItem>
        <StaggerItem><Stat label="On hold" value={p.onHold} tone="danger" testId="stat-prod-on-hold" /></StaggerItem>
        <StaggerItem><Stat label={`New updates (${p.newUpdateDays} days)`} value={p.newUpdates} tone="info" testId="stat-prod-new-updates" /></StaggerItem>
        <StaggerItem><Stat label="Updates acknowledged" value={p.updatesAcknowledged} tone="ok" testId="stat-prod-acked" /></StaggerItem>
        <StaggerItem><Stat label="Pending acknowledgement" value={p.updatesPendingAck} tone="accent" testId="stat-prod-pending-ack" /></StaggerItem>
      </Stagger>
      <p className="mt-2 text-sm text-muted-foreground">Acknowledgements count each update once per Production FO it was sent to.</p>

      <section className="mt-8">
        <h2 className="mb-3 flex items-center gap-2 font-display text-xl font-bold"><ClipboardCheck className="h-5 w-5" /> Quizzes</h2>
        {p.quizzes.length === 0 && <EmptyState icon={ClipboardCheck} title="No quizzes yet" body="Update quizzes and standalone quizzes will show here." />}
        <div className="grid gap-3 md:grid-cols-2">
          {quizzes.map((q) => (
            <div key={q.quizId} className="logcard p-4" data-testid={`card-prod-quiz-${q.quizId}`}>
              <div className="mb-3 flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="truncate font-bold" title={q.title}>{q.title}</div>
                  <div className="text-xs text-muted-foreground">{q.kind === "update" ? "Update quiz" : "Quiz"} · {fmtDate(q.createdAt)} · sent to {q.assigned} FO{q.assigned === 1 ? "" : "s"}</div>
                </div>
              </div>
              <div className="grid grid-cols-4 gap-2 text-center">
                {[
                  { label: "Attended", value: q.attended, cls: "bg-card" },
                  { label: "Pass", value: q.passed, cls: "bg-ok text-ok-foreground" },
                  { label: "Fail", value: q.failed, cls: "bg-destructive text-destructive-foreground" },
                  { label: "Pending", value: q.pending, cls: "bg-accent text-accent-foreground" },
                ].map((c) => (
                  <div key={c.label} className={cn("rounded-lg border-2 border-foreground px-1 py-2", c.cls)}>
                    <div className="font-mono text-2xl font-extrabold leading-none tabular-nums">{c.value}</div>
                    <div className="mt-1 text-[11px] font-bold uppercase tracking-wide">{c.label}</div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
        {p.quizzes.length > 6 && (
          <button className="mt-3 font-bold underline" onClick={() => setShowAllQuizzes(!showAllQuizzes)} data-testid="button-toggle-all-quizzes">
            {showAllQuizzes ? "Show fewer" : `Show all ${p.quizzes.length} quizzes`}
          </button>
        )}
      </section>

      <section className="logcard mt-8 p-5">
        <h2 className="mb-1 flex items-center gap-2 font-display text-xl font-bold"><Trophy className="h-5 w-5" /> Production leaderboard</h2>
        <p className="mb-4 text-sm text-muted-foreground">Ranked by quizzes passed, then updates acknowledged, then average score.</p>
        {p.leaderboard.length === 0 && <EmptyState icon={Trophy} title="No one in Production yet" />}
        <ol className="space-y-2">
          {p.leaderboard.slice(0, 10).map((e) => (
            <li key={e.userId}>
              <Link href={`/staff/fos/${e.userId}`} className="flex items-center gap-3 rounded-lg p-2 hover:bg-accent/15" data-testid={`row-prod-leader-${e.userId}`}>
                <span className={cn("grid h-9 w-9 shrink-0 place-items-center rounded-full border-2 border-foreground font-mono font-bold", e.rank === 1 ? "bg-accent" : "bg-card")}>{e.rank}</span>
                <div className="min-w-0 flex-1">
                  <div className="truncate font-bold">{e.name}</div>
                  <div className="text-xs text-muted-foreground">{e.city} · {e.updatesAcknowledged}/{e.updatesAssigned} updates acknowledged</div>
                </div>
                <div className="text-right">
                  <div className="font-mono font-bold">{e.quizzesPassed}/{e.quizzesAssigned} passed</div>
                  <div className="text-xs text-muted-foreground">{e.averageScore == null ? "No quiz yet" : `avg ${e.averageScore}%`}</div>
                </div>
              </Link>
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}

export function ReviewPanel({ userId, dayNumber, onDone }: { userId: number; dayNumber: number; onDone?: () => void }) {
  const { userId: actorId } = useSession();
  const prog = useGetOjtProgress(userId, { query: { enabled: userId > 0, queryKey: getGetOjtProgressQueryKey(userId) } });
  const review = useReviewOjtDay();
  const refresh = useRefreshAll();
  const { toast } = useToast();
  const [comment, setComment] = useState("");
  const [scores, setScores] = useState<Record<string, number>>({});
  const evidence = useDayEvidence(prog.data, dayNumber);
  const day = prog.data?.days.find((d) => d.dayNumber === dayNumber);
  if (prog.isLoading) return <SkeletonBlock className="h-80" />;
  if (prog.isError) return <ErrorState error={prog.error} onRetry={() => prog.refetch()} />;
  if (!day) return null;
  const decide = (decision: "approved" | "needs_redo") => {
    if (decision === "needs_redo" && !comment.trim()) {
      toast({ title: "Add a comment", description: "Tell the FO what to redo.", variant: "destructive" });
      return;
    }
    const t = scoreTotals(day.items, scores);
    if (decision === "approved" && t.scored < t.total) {
      toast({ title: "Score every sub-item", description: `${t.total - t.scored} still need a 0, 1 or 2.`, variant: "destructive" });
      return;
    }
    review.mutate(
      { userId, dayNumber, data: { actorId, decision, comment: comment.trim() || undefined, ...(decision === "approved" ? { scores } : {}) } },
      {
        onSuccess: () => {
          refresh(); setComment(""); setScores({});
          toast({
            title: decision === "approved" ? `Day ${dayNumber} scored ${pct(t.percent)} and approved` : `Day ${dayNumber} sent back`,
            description: decision === "approved" && dayNumber === 5 ? "All five days are scored. Check the scorecard for the result." : undefined,
          });
          onDone?.();
        },
        onError: (e) => toast({ title: "Review failed", description: errMsg(e), variant: "destructive" }),
      },
    );
  };
  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <StatusPill map={DAY_STATUS} status={day.status} />
        <span className="font-mono text-sm font-bold">{day.checked.length}/{day.totalChecks} ticked</span>
        <span className="text-sm text-muted-foreground">Send-backs {day.redoCount}/2</span>
        {day.submittedAt && <span className="text-sm text-muted-foreground">Submitted {fmtDateTime(day.submittedAt)}</span>}
      </div>
      {day.comment && <div className="mb-4 rounded-lg border-l-4 border-destructive bg-destructive/10 p-3">Previous comment: "{day.comment}"</div>}
      {day.status === "submitted" ? (
        <ScoreSheet evidence={evidence.render} items={day.items} checked={day.checked} scores={scores} onChange={setScores} />
      ) : day.scores ? (
        <>
          <div className="mb-3"><DayScoreLine items={day.items} scores={day.scores} /></div>
          <ScoreSheet evidence={evidence.render} items={day.items} checked={day.checked} scores={day.scores} />
        </>
      ) : (
        <Checklist evidence={evidence.render} items={day.items} checked={day.checked} editable={false} />
      )}
      {evidence.extra}
      {day.status === "submitted" && (
        <div className="sticky bottom-0 mt-5 rounded-2xl border-2 border-foreground bg-background p-4 shadow-[0_-6px_20px_hsl(var(--foreground)/0.08)]">
          <div className="mb-3"><DayScoreLine items={day.items} scores={scores} /></div>
          <textarea className={cn(inputCls, "min-h-20")} placeholder="Comment (optional when scoring, required when sending back)" value={comment} onChange={(e) => setComment(e.target.value)} data-testid="input-review-comment" />
          <div className="mt-3 grid grid-cols-2 gap-3">
            <Btn variant="danger" size="lg" disabled={review.isPending || day.redoCount >= 2} onClick={() => decide("needs_redo")} testId="button-needs-redo"><RotateCcw className="h-5 w-5" /> Needs redo</Btn>
            <Btn variant="ok" size="lg" disabled={review.isPending} onClick={() => decide("approved")} testId="button-approve"><Check className="h-5 w-5" /> Save score & approve</Btn>
          </div>
          {day.redoCount >= 2 && <p className="mt-2 text-sm text-muted-foreground">This day has used both send-backs.</p>}
        </div>
      )}
    </div>
  );
}

const attachmentFilters = ["All days", "With videos", "With photos", "No attachments"] as const;

export function StaffReviews() {
  const queue = useGetReviewQueue();
  const [filter, setFilter] = useState<typeof attachmentFilters[number]>("All days");
  const visibleDays = queue.data?.filter(({ photoCount, videoCount }) => {
    switch (filter) {
      case "With videos": return videoCount > 0;
      case "With photos": return photoCount > 0;
      case "No attachments": return photoCount === 0 && videoCount === 0;
      case "All days": return true;
    }
  });
  const qs = new URLSearchParams(window.location.search);
  const [sel, setSel] = useState<{ u: number; d: number } | null>(qs.get("u") ? { u: Number(qs.get("u")), d: Number(qs.get("d")) } : null);
  const selItem = queue.data?.find((r) => r.userId === sel?.u && r.dayNumber === sel?.d);
  return (
    <div>
      <PageTitle kicker="Reviews" title="Days waiting for sign-off" sub="Open a submission, check what was ticked, then approve or send it back with a clear comment." />
      <div className="grid gap-6 lg:grid-cols-[340px_1fr]">
        <div className="space-y-2">
          {queue.isLoading && <LoadingList />}
          {queue.isError && <ErrorState error={queue.error} onRetry={() => queue.refetch()} />}
          {queue.data?.length === 0 && <EmptyState icon={ClipboardCheck} title="Nothing to review" body="New submissions will show up here." />}
          {!!queue.data?.length && (
            <div role="group" aria-label="Filter by attachments" className="grid grid-cols-2 gap-2">
              {attachmentFilters.map((option) => (
                <button
                  key={option}
                  type="button"
                  aria-pressed={filter === option}
                  onClick={() => setFilter(option)}
                  className={cn("press rounded-lg border-2 border-foreground px-2 py-2 text-sm font-bold", filter === option ? "bg-foreground text-background" : "hover:bg-accent/15")}
                >
                  {option}
                </button>
              ))}
            </div>
          )}
          {!!queue.data?.length && visibleDays?.length === 0 && (
            <EmptyState icon={ClipboardCheck} title="No matching days" body="Choose All days to see every submission waiting for review." />
          )}
          {visibleDays?.map((r) => {
            const on = sel?.u === r.userId && sel?.d === r.dayNumber;
            return (
              <button key={`${r.userId}-${r.dayNumber}`} onClick={() => setSel({ u: r.userId, d: r.dayNumber })} className={cn("logcard press flex w-full items-center gap-3 p-3 text-left", on && "bg-accent")} data-testid={`button-review-${r.userId}-${r.dayNumber}`}>
                <Avatar name={r.userName} />
                <div className="min-w-0 flex-1">
                  <div className="truncate font-bold">{r.userName}</div>
                  <div className="text-sm">Day {r.dayNumber} · {r.dayTitle}</div>
                  <AttachmentCounts {...r} />
                  <div className="text-xs text-muted-foreground">{r.city} · {ago(r.submittedAt)}{r.redoCount ? ` · ${r.redoCount} redo` : ""}</div>
                </div>
              </button>
            );
          })}
        </div>
        <div>
          {sel ? (
            <div className="logcard p-5">
              <div className="mb-4 flex items-start justify-between gap-3">
                <div>
                  <div className="font-mono text-xs font-bold uppercase tracking-widest text-muted-foreground">Day {sel.d}{selItem ? ` · ${selItem.dayTitle}` : ""}</div>
                  <Link href={`/staff/fos/${sel.u}`} className="font-display text-2xl font-bold hover:underline">{selItem?.userName ?? "Field Officer"}</Link>
                </div>
                <button onClick={() => setSel(null)} className="grid h-10 w-10 place-items-center rounded-lg border-2 border-foreground" aria-label="Close" data-testid="button-close-review"><X className="h-5 w-5" /></button>
              </div>
              <ReviewPanel key={`${sel.u}-${sel.d}`} userId={sel.u} dayNumber={sel.d} onDone={() => setSel(null)} />
            </div>
          ) : visibleDays?.length ? (
            <div className="hidden lg:block"><EmptyState icon={ClipboardCheck} title="Pick a submission" body="Select one from the queue to see its checklist." /></div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/** Supervisors and trainers, who can be an FO's IC. */
function IcSelect({ value, onChange, testId, disabled }: { value: string; onChange: (v: string) => void; testId: string; disabled?: boolean }) {
  const users = useListUsers();
  const ics = (users.data ?? []).filter((u) => u.role === "supervisor" || u.role === "trainer").sort((a, b) => a.name.localeCompare(b.name));
  return (
    <select className={inputCls} value={value} onChange={(e) => onChange(e.target.value)} disabled={disabled} data-testid={testId}>
      <option value="">No IC</option>
      {ics.map((u) => <option key={u.id} value={u.id}>{u.name} ({ROLE[u.role]})</option>)}
    </select>
  );
}

/** FO detail: shows the IC; admins can change it right here. */
function IcLine({ foId, icId, canEdit }: { foId: number; icId: number | null | undefined; canEdit: boolean }) {
  const users = useListUsers();
  const update = useUpdateUser();
  const refresh = useRefreshAll();
  const { toast } = useToast();
  const name = icId ? users.data?.find((u) => u.id === icId)?.name : null;
  if (!canEdit) return <Pill className="border-border bg-secondary">{name ? `IC: ${name}` : "No IC"}</Pill>;
  return (
    <div className="mt-3 max-w-xs">
      <span className="mb-1.5 block text-sm font-bold uppercase tracking-wide">IC (in-charge)</span>
      <IcSelect
        value={icId ? String(icId) : ""}
        disabled={update.isPending}
        testId="select-fo-ic"
        onChange={(v) => update.mutate(
          { userId: foId, data: { icId: v ? Number(v) : null } },
          { onSuccess: () => { refresh(); toast({ title: v ? "IC saved" : "IC removed" }); }, onError: (e) => toast({ title: "Could not save IC", description: errMsg(e), variant: "destructive" }) },
        )}
      />
    </div>
  );
}

function AddHire({ open, onOpenChange }: { open: boolean; onOpenChange: (b: boolean) => void }) {
  const { userId, user } = useSession();
  const create = useCreateUser();
  const refresh = useRefreshAll();
  const { toast } = useToast();
  const [f, setF] = useState({ name: "", email: "", mobile: "", city: "", language: "hi" as Language, stage: "ojt" as Stage, shadowingFoName: "", icId: "", trainerId: "" });
  const set = (k: keyof typeof f, v: string) => setF((p) => ({ ...p, [k]: v }));
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!f.name.trim() || !f.city.trim() || !f.email.trim()) { toast({ title: "Name, email and city are required", variant: "destructive" }); return; }
    create.mutate(
      { data: { role: "fo", name: f.name.trim(), email: f.email.trim(), city: f.city.trim(), language: f.language, stage: f.stage, trainerId: user?.role === "admin" && f.stage === "ojt" && f.trainerId ? Number(f.trainerId) : undefined, mobile: f.mobile || undefined, shadowingFoName: f.shadowingFoName || undefined, icId: f.stage === "production" && f.icId ? Number(f.icId) : undefined, actorId: userId, sendPasswordEmail: false } },
      {
        onSuccess: (u) => { refresh(); toast({ title: `${u.name} added`, description: u.stage === "ojt" ? "Day 1 is ready for them." : "Added to production." }); onOpenChange(false); setF({ name: "", email: "", mobile: "", city: "", language: "hi", stage: "ojt", shadowingFoName: "", icId: "", trainerId: "" }); },
        onError: (er) => toast({ title: "Could not add", description: errMsg(er), variant: "destructive" }),
      },
    );
  };
  return (
    <>
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto border-2 border-foreground bg-background sm:max-w-lg">
        <DialogHeader><DialogTitle className="font-display text-2xl">Add new hire</DialogTitle></DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          <Field label="Full name"><input className={inputCls} value={f.name} onChange={(e) => set("name", e.target.value)} data-testid="input-name" /></Field>
          <Field label="Email" hint="They sign in with an email code or Google"><input type="email" className={inputCls} value={f.email} onChange={(e) => set("email", e.target.value)} data-testid="input-email" /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Mobile"><input className={inputCls} inputMode="tel" value={f.mobile} onChange={(e) => set("mobile", e.target.value)} data-testid="input-mobile" /></Field>
            <Field label="City"><CityInput value={f.city} onChange={(v) => set("city", v)} testId="input-city" /></Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Language">
              <select className={inputCls} value={f.language} onChange={(e) => set("language", e.target.value)} data-testid="select-language">
                {Object.entries(LANG).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </Field>
            <Field label="Stage" hint={f.stage === "production" ? "Skips OJT. Only for experienced FOs." : undefined}>
              <select className={inputCls} value={f.stage} onChange={(e) => set("stage", e.target.value)} data-testid="select-stage">
                <option value="ojt">OJT (new hire)</option><option value="production">Production (experienced FO)</option>
              </select>
            </Field>
          </div>
          <Field label="Shadowing FO" hint="The experienced FO they'll follow during OJT"><input className={inputCls} value={f.shadowingFoName} onChange={(e) => set("shadowingFoName", e.target.value)} data-testid="input-shadowing" /></Field>
          {f.stage === "production" && <Field label="IC (in-charge)" hint="Used to send updates and quizzes to an IC's FOs"><IcSelect value={f.icId} onChange={(v) => set("icId", v)} testId="select-ic" /></Field>}
          {user?.role === "admin" && f.stage === "ojt" && <TrainerSelect label="Trainer" value={f.trainerId} onChange={v => set("trainerId", v)} testId="select-hire-trainer" />}
          <Btn type="submit" variant="accent" size="lg" className="w-full" disabled={create.isPending} testId="button-create-hire"><UserPlus className="h-5 w-5" /> {create.isPending ? "Adding..." : "Add to roster"}</Btn>
        </form>
      </DialogContent>
    </Dialog>
    </>
  );
}

type FoGroup = "ojt" | "ready" | "production";
type FoTab = "all" | FoGroup;
const FO_TABS: { key: FoTab; label: string; sub: string; icon: typeof Users }[] = [
  { key: "all", label: "All", sub: "Everyone, grouped by stage: OJT first, then Ready, then Production.", icon: Users },
  { key: "ojt", label: "In OJT", sub: "New hires working through the five OJT days and the final quiz.", icon: GraduationCap },
  { key: "ready", label: "Ready", sub: "Finished OJT and passed the final quiz. Open one to move them to Production.", icon: Award },
  { key: "production", label: "Production", sub: "FOs working in the field.", icon: Factory },
];

const indiaDay = (date: Date) => date.toLocaleDateString("sv-SE", { timeZone: "Asia/Kolkata" });

export function StaffFos() {
  const { user } = useSession();
  const ov = useGetOjtOverview({ query: { queryKey: getGetOjtOverviewQueryKey(), refetchInterval: 60_000 } });
  const today = indiaDay(new Date());
  const [selectedDay, setSelectedDay] = useState("");
  const day = selectedDay || today;
  const [tab, setTab] = useState<FoTab>(() => (new URLSearchParams(window.location.search).get("tab") as FoTab) || "all");
  const [status, setStatus] = useState("all");
  const [city, setCity] = useState("all");
  const [open, setOpen] = useState(false);
  const cities = useMemo(() => [...new Set((ov.data?.fos ?? []).map((f) => f.city))].sort(), [ov.data]);
  const all = ov.data?.fos ?? [];
  const tabOf = (f: (typeof all)[number]): FoGroup => (f.stage === "production" ? "production" : f.readyForProduction ? "ready" : "ojt");
  const counts = { all: all.length, ojt: 0, ready: 0, production: 0 };
  for (const f of all) counts[tabOf(f)]++;
  const list = all.filter((f) => (tab === "all" || tabOf(f) === tab) && (status === "all" || f.status === status) && (city === "all" || f.city === city));
  const daily = useDailyAttendance(day, "ojt");
  const marks = new Map(daily.data?.records.map(r => [r.userId, r]));
  const attendance = (f: (typeof all)[number]) => marks.get(f.userId)?.status === "Present";
  const showAttendance = tab !== "production";
  const trainees = list.filter(f => f.stage === "ojt");
  const present = trainees.filter(attendance).length;
  function attendanceText(f: (typeof all)[number]) {
    const mark = marks.get(f.userId);
    if (!mark) return daily.isLoading ? "Loading…" : "—";
    return mark.manual ? `${mark.status} · Manual` : mark.status === "Present" ? `Present · ${mark.evidence}` : mark.status;
  }
  const canAddFo = user?.role === "admin" || user?.role === "trainer";
  const { toast } = useToast();
  /** One row per FO currently shown (tab + filters), in the same order as the screen. */
  const downloadProgress = () => {
    const shown = (tab === "all" ? FO_TABS.filter((t) => t.key !== "all").flatMap((g) => list.filter((f) => tabOf(f) === g.key)) : list);
    const rows = shown.map((f) => [
      f.foCode ?? "", f.name, f.email ?? "", f.city, f.icName ?? "",
      f.stage === "production" ? "Production" : "OJT",
      f.ojtComplete ? "Complete (5 of 5)" : `Day ${f.currentDay} (${f.approvedCount} of 5 approved)`,
      f.bestFinalScore == null ? (f.ojtComplete ? "Not taken" : "Locked") : `${f.finalQuizPassed ? "Passed" : "Not passed"} · best ${Math.round(f.bestFinalScore)}%`,
      f.certified ? "Yes" : "No",
      f.status === "on_hold" ? "Yes" : f.status === "retraining" ? "Retraining" : "No",
      f.lastSignInAt ? format(new Date(f.lastSignInAt), "yyyy-MM-dd HH:mm") : "Never",
      ...(showAttendance ? [day, attendanceText(f), String(f.ojtLogins?.length ?? 0)] : []),
    ].map(sheetSafe));
    const date = new Date().toISOString().slice(0, 10);
    const scope = [tab !== "all" ? tab : "", status !== "all" ? status.replace("_", "-") : "", city !== "all" ? city.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-") : ""].filter(Boolean).join("-");
    downloadCsv(`fo-progress-${scope ? `${scope}-` : ""}${date}.csv`, [["FO ID", "Name", "Email", "City", "IC", "Stage", "OJT day", "Final quiz", "Certified", "On hold", "Last sign-in", ...(showAttendance ? ["Attendance date (IST)", "OJT attendance", "Total OJT login days"] : [])], ...rows]);
    toast({ title: `Downloaded ${rows.length} ${rows.length === 1 ? "FO" : "FOs"}`, description: "Opens in Excel. Only the FOs matching your current tab and filters are included." });
  };
  return (
    <div>
      <PageTitle kicker="Roster" title="Field Officers" action={
        <div className="flex flex-wrap items-center gap-2">
          <Btn variant="outline" disabled={!ov.data || list.length === 0 || (showAttendance && !daily.data)} onClick={downloadProgress} testId="button-download-progress"><Download className="h-5 w-5" /> Download progress</Btn>
          {canAddFo && <Btn variant="accent" onClick={() => setOpen(true)} testId="button-add-hire"><UserPlus className="h-5 w-5" /> Add new hire</Btn>}
        </div>
      } />
      <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4" role="tablist">
        {FO_TABS.map((t) => (
          <button key={t.key} role="tab" aria-selected={tab === t.key} onClick={() => setTab(t.key)} data-testid={`tab-${t.key}`}
            className={cn("min-h-16 rounded-xl border-2 border-foreground px-3 py-2 text-left", tab === t.key ? "bg-foreground text-background shadow-[3px_3px_0_hsl(var(--accent))]" : "bg-card hover:bg-accent/15")}>
            <div className="flex items-center gap-2 font-bold"><t.icon className="h-4 w-4 shrink-0" /> <span className="truncate">{t.label}</span></div>
            <div className="font-mono text-2xl font-extrabold leading-none">{counts[t.key]}</div>
          </button>
        ))}
      </div>
      <p className="mb-4 text-sm text-muted-foreground">{FO_TABS.find((t) => t.key === tab)!.sub}</p>
      <div className="mb-5 grid grid-cols-1 gap-3 sm:grid-cols-2">
        <select className={inputCls} value={status} onChange={(e) => setStatus(e.target.value)} data-testid="filter-status"><option value="all">All statuses</option><option value="active">Active</option><option value="retraining">Retraining</option><option value="on_hold">On hold</option></select>
        <select className={inputCls} value={city} onChange={(e) => setCity(e.target.value)} data-testid="filter-city"><option value="all">All cities</option>{cities.map((c) => <option key={c} value={c}>{c}</option>)}</select>
      </div>
      {showAttendance && ov.data && (
        <section className="logcard mb-5 flex flex-wrap items-center justify-between gap-3 p-4">
          <div className="min-w-0 flex-1 basis-60">
            <h2 className="font-display text-lg font-bold">OJT attendance</h2>
            <p className="font-bold text-primary">{daily.isError ? "Attendance unavailable" : !daily.data ? "Loading…" : `${present} of ${trainees.length} current OJT FOs present`}</p>
            <p className="text-sm text-muted-foreground">First sign-in each day, India time, with manual corrections. <Link className="underline" href="/staff/attendance">View attendance</Link></p>
          </div>
          <label className="block w-full min-w-0 text-sm font-bold sm:w-auto">Attendance date (IST)
            <input type="date" className={cn(inputCls, "mt-1 min-w-0")} max={today} value={day} onChange={e => setSelectedDay(e.target.value <= today ? e.target.value : "")} />
          </label>
        </section>
      )}
      {ov.isLoading && <LoadingList />}
      {ov.isError && <ErrorState error={ov.error} onRetry={() => ov.refetch()} />}
      {ov.data && list.length === 0 && <EmptyState icon={Users} title="No one here" body={tab === "ready" ? "No one has finished OJT and is waiting to move to Production." : "Try clearing a filter."} />}
      {(tab === "all" ? FO_TABS.filter((t) => t.key !== "all") : FO_TABS.filter((t) => t.key === tab)).map((g) => {
        const rows = list.filter((f) => tabOf(f) === g.key);
        if (tab === "all" && rows.length === 0) return null;
        return (
      <section key={g.key} className="mb-6" data-testid={`group-${g.key}`}>
      {tab === "all" && <h2 className="mb-3 flex items-center gap-2 font-display text-xl font-bold"><g.icon className="h-5 w-5" /> {g.label} <span className="font-mono text-base text-muted-foreground">{rows.length}</span></h2>}
      <Stagger className="grid gap-3 md:grid-cols-2">
        {rows.map((f) => (
          <StaggerItem key={f.userId}>
            <Link href={`/staff/fos/${f.userId}`} className="logcard press flex items-center gap-3 p-4" data-testid={`card-fo-${f.userId}`}>
              <Avatar name={f.name} className="h-12 w-12" />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="truncate text-lg font-bold">{f.name}</span>
                  {f.status !== "active" && <StatusPill map={FO_STATUS} status={f.status} />}
                  {tabOf(f) === "ready" && <Pill className="border-foreground bg-ok text-ok-foreground">Ready for Production</Pill>}
                  {f.stage !== "production" && f.ojtResult && f.ojtResult !== "pass" && <ResultPill result={f.ojtResult} />}
                </div>
                {f.stage === "ojt" && <div className="text-sm break-words" data-testid={`roster-trainer-${f.userId}`}>OJT trainer: {f.trainerName ?? "Unassigned"}</div>}
                <div className="text-sm text-muted-foreground">{f.city} · {f.stage === "production" ? "Production" : f.ojtComplete ? "OJT complete" : `Day ${f.currentDay}`}{f.averagePercent != null ? ` · avg ${pct(f.averagePercent)}` : ""}{f.shadowingFoName ? ` · with ${f.shadowingFoName}` : ""}</div>
                {showAttendance && (f.stage === "ojt" || !!f.ojtLogins?.length) && (
                  <div className="mt-1 text-sm"><span className={attendance(f) ? "font-bold text-primary" : "text-muted-foreground"}>{attendanceText(f)}</span> · OJT login days: {f.ojtLogins?.length ?? 0}</div>
                )}
                <div className="mt-2 flex items-center gap-1">
                  {[1, 2, 3, 4, 5].map((n) => <span key={n} className={cn("h-2 flex-1 rounded-full", n <= f.approvedCount ? "bg-ok" : "bg-foreground/15")} />)}
                  {f.waitingReview > 0 && <Pill className="ml-2 border-info bg-info text-info-foreground">{f.waitingReview} review</Pill>}
                  {f.sentBack > 0 && <Pill className="ml-1 border-destructive bg-destructive text-destructive-foreground">{f.sentBack} back</Pill>}
                  {f.certified && <Award className="ml-1 h-5 w-5 text-ok" />}
                </div>
              </div>
            </Link>
          </StaggerItem>
        ))}
      </Stagger>
      </section>
        );
      })}
      {canAddFo && <AddHire open={open} onOpenChange={setOpen} />}
    </div>
  );
}

export function StaffFoDetail() {
  const params = useParams<{ userId: string }>();
  const id = Number(params.userId);
  const { user: me, userId: actorId } = useSession();
  const u = useGetUser(id, { query: { enabled: id > 0, queryKey: getGetUserQueryKey(id) } });
  const prog = useGetOjtProgress(id, { query: { enabled: id > 0, queryKey: getGetOjtProgressQueryKey(id) } });
  const cert = useGetUserCertificate(id, { query: { enabled: id > 0, retry: false, queryKey: getGetUserCertificateQueryKey(id) } });
  const setStage = useSetUserStage();
  const [stageDialog, setStageDialog] = useState<"override" | "return" | null>(null);
  const [returnMode, setReturnMode] = useState<"resume" | "restart" | null>(null);
  const hold = useHoldUser();
  const release = useReleaseUser();
  const refresh = useRefreshAll();
  const { toast } = useToast();
  const [reviewDay, setReviewDay] = useState<number | null>(null);
  const [holdOpen, setHoldOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [certOpen, setCertOpen] = useState(false);

  if (u.isLoading) return <LoadingList />;
  if (u.isError) return <ErrorState error={u.error} onRetry={() => u.refetch()} />;
  const fo = u.data!;
  const p = prog.data;
  const isAdmin = me?.role === "admin";
  const canProd = fo.stage !== "production" && !!p?.readyForProduction;
  const prodBlocker = !p ? "" : !p.ojtComplete ? `Move to Production unlocks after OJT: ${p.approvedCount} of 5 days scored (average 90% or more), then the final quiz.` : !p.finalQuizUnlocked ? "The OJT average is below 90%." : !p.finalQuizPassed ? "All five days are scored with 90% or more. Move to Production unlocks once they pass the final quiz." : "";
  const cb = (msg: string) => ({ onSuccess: () => { refresh(); toast({ title: msg }); }, onError: (e: unknown) => toast({ title: "Action failed", description: errMsg(e), variant: "destructive" }) });

  return (
    <div>
      <Link href="/staff/fos" className="mb-3 inline-flex min-h-11 items-center font-bold hover:underline">&larr; All Field Officers</Link>
      <div className="logcard mb-6 p-5">
        <div className="flex flex-wrap items-start gap-4">
          <Avatar name={fo.name} className="h-16 w-16 text-xl" />
          <div className="min-w-0 flex-1">
            <h1 className="font-display text-3xl font-extrabold" data-testid="text-fo-name">{fo.name}</h1>
            <div className="mt-1 flex flex-wrap items-center gap-2 text-muted-foreground">
              <span>{fo.city}</span>·<span>{LANG[fo.language]}</span>{fo.mobile && <>·<span className="font-mono">{fo.mobile}</span></>}
            </div>
            <div className="mt-2 flex flex-wrap gap-2">
              <Pill className="border-foreground bg-primary text-primary-foreground">{fo.stage === "production" ? "Production" : "OJT"}</Pill>
              <StatusPill map={FO_STATUS} status={fo.status} testId="status-fo" />
              {fo.shadowingFoName && <Pill className="border-border bg-secondary">Shadowing {fo.shadowingFoName}</Pill>}
              {!isAdmin && <IcLine foId={fo.id} icId={fo.icId} canEdit={false} />}
            </div>
            {isAdmin && <IcLine foId={fo.id} icId={fo.icId} canEdit />}
            {fo.stage === "ojt" && <TrainerLine fo={fo} canEdit={isAdmin} />}
            {fo.status === "on_hold" && <p className="mt-2 rounded-lg bg-destructive/10 p-2"><b>Hold:</b> {fo.holdReason} {fo.heldByName && `— ${fo.heldByName}, ${fmtDate(fo.heldAt)}`}</p>}
            {fo.productionMovedAt && <p className="mt-2 text-sm text-muted-foreground">Moved to production {fmtDate(fo.productionMovedAt)}{fo.productionMovedByName ? ` by ${fo.productionMovedByName}` : ""}</p>}
          </div>
        </div>
        <div className="mt-5 flex flex-wrap gap-2 border-t-2 border-dashed pt-4">
          {fo.role === "fo" && me?.role !== "viewer" && (fo.stage !== "production" ? (
            <Btn variant="ok" disabled={(!canProd && !isAdmin) || prog.isLoading || setStage.isPending}
              onClick={() => canProd ? setStage.mutate({ userId: id, data: { stage: "production", actorId } }, cb("Moved to production")) : setStageDialog("override")}
              testId="button-move-production"><Factory className="h-4 w-4" /> Move to Production</Btn>
          ) : isAdmin && (
            <Btn variant="outline" disabled={setStage.isPending} onClick={() => { setReturnMode(null); setStageDialog("return"); }} testId="button-move-ojt"><GraduationCap className="h-4 w-4" /> Move back to OJT</Btn>
          ))}
          {fo.status === "active" ? (
            <Btn variant="danger" onClick={() => setHoldOpen(true)} testId="button-hold"><PauseCircle className="h-4 w-4" /> Put on hold</Btn>
          ) : (
            <Btn variant="accent" disabled={release.isPending} onClick={() => release.mutate({ userId: id, data: { actorId } }, cb("Released"))} testId="button-release"><PlayCircle className="h-4 w-4" /> Release{fo.status === "retraining" ? " from retraining" : ""}</Btn>
          )}
          {cert.data && <Btn variant="outline" onClick={() => setCertOpen(true)} testId="button-view-cert"><Award className="h-4 w-4" /> Certificate</Btn>}
        </div>
        {fo.stage !== "production" && !canProd && prodBlocker && <p className="mt-2 text-sm text-muted-foreground" data-testid="text-prod-blocker">{isAdmin ? "Requirements not met. You can confirm an admin override to move this FO early." : prodBlocker}</p>}
      </div>

      {isAdmin && stageDialog && (
        <Dialog open onOpenChange={open => { if (!open && !setStage.isPending) setStageDialog(null); }}>
          <DialogContent className="max-h-[90dvh] overflow-y-auto bg-background sm:max-w-md">
            <DialogHeader><DialogTitle>{stageDialog === "override" ? "Move to Production early?" : "Move back to OJT?"}</DialogTitle></DialogHeader>
            <p className="font-bold">{fo.name} · {fo.foCode} · {fo.city}</p>
            {stageDialog === "override" ? (
              <p>{p ? "This FO has not met all OJT and final quiz requirements." : "Training eligibility could not be verified."} Moving them to Production gives them Production access without marking training as passed or issuing a certificate.</p>
            ) : (
              <fieldset className="space-y-3" disabled={setStage.isPending}>
                <legend className="font-bold">How should this FO continue training?</legend>
                {(["resume", "restart"] as const).map(mode => (
                  <label key={mode} className="flex cursor-pointer items-start gap-3 rounded-xl border-2 p-3 has-[:checked]:border-primary">
                    <input className="mt-1" type="radio" name="return-mode" checked={returnMode === mode} onChange={() => setReturnMode(mode)} />
                    <span><b>{mode === "resume" ? "Resume previous progress" : "Restart from Day 1"}</b>
                      <span className="block text-sm text-muted-foreground">{mode === "resume" ? "Keep checklist progress, scores and final quiz results." : "Archive the current checklist and scores. All five days and the final quiz must be completed again. Attendance and quiz history are preserved."}</span>
                    </span>
                  </label>
                ))}
              </fieldset>
            )}
            <div className="flex flex-wrap justify-end gap-2">
              <Btn variant="outline" disabled={setStage.isPending} onClick={() => setStageDialog(null)}>Cancel</Btn>
              <Btn variant="accent" testId="button-confirm-stage" disabled={setStage.isPending || (stageDialog === "return" && !returnMode)} onClick={() => {
                const override = stageDialog === "override";
                if (!override && !returnMode) return;
                setStage.mutate({ userId: id, data: override ? { stage: "production", actorId, adminOverride: true } : { stage: "ojt", actorId, returnMode: returnMode! } }, {
                  onSuccess: async () => {
                    setStageDialog(null);
                    await refresh();
                    toast({ title: override ? "Moved to Production by admin override" : returnMode === "restart" ? "OJT restarted from Day 1" : "OJT progress resumed" });
                  },
                  onError: e => toast({ title: "Stage change failed", description: errMsg(e), variant: "destructive" }),
                });
              }}>{setStage.isPending ? "Saving…" : stageDialog === "override" ? "Confirm override" : returnMode === "restart" ? "Restart from Day 1" : "Move to OJT"}</Btn>
            </div>
          </DialogContent>
        </Dialog>
      )}

      <div className="grid gap-6 lg:grid-cols-[3fr_2fr]">
        <section className="logcard p-5">
          <h2 className="mb-4 font-display text-xl font-bold">OJT progress</h2>
          {prog.isLoading && <SkeletonBlock className="h-24" />}
          {prog.isError && <ErrorState error={prog.error} onRetry={() => prog.refetch()} />}
          {p && (
            <>
              <DayStrip progress={p} />
              <div className="mt-4 space-y-2">
                {p.days.map((d) => (
                  <div key={d.dayNumber} className="rounded-xl border-2 border-foreground/60 p-3" data-testid={`row-day-${d.dayNumber}`}>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold">Day {d.dayNumber} · {d.title}</span>
                      <StatusPill map={DAY_STATUS} status={d.status} />
                      <span className="ml-auto font-mono text-xs">{d.percent != null ? `${d.score}/${d.maxScore} · ${pct(d.percent)}` : `${d.checked.length}/${d.totalChecks}`}</span>
                    </div>
                    {d.comment && <div className="mt-1 text-sm text-muted-foreground">"{d.comment}" — {d.reviewerName}</div>}
                    {d.status !== "locked" && (
                      <button className="mt-2 text-sm font-bold underline" onClick={() => setReviewDay(reviewDay === d.dayNumber ? null : d.dayNumber)} data-testid={`button-open-day-${d.dayNumber}`}>
                        {reviewDay === d.dayNumber ? "Hide checklist" : d.status === "submitted" ? "Score this day" : d.scores ? "View scores" : "View checklist"}
                      </button>
                    )}
                    {reviewDay === d.dayNumber && <div className="mt-3"><ReviewPanel userId={id} dayNumber={d.dayNumber} onDone={() => setReviewDay(null)} /></div>}
                  </div>
                ))}
              </div>
              <div className="mt-4 rounded-xl bg-secondary p-3 text-sm">
                Final quiz: <b>{p.finalQuizPassed ? "Passed" : p.finalQuizUnlocked ? "Unlocked" : "Locked"}</b>{p.bestFinalScore != null && ` · best ${Math.round(p.bestFinalScore)}%`}
                {fo.ojtCompletedAt && ` · OJT completed ${fmtDate(fo.ojtCompletedAt)}`}
              </div>
            </>
          )}
        </section>
        <div className="space-y-6">
          {p && <section className="logcard p-5"><h2 className="mb-4 font-display text-xl font-bold">Scorecard</h2><Scorecard progress={p} ready={p.readyForProduction} /></section>}
          <section className="logcard p-5"><h2 className="mb-4 font-display text-xl font-bold">OJT history</h2><OjtTimeline userId={id} /></section>
          <section className="logcard p-5"><h2 className="mb-4 font-display text-xl font-bold">Quiz attempts</h2><AttemptsList userId={id} /></section>
        </div>
      </div>

      <Dialog open={holdOpen} onOpenChange={setHoldOpen}>
        <DialogContent className="border-2 border-foreground bg-background">
          <DialogHeader><DialogTitle className="font-display text-2xl">Put {fo.name} on hold</DialogTitle></DialogHeader>
          <Field label="Reason" hint="The FO will see this on their home screen."><textarea className={cn(inputCls, "min-h-24")} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="input-hold-reason" /></Field>
          <Btn variant="danger" size="lg" disabled={!reason.trim() || hold.isPending} onClick={() => hold.mutate({ userId: id, data: { actorId, reason: reason.trim() } }, { onSuccess: () => { refresh(); setHoldOpen(false); setReason(""); toast({ title: "Put on hold" }); }, onError: (e) => toast({ title: "Action failed", description: errMsg(e), variant: "destructive" }) })} testId="button-confirm-hold">
            <PauseCircle className="h-5 w-5" /> Confirm hold
          </Btn>
        </DialogContent>
      </Dialog>
      <Dialog open={certOpen} onOpenChange={setCertOpen}>
        <DialogContent className="max-w-5xl border-2 border-foreground bg-background p-4 sm:max-w-5xl">
          <DialogHeader><DialogTitle className="font-display">Certificate</DialogTitle></DialogHeader>
          {cert.data && <CertificateView cert={cert.data} />}
          <Btn variant="accent" onClick={() => window.print()} testId="button-print-cert">Print / Save as PDF</Btn>
        </DialogContent>
      </Dialog>
    </div>
  );
}
