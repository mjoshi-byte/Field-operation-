import { useEffect, useState } from "react";
import { Download, IndianRupee } from "lucide-react";
import { useGetRigMediaConfig, getGetRigMediaConfigQueryKey, useGetRigPenalties, getGetRigPenaltiesQueryKey } from "@workspace/api-client-react";
import { Btn, EmptyState, ErrorState, PageTitle, SkeletonBlock, Stat, inputCls } from "@/components/bits";
import { downloadCsv } from "@/lib/sheet-file";
import { cn } from "@/lib/utils";

/**
 * Rig penalties: each rig day runs 9 AM to 9 AM; when it ends, every IC that sent anything is charged ₹250 per item
 * not sent. Admins and viewers only. **Why:** the user asked for this dashboard (December 2026).
 */
const RANGES = [
  { key: "today", label: "Today", days: 0 },
  { key: "7", label: "Last 7 days", days: 6 },
  { key: "30", label: "Last 30 days", days: 29 },
] as const;

/** Today's rig day (before 9 AM India time = yesterday), minus `back` days. */
function rigDay(back = 0) {
  const ist = new Date(Date.now() + 330 * 60_000);
  const d = new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate() - (ist.getUTCHours() < 9 ? 1 : 0) - back));
  return d.toISOString().slice(0, 10);
}
const fmtDay = (ymd: string) => new Date(`${ymd}T12:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
const rupees = (n: number) => `₹${n.toLocaleString("en-IN")}`;
const sel = cn(inputCls, "min-h-11 w-auto py-1.5 text-[15px]");

export function StaffRigPenalties() {
  const cfg = useGetRigMediaConfig({ query: { queryKey: getGetRigMediaConfigQueryKey() } });
  const [range, setRange] = useState<string>("7");
  const [city, setCity] = useState("");
  const [search, setSearch] = useState("");
  const [q, setQ] = useState("");
  useEffect(() => { const t = setTimeout(() => setQ(search.trim()), 300); return () => clearTimeout(t); }, [search]);
  const days = RANGES.find((r) => r.key === range)?.days ?? 6;
  const params = { from: rigDay(days), to: rigDay(0), city: city || undefined, search: q || undefined };
  const data = useGetRigPenalties(params, { query: { queryKey: getGetRigPenaltiesQueryKey(params), refetchInterval: 60_000 } });
  const d = data.data;

  const exportCsv = () => {
    if (!d) return;
    downloadCsv(`rig-penalties-${d.from}-to-${d.to}.csv`, [
      ["Rig day", "City", "IC number", "IC name", "FO", "FO ID", "Items sent", "Missing items", "Penalty (₹)", "Status"],
      ...d.days.map((x) => [x.rigDay, x.city, x.icNumber, x.icName ?? "", x.foName, x.foCode ?? "", `${x.sent}/${x.sent + x.missing.length}`, x.missing.join("; "), String(x.penalty), x.open ? "Open until 9 AM" : "Closed"]),
    ]);
  };

  return (
    <div>
      <PageTitle
        kicker="Rig media"
        title="Rig penalties"
        sub={<>Each rig day runs 9 AM to 9 AM. When it ends, every IC that started that day is checked: each of the 10 items (8 before 23 Dec) not sent (or sent back by QA and not sent again) costs {rupees(d?.penaltyPerItem ?? 250)}. Items waiting for review count as sent.</>}
        action={<Btn variant="outline" onClick={exportCsv} disabled={!d?.days.length} testId="button-penalties-csv"><Download className="h-4 w-4" /> Download CSV</Btn>}
      />

      <div className="mb-5 flex flex-wrap gap-2">
        <select value={range} onChange={(e) => setRange(e.target.value)} className={sel} data-testid="select-penalty-range">
          {RANGES.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}
        </select>
        <select value={city} onChange={(e) => setCity(e.target.value)} className={sel} data-testid="select-penalty-city">
          <option value="">All cities</option>
          {cfg.data?.cities.map((c) => <option key={c.name} value={c.name}>{c.name}</option>)}
        </select>
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="IC number, IC name or FO" className={cn(sel, "w-64")} data-testid="input-penalty-search" />
      </div>

      {data.isLoading && <SkeletonBlock className="h-80" />}
      {data.isError && <ErrorState error={data.error} onRetry={() => data.refetch()} />}
      {d && (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Stat label="ICs started" value={d.totals.icsStarted} testId="stat-ics-started" />
            <Stat label="All items sent" value={d.totals.icsComplete} tone="ok" testId="stat-ics-complete" />
            <Stat label="Items missing" value={d.totals.missingItems} testId="stat-missing" />
            <Stat label="Total penalty" value={rupees(d.totals.penalty)} tone={d.totals.penalty ? "danger" : "card"} testId="stat-penalty" />
          </div>
          <p className="mt-2 text-sm text-muted-foreground">Finished rig days {fmtDay(d.from)} to {fmtDay(d.to)}. Penalties count from {fmtDay(d.startDay)}; today's rig day shows as open until 9 AM.</p>

          {!d.days.length ? (
            <div className="mt-6"><EmptyState icon={IndianRupee} title="No rig uploads in these days" body="ICs show here once an FO sends their first item." /></div>
          ) : (
            <>
              <h2 className="mb-2 mt-7 font-display text-xl font-extrabold">By FO</h2>
              <div className="overflow-x-auto rounded-xl border-2 border-foreground bg-card">
                <table className="w-full min-w-[640px] text-[15px]" data-testid="table-penalty-fo">
                  <thead><tr className="border-b-2 border-foreground text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="p-3">FO</th><th className="p-3">City</th><th className="p-3 text-right">Rig days</th><th className="p-3 text-right">Incomplete</th><th className="p-3 text-right">Items missing</th><th className="p-3 text-right">Penalty</th>
                  </tr></thead>
                  <tbody>
                    {d.byFo.map((f) => (
                      <tr key={`${f.foName}-${f.foCode}`} className="border-b border-border last:border-0">
                        <td className="p-3"><b>{f.foName}</b>{f.foCode && <span className="text-muted-foreground"> · {f.foCode}</span>}</td>
                        <td className="p-3">{f.city}</td>
                        <td className="p-3 text-right tabular-nums">{f.rigDays}</td>
                        <td className="p-3 text-right tabular-nums">{f.incomplete}</td>
                        <td className="p-3 text-right tabular-nums">{f.missingItems}</td>
                        <td className={cn("p-3 text-right font-extrabold tabular-nums", f.penalty && "text-destructive")}>{rupees(f.penalty)}</td>
                      </tr>
                    ))}
                    {!d.byFo.length && <tr><td colSpan={6} className="p-3 text-muted-foreground">No finished rig days yet.</td></tr>}
                  </tbody>
                </table>
              </div>

              <h2 className="mb-2 mt-7 font-display text-xl font-extrabold">By rig day</h2>
              <div className="overflow-x-auto rounded-xl border-2 border-foreground bg-card">
                <table className="w-full min-w-[760px] text-[15px]" data-testid="table-penalty-days">
                  <thead><tr className="border-b-2 border-foreground text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="p-3">Rig day</th><th className="p-3">City</th><th className="p-3">IC</th><th className="p-3">FO</th><th className="p-3 text-right">Sent</th><th className="p-3">Missing items</th><th className="p-3 text-right">Penalty</th>
                  </tr></thead>
                  <tbody>
                    {d.days.map((x) => (
                      <tr key={`${x.rigDay}-${x.city}-${x.icNumber}`} className="border-b border-border align-top last:border-0">
                        <td className="whitespace-nowrap p-3">{fmtDay(x.rigDay)}</td>
                        <td className="p-3">{x.city}</td>
                        <td className="whitespace-nowrap p-3"><b>{x.icNumber}</b>{x.icName && <span className="text-muted-foreground"> · {x.icName}</span>}</td>
                        <td className="p-3">{x.foName}</td>
                        <td className="p-3 text-right tabular-nums">{x.sent}/{x.sent + x.missing.length}</td>
                        <td className="p-3">
                          {x.open ? <span className="text-muted-foreground">Open until 9 AM{x.missing.length ? ` · ${x.missing.length} still to send` : " · all sent"}</span>
                            : x.missing.length ? <span className="flex flex-wrap gap-1">{x.missing.map((m) => <span key={m} className="rounded-md bg-destructive/10 px-1.5 py-0.5 text-[13px] font-bold text-destructive">{m}</span>)}</span>
                            : <span className="font-bold text-ok">All sent</span>}
                        </td>
                        <td className={cn("p-3 text-right font-extrabold tabular-nums", x.penalty && "text-destructive")}>{x.open ? "–" : rupees(x.penalty)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}
