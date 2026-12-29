import { useState } from "react";
import { ChevronDown, Trophy } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { getFoOjtLeaderboard, getFoProductionLeaderboard, type LeaderboardEntry, type ProductionLeaderboardEntry } from "@workspace/api-client-react";
import { ErrorState, LoadingList } from "@/components/bits";

export function FoLeaderboard({ stage, userId }: { stage: "ojt" | "production"; userId: number }) {
  const [open, setOpen] = useState(false);
  const ojt = stage === "ojt";
  const board = useQuery<(LeaderboardEntry | ProductionLeaderboardEntry)[]>({
    queryKey: ["fo-leaderboard", stage, userId],
    queryFn: ({ signal }) => ojt ? getFoOjtLeaderboard({ signal }) : getFoProductionLeaderboard({ signal }),
    enabled: open,
    retry: false,
    gcTime: 0,
  });
  const rows = board.data ?? [];
  const mine = rows.find(r => r.userId === userId);
  return (
    <section className="logcard overflow-hidden" data-testid={`leaderboard-${stage}`}>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex min-h-14 w-full items-center gap-3 px-4 py-3 text-left font-display text-lg font-bold">
        <Trophy className="h-5 w-5 shrink-0 text-primary" />
        <span className="flex-1">{ojt ? "OJT" : "Production"} leaderboard</span>
        <ChevronDown className={open ? "rotate-180" : ""} />
      </button>
      {open && <div className="border-t">
        {board.isError ? <ErrorState error={board.error} onRetry={() => board.refetch()} /> : board.isLoading ? <LoadingList /> : !rows.length ? <p className="p-4">No rankings yet.</p> : <>
          <div className="bg-muted p-4">
            {mine && <p className="font-bold">Your rank: #{mine.rank} of {rows.length}</p>}
            <p className="text-sm text-muted-foreground">{ojt ? "Ranked by days approved, then fewer redos." : "Ranked by quizzes passed, then updates acknowledged, then average quiz score."}</p>
          </div>
          <ol className="max-h-[50vh] divide-y overflow-y-auto" tabIndex={0} aria-label="Rankings">
            {rows.map(r => <li key={r.userId} className={`flex items-center gap-3 px-4 py-3 ${r.userId === userId ? "bg-primary/10" : ""}`}>
              <span className="min-w-9 font-mono font-bold">#{r.rank}</span>
              <div className="min-w-0 break-words">
                <p className="font-bold">{r.name}{r.userId === userId && " (You)"}</p>
                <p className="text-sm text-muted-foreground">{r.city} · {"approvedCount" in r
                  ? `${r.approvedCount}/5 days approved · ${r.redoCount} redos`
                  : `${r.quizzesPassed}/${r.quizzesAssigned} quizzes passed · ${r.updatesAcknowledged}/${r.updatesAssigned} updates acknowledged${r.averageScore == null ? "" : ` · ${r.averageScore}% average`}`}</p>
              </div>
            </li>)}
          </ol>
        </>}
      </div>}
    </section>
  );
}
