import { Link, useLocation, useParams, useSearch } from "wouter";
import { BookOpen, ChevronRight, FileQuestion, Trophy } from "lucide-react";
import {
  useGetQuiz, getGetQuizQueryKey, useListQuizzes, getListQuizzesQueryKey, useGetSupervisorLeaderboard,
} from "@workspace/api-client-react";
import { useSession } from "@/lib/session";
import { cn } from "@/lib/utils";
import { EmptyState, ErrorState, LoadingList, PageTitle, Pill, SkeletonBlock, Stagger, StaggerItem } from "@/components/bits";
import { QuizRunner } from "@/components/quiz-runner";
import { LibraryBrowser } from "@/components/library-browser";

type Tab = "quizzes" | "leaderboard" | "documents";

/**
 * Supervisor page: supervisor-only quizzes (supervisors take them here), the supervisor leaderboard,
 * and Library documents marked "Supervisors only" (no acknowledge step). Admins and trainers see it too.
 */
export function StaffSupervisor() {
  const { user } = useSession();
  const isSup = user?.role === "supervisor";
  const tabs: { key: Tab; label: string; icon: typeof Trophy }[] = [
    ...(isSup ? [{ key: "quizzes" as Tab, label: "My quizzes", icon: FileQuestion }] : []),
    { key: "leaderboard", label: "Leaderboard", icon: Trophy },
    { key: "documents", label: "Documents", icon: BookOpen },
  ];
  const search = new URLSearchParams(useSearch());
  const [, nav] = useLocation();
  const asked = search.get("tab") as Tab | null;
  const tab = tabs.some((t) => t.key === asked) ? asked! : tabs[0].key;
  return (
    <div>
      <PageTitle kicker="Supervisors" title="Supervisor corner" sub="Quizzes and documents for supervisors only. FOs never see these." />
      <div className="mb-5 flex gap-2 overflow-x-auto pb-1" role="tablist">
        {tabs.map((t) => (
          <button
            key={t.key}
            role="tab"
            aria-selected={tab === t.key}
            onClick={() => nav(`/staff/supervisor?tab=${t.key}`, { replace: true })}
            className={cn("inline-flex min-h-11 shrink-0 items-center gap-2 rounded-full border-2 border-foreground px-4 font-bold", tab === t.key ? "bg-foreground text-background" : "bg-card")}
            data-testid={`tab-supervisor-${t.key}`}
          >
            <t.icon className="h-4 w-4" /> {t.label}
          </button>
        ))}
      </div>
      {tab === "quizzes" && <MyQuizzes />}
      {tab === "leaderboard" && <Leaderboard />}
      {tab === "documents" && <LibraryBrowser onlySupervisor />}
    </div>
  );
}

function MyQuizzes() {
  const { userId } = useSession();
  const q = useListQuizzes({ userId }, { query: { enabled: userId > 0, queryKey: getListQuizzesQueryKey({ userId }) } });
  const list = q.data ?? [];
  if (q.isLoading) return <LoadingList />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  if (!list.length) return <EmptyState icon={FileQuestion} title="No supervisor quizzes yet" body="Trainers and admins post them on the Quizzes page." />;
  return (
    <Stagger className="space-y-3">
      {list.map((z) => (
        <StaggerItem key={z.id}>
          <Link href={`/staff/supervisor/quizzes/${z.id}`} className="logcard press flex min-h-24 items-center gap-3 p-4" data-testid={`card-sup-quiz-${z.id}`}>
            <div className="min-w-0 flex-1">
              <div className="mb-1.5">
                {z.passed ? <Pill className="border-ok bg-ok text-ok-foreground">Passed</Pill> : (z.attemptCount ?? 0) > 0 ? <Pill className="border-destructive bg-destructive text-destructive-foreground">Not passed</Pill> : <Pill className="border-foreground bg-accent">To do</Pill>}
              </div>
              <div className="text-lg font-bold">{z.title}</div>
              <div className="text-sm text-muted-foreground">{z.questionCount} questions · pass {z.passMark}%{z.bestScore != null ? ` · best ${Math.round(z.bestScore)}%` : ""}</div>
            </div>
            <ChevronRight className="h-6 w-6" />
          </Link>
        </StaggerItem>
      ))}
    </Stagger>
  );
}

function Leaderboard() {
  const { userId } = useSession();
  const q = useGetSupervisorLeaderboard();
  if (q.isLoading) return <LoadingList />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const rows = q.data ?? [];
  if (!rows.length) return <EmptyState icon={Trophy} title="No supervisors yet" body="Add supervisors on the People page." />;
  const total = rows[0].quizzesAssigned;
  return (
    <div className="logcard overflow-hidden">
      <div className="border-b-2 border-foreground/20 px-4 py-3 text-sm text-muted-foreground">
        Ranked by supervisor quizzes passed, then average best score · {total} quiz{total === 1 ? "" : "zes"} so far
      </div>
      <ol>
        {rows.map((r) => (
          <li key={r.userId} className={cn("flex items-center gap-3 border-b border-foreground/10 px-4 py-3 last:border-b-0", r.userId === userId && "bg-accent/30")} data-testid={`row-sup-rank-${r.userId}`}>
            <span className={cn("grid h-10 w-10 shrink-0 place-items-center rounded-full border-2 border-foreground font-mono font-bold", r.rank <= 3 && r.quizzesPassed > 0 ? "bg-accent text-accent-foreground" : "bg-card")}>{r.rank}</span>
            <div className="min-w-0 flex-1">
              <div className="truncate font-bold">{r.name}{r.userId === userId ? " (you)" : ""}</div>
              <div className="text-sm text-muted-foreground">{r.city}</div>
            </div>
            <div className="shrink-0 text-right">
              <div className="font-bold">{r.quizzesPassed}/{r.quizzesAssigned} passed</div>
              <div className="text-sm text-muted-foreground">{r.averageScore != null ? `avg ${r.averageScore}%` : "not started"}</div>
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}

export function StaffSupervisorQuiz() {
  const params = useParams<{ quizId: string }>();
  const id = Number(params.quizId);
  const { userId, user } = useSession();
  const q = useGetQuiz(id, { query: { enabled: id > 0, queryKey: getGetQuizQueryKey(id) } });
  return (
    <div>
      <Link href="/staff/supervisor" className="mb-3 inline-flex min-h-11 items-center font-bold hover:underline">&larr; Supervisor corner</Link>
      {q.isLoading && <SkeletonBlock className="h-80" />}
      {q.isError && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      {q.data && (
        <>
          <PageTitle kicker={`Pass mark ${q.data.passMark}%`} title={q.data.title} sub={q.data.description ?? undefined} />
          {user?.role === "supervisor" ? <QuizRunner quiz={q.data} userId={userId} /> : <EmptyState icon={FileQuestion} title="Only supervisors take this quiz" />}
        </>
      )}
    </div>
  );
}
