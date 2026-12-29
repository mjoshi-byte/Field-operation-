import { useDayEvidence } from "@/components/ojt-evidence";
import { FoLeaderboard } from "./leaderboard";
import { useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import { Link, useParams } from "wouter";
import { ArrowRight, Award, Camera, Factory, CheckCircle2, ChevronRight, FileQuestion, Lock, MessageSquareWarning, PauseCircle, Printer, RotateCcw, Send, Unlock } from "lucide-react";
import {
  useGetOjtProgress, getGetOjtProgressQueryKey, useUpdateOjtDayChecks, useSubmitOjtDay, useGetOjtFinalQuiz, getGetOjtFinalQuizQueryKey,
  useGetUserCertificate, getGetUserCertificateQueryKey, useListUpdates, getListUpdatesQueryKey, useListQuizzes, getListQuizzesQueryKey,
  type OjtDayProgress, type OjtProgress,
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { useSession, useRefreshAll } from "@/lib/session";
import { useToast } from "@/hooks/use-toast";
import { errMsg, errStatus, fmtDate, fmtDateTime } from "@/lib/fmt";
import { cn } from "@/lib/utils";
import { Btn, Countdown, DAY_STATUS, EmptyState, ErrorState, LoadingList, PageTitle, Pill, SkeletonBlock, Stagger, StaggerItem, StatusPill, UPDATE_STATUS } from "@/components/bits";
import { Checklist } from "@/components/checklist";
import { QuizRunner } from "@/components/quiz-runner";
import { CertificateView } from "@/components/certificate";
import { Scorecard, pct } from "@/components/scorecard";
import { DayScoreLine, ScoreSheet } from "@/components/score-sheet";

export function useMyProgress() {
  const { userId } = useSession();
  return useGetOjtProgress(userId, { query: { enabled: userId > 0, refetchOnWindowFocus: true, queryKey: getGetOjtProgressQueryKey(userId) } });
}

function dayDone(d: OjtDayProgress) {
  return d.checked.length;
}

export function DayStrip({ progress, linkBase }: { progress: OjtProgress; linkBase?: string }) {
  return (
    <div className="grid grid-cols-5 gap-2">
      {progress.days.map((d) => {
        const inner = (
          <div className={cn("flex aspect-square flex-col items-center justify-center rounded-xl border-2 border-foreground", DAY_STATUS[d.status].cls, d.dayNumber === progress.currentDay && "ring-4 ring-accent ring-offset-2 ring-offset-background")}>
            <span className="font-mono text-[10px] font-bold uppercase">Day</span>
            <span className="font-display text-2xl font-extrabold leading-none">{d.dayNumber}</span>
            {d.status === "approved" ? <CheckCircle2 className="mt-0.5 h-4 w-4" /> : d.status === "locked" ? <Lock className="mt-0.5 h-4 w-4" /> : d.status === "needs_redo" ? <RotateCcw className="mt-0.5 h-4 w-4" /> : <span className="mt-0.5 font-mono text-[10px] font-bold">{dayDone(d)}/{d.totalChecks}</span>}
          </div>
        );
        return linkBase ? (
          <Link key={d.dayNumber} href={`${linkBase}/${d.dayNumber}`} data-testid={`link-day-${d.dayNumber}`}>{inner}</Link>
        ) : (
          <div key={d.dayNumber}>{inner}</div>
        );
      })}
    </div>
  );
}

function ProductionCard({ productionMovedAt, hasCert }: { productionMovedAt?: string | null; hasCert: boolean }) {
  return (
    <div className="rounded-2xl border-2 border-foreground bg-ok p-5 text-ok-foreground shadow-[4px_4px_0_hsl(var(--foreground))]" data-testid="card-production">
      <div className="flex items-center gap-2 font-display text-2xl font-extrabold"><Factory className="h-7 w-7" /> You're in Production</div>
      <p className="mt-1 text-lg">
        You work in the field now{productionMovedAt ? ` (since ${fmtDate(productionMovedAt)})` : ""}. Keep up with new updates, quizzes and Library files below.
      </p>
      {hasCert && (
        <Link href="/fo/certificate" className="mt-4 inline-flex min-h-12 items-center gap-2 rounded-xl border-2 border-foreground bg-card px-4 font-bold text-foreground" data-testid="link-certificate">
          <Award className="h-5 w-5" /> Your OJT certificate
        </Link>
      )}
    </div>
  );
}

export function FoHome() {
  const { user, userId } = useSession();
  const progress = useMyProgress();
  const updates = useListUpdates({ userId }, { query: { queryKey: getListUpdatesQueryKey({ userId }) } });
  const quizzes = useListQuizzes({ userId }, { query: { queryKey: getListQuizzesQueryKey({ userId }) } });
  if (!user) return null;
  const pendingUpdates = (updates.data ?? []).filter((u) => u.userStatus !== "passed");
  const pendingQuizzes = (quizzes.data ?? []).filter((q) => q.kind === "standalone" && !q.passed);
  const p = progress.data;
  const cur = p?.days.find((d) => d.dayNumber === p.currentDay);

  return (
    <Stagger className="space-y-6">
      <StaggerItem>
        <div className="font-mono text-xs font-bold uppercase tracking-[0.2em] text-muted-foreground">{user.city} · {user.stage === "production" ? "Production" : "On-the-job training"}</div>
        <h1 className="mt-1 font-display text-4xl font-extrabold leading-tight" data-testid="text-greeting">Namaste, {user.name.split(" ")[0]}.</h1>
        <Link href="/fo/attendance" className="mt-3 inline-flex min-h-11 items-center gap-2 rounded-xl border-2 border-foreground bg-card px-4 font-bold"><CheckCircle2 className="h-5 w-5" />My attendance<ChevronRight className="h-4 w-4" /></Link>
        {user.shadowingFoName && user.stage === "ojt" && <p className="mt-1 text-lg text-muted-foreground">Shadowing <b className="text-foreground">{user.shadowingFoName}</b></p>}
      </StaggerItem>

      {user.status === "on_hold" && (
        <StaggerItem>
          <div className="hazard rounded-2xl border-2 border-foreground p-1.5" data-testid="banner-hold">
            <div className="rounded-xl bg-card p-5">
              <div className="flex items-center gap-2 font-display text-2xl font-extrabold text-destructive"><PauseCircle className="h-7 w-7" /> You're on hold</div>
              {user.holdReason && <p className="mt-2 text-lg"><b>Reason:</b> {user.holdReason}</p>}
              <p className="mt-2 text-muted-foreground">Please reach out to your trainer or supervisor{user.heldByName ? ` (${user.heldByName})` : ""} before continuing.</p>
            </div>
          </div>
        </StaggerItem>
      )}
      {user.status === "retraining" && (
        <StaggerItem>
          <div className="rounded-2xl border-2 border-foreground bg-accent p-5 shadow-[4px_4px_0_hsl(var(--foreground))]" data-testid="banner-retraining">
            <div className="font-display text-2xl font-extrabold">Marked for retraining</div>
            <p className="mt-1 text-lg">A recent quiz didn't clear the pass mark. Your trainer will go through the material with you again.</p>
          </div>
        </StaggerItem>
      )}

      {(user.stage === "ojt" || user.stage === "production") && (
        <StaggerItem><FoLeaderboard key={`${user.id}-${user.stage}`} stage={user.stage} userId={user.id} /></StaggerItem>
      )}

      {user.stage === "production" && (
        <StaggerItem>
          <ProductionCard productionMovedAt={user.productionMovedAt} hasCert={!!p?.certificate} />
        </StaggerItem>
      )}

      {user.stage !== "production" && <StaggerItem>
        <div className="logcard p-5">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="font-display text-2xl font-bold">Your OJT</h2>
            {p && <span className="font-mono text-sm font-bold">{p.approvedCount}/5 approved</span>}
          </div>
          {progress.isLoading && <SkeletonBlock className="h-24" />}
          {progress.isError && <ErrorState error={progress.error} onRetry={() => progress.refetch()} />}
          {p && (
            <>
              <DayStrip progress={p} linkBase="/fo/ojt/day" />
              {cur && !p.ojtComplete && (
                <Link href={`/fo/ojt/day/${cur.dayNumber}`} className="mt-4 flex min-h-16 items-center justify-between gap-3 rounded-xl border-2 border-foreground bg-primary px-4 text-primary-foreground shadow-[3px_3px_0_hsl(var(--foreground))]" data-testid="link-current-day">
                  <div>
                    <div className="text-sm opacity-80">Day {cur.dayNumber} · {DAY_STATUS[cur.status].label}</div>
                    <div className="text-lg font-bold">{cur.title}</div>
                  </div>
                  <ArrowRight className="h-6 w-6 shrink-0" />
                </Link>
              )}
              {p.finalQuizUnlocked && !p.finalQuizPassed && (
                <Link href="/fo/ojt/final-quiz" className="mt-4 flex min-h-16 items-center justify-between rounded-xl border-2 border-foreground bg-accent px-4 font-bold shadow-[3px_3px_0_hsl(var(--foreground))]" data-testid="link-final-quiz">
                  <span className="text-lg">All five days passed — take the final quiz</span> <ArrowRight className="h-6 w-6" />
                </Link>
              )}
              {p.certificate && (
                <Link href="/fo/certificate" className="mt-4 flex min-h-16 items-center justify-between rounded-xl border-2 border-foreground bg-ok px-4 font-bold text-ok-foreground shadow-[3px_3px_0_hsl(var(--foreground))]" data-testid="link-certificate">
                  <span className="flex items-center gap-2 text-lg"><Award className="h-6 w-6" /> View your certificate</span> <ArrowRight className="h-6 w-6" />
                </Link>
              )}
              {p.finalQuizPassed && (
                <p className="mt-4 rounded-xl border-2 border-dashed border-foreground/60 p-3 text-sm" data-testid="text-await-production">
                  OJT finished. Your trainer or supervisor will move you to Production.
                </p>
              )}
            </>
          )}
        </div>
      </StaggerItem>}

      <StaggerItem>
        <h2 className="mb-3 font-display text-2xl font-bold">To do</h2>
        {(updates.isLoading || quizzes.isLoading) && <LoadingList rows={2} />}
        {updates.isError && <ErrorState error={updates.error} onRetry={() => updates.refetch()} />}
        {updates.data && quizzes.data && pendingUpdates.length + pendingQuizzes.length === 0 && (
          <EmptyState icon={CheckCircle2} title="All caught up" body="No pending updates or quizzes. Good work." />
        )}
        <div className="space-y-3">
          {pendingUpdates.map((u) => (
            <Link key={u.id} href={`/fo/updates/${u.id}`} className="logcard press flex min-h-20 items-center gap-3 p-4" data-testid={`card-update-${u.id}`}>
              <div className="min-w-0 flex-1">
                <div className="mb-1 flex flex-wrap items-center gap-2"><StatusPill map={UPDATE_STATUS} status={u.userStatus ?? "new"} /><Countdown deadline={u.deadline} /></div>
                <div className="truncate text-lg font-bold">{u.title}</div>
              </div>
              <ChevronRight className="h-6 w-6" />
            </Link>
          ))}
          {pendingQuizzes.map((q) => (
            <Link key={q.id} href={`/fo/quizzes/${q.id}`} className="logcard press flex min-h-20 items-center gap-3 p-4" data-testid={`card-quiz-${q.id}`}>
              <FileQuestion className="h-7 w-7 shrink-0" />
              <div className="min-w-0 flex-1">
                <div className="mb-1"><Countdown deadline={q.deadline} /></div>
                <div className="truncate text-lg font-bold">{q.title}</div>
              </div>
              <ChevronRight className="h-6 w-6" />
            </Link>
          ))}
        </div>
      </StaggerItem>
    </Stagger>
  );
}

export function FoJourney() {
  const { userId, user } = useSession();
  const progress = useMyProgress();
  const [unlocked, setUnlocked] = useState<number | null>(null);
  const p = progress.data;
  useEffect(() => {
    if (!p) return;
    const k = `fo-seen-day-${userId}`;
    const seen = Number(localStorage.getItem(k) ?? 1);
    if (p.currentDay > seen && p.currentDay <= 5) setUnlocked(p.currentDay);
    localStorage.setItem(k, String(p.currentDay));
  }, [p, userId]);

  if (user?.stage === "production") {
    return (
      <div>
        <PageTitle kicker="Five-day journey" title="On-the-job training" />
        <ProductionCard productionMovedAt={user.productionMovedAt} hasCert={!!p?.certificate} />
      </div>
    );
  }

  return (
    <div>
      <PageTitle kicker="Five-day journey" title="On-the-job training" sub="Each day unlocks once your trainer approves the day before. You can attach optional photos and videos to each check. Send reports as usual." />
      {progress.isLoading && <LoadingList rows={5} />}
      {progress.isError && <ErrorState error={progress.error} onRetry={() => progress.refetch()} />}
      {p && (
        <>
        <div className="relative">
          <div className="absolute bottom-6 left-[27px] top-6 w-1 rounded bg-foreground/20" />
          <motion.div className="absolute left-[27px] top-6 w-1 origin-top rounded bg-ok" initial={{ scaleY: 0 }} animate={{ scaleY: 1 }} style={{ height: `calc(${(Math.min(p.approvedCount, 4) / 4) * 100}% - 48px)` }} transition={{ duration: 0.9, ease: "easeOut" }} />
          <Stagger className="space-y-4">
            {p.days.map((d) => {
              const isCur = d.dayNumber === p.currentDay;
              const justUnlocked = unlocked === d.dayNumber;
              return (
                <StaggerItem key={d.dayNumber}>
                  <Link href={`/fo/ojt/day/${d.dayNumber}`} className="relative flex gap-4" data-testid={`card-day-${d.dayNumber}`}>
                    <motion.div
                      animate={justUnlocked ? { scale: [1, 1.35, 1], rotate: [0, -12, 12, 0] } : {}}
                      transition={{ duration: 0.9, delay: 0.5 }}
                      className={cn("z-10 grid h-14 w-14 shrink-0 place-items-center rounded-full border-[3px] border-foreground font-display text-2xl font-extrabold", DAY_STATUS[d.status].cls)}
                    >
                      {d.status === "approved" ? <CheckCircle2 className="h-7 w-7" /> : d.status === "locked" ? <Lock className="h-6 w-6" /> : d.dayNumber}
                    </motion.div>
                    <div className={cn("logcard press flex-1 p-4", d.status === "locked" && "opacity-60 shadow-none", isCur && "bg-accent/25")}>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-bold uppercase tracking-widest">Day {d.dayNumber}</span>
                        <StatusPill map={DAY_STATUS} status={d.status} testId={`status-day-${d.dayNumber}`} />
                        {isCur && <Pill className="border-foreground bg-foreground text-background">Today</Pill>}
                        {justUnlocked && (
                          <motion.span initial={{ opacity: 0, scale: 0.5 }} animate={{ opacity: 1, scale: 1 }} transition={{ delay: 0.6, type: "spring" }}>
                            <Pill className="border-foreground bg-ok text-ok-foreground"><Unlock className="h-3.5 w-3.5" /> Just unlocked</Pill>
                          </motion.span>
                        )}
                      </div>
                      <div className="mt-1 text-xl font-bold">{d.title}</div>
                      <div className="mt-1 text-sm text-muted-foreground">
                        {d.status === "locked" ? `Unlocks after Day ${d.dayNumber - 1} is approved` : d.status === "submitted" ? `Sent ${fmtDateTime(d.submittedAt)} — waiting for review` : d.status === "approved" ? `${d.percent != null ? `Scored ${pct(d.percent)}` : "Approved"} by ${d.reviewerName ?? "trainer"} · ${fmtDate(d.reviewedAt)}` : `${d.checked.length} of ${d.totalChecks} checks ticked`}
                      </div>
                      {d.status === "needs_redo" && d.comment && (
                        <div className="mt-2 rounded-lg border-l-4 border-destructive bg-destructive/10 p-2 text-[15px]"><b>{d.reviewerName ?? "Trainer"}:</b> {d.comment}</div>
                      )}
                    </div>
                  </Link>
                </StaggerItem>
              );
            })}
            <StaggerItem>
              <Link href="/fo/ojt/final-quiz" className="relative flex gap-4" data-testid="card-final-quiz">
                <div className={cn("z-10 grid h-14 w-14 shrink-0 place-items-center rounded-full border-[3px] border-foreground", p.finalQuizPassed ? "bg-ok text-ok-foreground" : p.finalQuizUnlocked ? "bg-accent" : "bg-muted")}>
                  {p.finalQuizUnlocked ? <Award className="h-7 w-7" /> : <Lock className="h-6 w-6" />}
                </div>
                <div className={cn("logcard press flex-1 p-4", !p.finalQuizUnlocked && "opacity-60 shadow-none")}>
                  <div className="font-mono text-xs font-bold uppercase tracking-widest">Final step</div>
                  <div className="mt-1 text-xl font-bold">Final OJT quiz & certificate</div>
                  <div className="mt-1 text-sm text-muted-foreground">
                    {p.finalQuizPassed ? `Passed${p.bestFinalScore != null ? ` · best ${Math.round(p.bestFinalScore)}%` : ""}` : p.finalQuizUnlocked ? "Unlocked — ready when you are" : "Unlocks once all five days are scored with an average of 90% or more"}
                  </div>
                </div>
              </Link>
            </StaggerItem>
          </Stagger>
        </div>
        <section className="logcard mt-8 p-5">
          <h2 className="mb-4 font-display text-2xl font-bold">Your scorecard</h2>
          <Scorecard progress={p} ready={p.readyForProduction} />
        </section>
        </>
      )}
    </div>
  );
}

export function FoDay() {
  const params = useParams<{ dayNumber: string }>();
  const n = Number(params.dayNumber);
  const { userId, user } = useSession();
  const progress = useMyProgress();
  const day = progress.data?.days.find((d) => d.dayNumber === n);
  const [checked, setChecked] = useState<string[]>([]);
  const initKey = useRef("");
  const qc = useQueryClient();
  const update = useUpdateOjtDayChecks();
  const submit = useSubmitOjtDay();
  const editable = day?.status === "in_progress" || day?.status === "needs_redo";
  const evidence = useDayEvidence(progress.data, n, editable && user?.stage === "ojt", submit.isPending);
  const refresh = useRefreshAll();
  const { toast } = useToast();

  useEffect(() => {
    if (!day) return;
    const k = `${userId}-${progress.data?.attemptNumber}-${n}-${day.status}`;
    if (initKey.current !== k) {
      initKey.current = k;
      setChecked(day.checked);
    }
  }, [day, n, userId, progress.data?.attemptNumber]);

  if (progress.isLoading) return <LoadingList rows={4} />;
  if (progress.isError) return <ErrorState error={progress.error} onRetry={() => progress.refetch()} />;
  if (!day) return <EmptyState icon={Lock} title="No such day" body="OJT has five days." action={<Link href="/fo/ojt" className="font-bold underline">Back to journey</Link>} />;


  // Count only ticks for sub-items on the current checklist.
  const ids = day.items.flatMap((i) => i.subcheckIds);
  const tickedCount = ids.filter((id) => checked.includes(id)).length;
  const allDone = ids.length > 0 && tickedCount === ids.length;

  const toggle = (key: string) => {
    const prev = checked;
    const next = checked.includes(key) ? checked.filter((k) => k !== key) : [...checked, key];
    setChecked(next);
    update.mutate(
      { userId, dayNumber: n, data: { checked: next } },
      {
        onSuccess: () => qc.invalidateQueries({ queryKey: getGetOjtProgressQueryKey(userId) }),
        onError: (e) => { setChecked(prev); toast({ title: "Not saved", description: errMsg(e), variant: "destructive" }); },
      },
    );
  };

  const send = () =>
    submit.mutate(
      { userId, dayNumber: n },
      {
        onSuccess: () => { refresh(); toast({ title: `Day ${n} sent for review`, description: "Your trainer will check it. You'll see the result here." }); },
        onError: (e) => {
          if (errStatus(e) === 409) void progress.refetch();
          toast({ title: "Could not submit", description: errMsg(e), variant: "destructive" });
        },
      },
    );

  return (
    <div className="pb-24">
      <Link href="/fo/ojt" className="mb-3 inline-flex min-h-11 items-center font-bold underline-offset-4 hover:underline" data-testid="link-back">&larr; All days</Link>
      <PageTitle kicker={`Day ${n} of 5`} title={day.title} action={<StatusPill map={DAY_STATUS} status={day.status} testId="status-day" />} />

      {day.status === "locked" && (
        <EmptyState icon={Lock} title="This day is still locked" body={`It opens as soon as your trainer approves Day ${n - 1}. Keep going on the current day.`} action={<Link href={`/fo/ojt/day/${progress.data!.currentDay}`} className="font-bold underline">Go to Day {progress.data!.currentDay}</Link>} />
      )}
      {day.status === "needs_redo" && (
        <div className="mb-5 rounded-2xl border-2 border-foreground bg-destructive p-4 text-destructive-foreground shadow-[4px_4px_0_hsl(var(--foreground))]" data-testid="banner-redo">
          <div className="flex items-center gap-2 font-display text-xl font-bold"><MessageSquareWarning className="h-6 w-6" /> Sent back by {day.reviewerName ?? "your trainer"}</div>
          {day.comment && <p className="mt-2 text-lg">"{day.comment}"</p>}
          <p className="mt-2 text-sm opacity-90">Send-backs used: {day.redoCount} of 2. Fix what's needed and submit again.</p>
        </div>
      )}
      {day.status === "submitted" && (
        <div className="mb-5 rounded-2xl border-2 border-foreground bg-info p-4 text-info-foreground" data-testid="banner-submitted">
          <div className="font-display text-xl font-bold">Waiting for review</div>
          <p>Submitted {fmtDateTime(day.submittedAt)}. This checklist is read-only until your trainer responds.</p>
        </div>
      )}
      {day.status === "approved" && (
        <motion.div initial={{ scale: 1.3, rotate: -8, opacity: 0 }} animate={{ scale: 1, rotate: -2, opacity: 1 }} transition={{ type: "spring", stiffness: 300, damping: 15 }} className="mb-5 inline-block rounded-xl border-4 border-ok px-4 py-2 font-display text-2xl font-extrabold uppercase text-ok" data-testid="banner-approved">
          Approved · {day.reviewerName} · {fmtDate(day.reviewedAt)}
        </motion.div>
      )}
      {day.status === "approved" && day.scores && <div className="mb-5"><DayScoreLine items={day.items} scores={day.scores} /></div>}
      {day.status === "approved" && day.comment && <div className="mb-5 rounded-lg bg-secondary p-3 text-[15px]"><b>{day.reviewerName ?? "Trainer"}:</b> {day.comment}</div>}

      {day.status !== "locked" && (
        <>
          <div className="mb-4 flex items-start gap-3 rounded-xl bg-secondary p-3 text-[15px]">
            <Camera className="mt-0.5 h-5 w-5 shrink-0" /> Photos and videos are optional (up to 500 MB each). Send reports as usual. Tick only what you actually did.
          </div>
          {day.status === "approved" && day.scores ? (
            <ScoreSheet evidence={evidence.render} items={day.items} checked={day.checked} scores={day.scores} />
          ) : (
            <Checklist evidence={evidence.render} items={day.items} checked={checked} editable={editable} onToggle={toggle} />
          )}
          {evidence.extra}
        </>
      )}

      {editable && (
        <div className="fixed inset-x-0 bottom-[68px] z-20 border-t-2 border-foreground bg-background/95 p-3 backdrop-blur">
          {evidence.incomplete && <p role="status" className="mb-1 text-center text-sm font-bold">Finish or remove incomplete uploads to submit.</p>}
          <div className="mx-auto flex max-w-3xl items-center gap-3">
            <div className="flex-1">
              <div className="h-3 overflow-hidden rounded-full border-2 border-foreground bg-card">
                <motion.div className="h-full bg-ok" animate={{ width: `${(tickedCount / Math.max(day.totalChecks, 1)) * 100}%` }} />
              </div>
              <div className="mt-1 font-mono text-xs font-bold">{tickedCount}/{day.totalChecks} ticked</div>
            </div>
            <Btn variant={allDone ? "accent" : "outline"} size="lg" disabled={!allDone || evidence.incomplete || update.isPending || submit.isPending} onClick={send} testId="button-submit-day">
              <Send className="h-5 w-5" /> {submit.isPending ? "Sending..." : "Submit for review"}
            </Btn>
          </div>
        </div>
      )}
    </div>
  );
}

export function FoFinalQuiz() {
  const { userId } = useSession();
  const progress = useMyProgress();
  const unlocked = !!progress.data?.finalQuizUnlocked;
  const quiz = useGetOjtFinalQuiz({ query: { enabled: unlocked, queryKey: getGetOjtFinalQuizQueryKey() } });
  if (progress.isLoading) return <LoadingList rows={3} />;
  if (progress.isError) return <ErrorState error={progress.error} onRetry={() => progress.refetch()} />;
  const p = progress.data!;
  return (
    <div>
      <PageTitle kicker="Final step" title="Final OJT quiz" sub={quiz.data ? `${quiz.data.questions.length} questions · pass mark ${quiz.data.passMark}%` : undefined} />
      {!unlocked ? (
        <EmptyState icon={Lock} title="Not unlocked yet" body={p.ojtComplete ? "Your OJT average is below 90%, so the final quiz stays locked." : `${p.approvedCount} of 5 days approved. The quiz opens when all five days are scored with an average of 90% or more.`} action={<Link href="/fo/ojt" className="font-bold underline">Back to journey</Link>} />
      ) : p.finalQuizPassed && p.certificate ? (
        <EmptyState icon={Award} title="You've already passed" body={`Best score ${Math.round(p.bestFinalScore ?? 0)}%.`} action={<Link href="/fo/certificate" className="font-bold underline">View certificate</Link>} />
      ) : quiz.isLoading ? (
        <SkeletonBlock className="h-80" />
      ) : quiz.isError ? (
        <ErrorState error={quiz.error} onRetry={() => quiz.refetch()} />
      ) : quiz.data ? (
        <QuizRunner quiz={quiz.data} userId={userId} />
      ) : null}
    </div>
  );
}

export function FoCertificate() {
  const { userId } = useSession();
  const cert = useGetUserCertificate(userId, { query: { enabled: userId > 0, retry: false, queryKey: getGetUserCertificateQueryKey(userId) } });
  const progress = useMyProgress();
  if (cert.isLoading) return <SkeletonBlock className="aspect-[1.414/1]" />;
  if (cert.isError && errStatus(cert.error) !== 404) return <ErrorState error={cert.error} onRetry={() => cert.refetch()} />;
  if (!cert.data) {
    const p = progress.data;
    return (
      <div>
        <PageTitle kicker="Certificate" title="Not earned yet" sub="Here's what's left between you and your certificate." />
        <div className="logcard space-y-3 p-5">
          {p?.days.map((d) => (
            <div key={d.dayNumber} className="flex items-center justify-between gap-3">
              <span className="font-bold">Day {d.dayNumber} · {d.title}</span>
              <StatusPill map={DAY_STATUS} status={d.status} />
            </div>
          ))}
          <div className="flex items-center justify-between gap-3 border-t-2 border-dashed pt-3">
            <span className="font-bold">Final OJT quiz</span>
            <Pill className={p?.finalQuizPassed ? "bg-ok text-ok-foreground border-ok" : p?.finalQuizUnlocked ? "bg-accent border-foreground" : "bg-muted border-border"}>
              {p?.finalQuizPassed ? "Passed" : p?.finalQuizUnlocked ? "Ready" : "Locked"}
            </Pill>
          </div>
        </div>
        {p?.finalQuizUnlocked && !p.finalQuizPassed && (
          <Link href="/fo/ojt/final-quiz" className="mt-5 inline-flex min-h-14 items-center gap-2 rounded-xl border-2 border-foreground bg-accent px-6 text-lg font-bold shadow-[3px_3px_0_hsl(var(--foreground))]">Take the final quiz <ArrowRight className="h-5 w-5" /></Link>
        )}
      </div>
    );
  }
  return (
    <div>
      <PageTitle kicker="Earned" title="Certificate of completion" action={<Btn variant="accent" onClick={() => window.print()} testId="button-print"><Printer className="h-5 w-5" /> Print / Save as PDF</Btn>} />
      <motion.div initial={{ opacity: 0, y: 30, rotate: -1 }} animate={{ opacity: 1, y: 0, rotate: 0 }} transition={{ type: "spring", stiffness: 120, damping: 16 }}>
        <CertificateView cert={cert.data} />
      </motion.div>
    </div>
  );
}
