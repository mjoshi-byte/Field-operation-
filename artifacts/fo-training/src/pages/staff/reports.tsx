import { useDailyAttendance } from "../attendance";
import { useState } from "react";
import { Download, RefreshCw } from "lucide-react";
import { useGetOjtOverview, useGetQuizReport, type FoOjtSummary, type QuizReportRow } from "@workspace/api-client-react";
import { Btn, ErrorState, inputCls, LoadingList, PageTitle } from "@/components/bits";
import { downloadCsv, sheetSafe } from "@/lib/sheet-file";

const dayIST = (date: Date) => date.toLocaleDateString("sv-SE", { timeZone: "Asia/Kolkata" });
const timeIST = (date: Date) => date.toLocaleTimeString("en-GB", { timeZone: "Asia/Kolkata" });
const score = (n: number | null) => n == null ? "—" : `${Math.round(n)}%`;
const quizHeaders = ["Name", "City", "Result", "Best score", "Attempts", "Quiz", "Group", "FO ID", "Last attempt (IST)", "Quiz ID"];
const ojtHeaders = ["Name", "City", "Attendance", "First login (IST)", "Days approved", "OJT average", "Final quiz", "Best final score", "Progress", "FO ID", "IC", "Attendance date (IST)", "Total login days"];

function quizRow(q: QuizReportRow) {
  const last = q.lastAttempt && new Date(q.lastAttempt);
  return [q.name, q.city, q.result, score(q.best), String(q.attempts), q.title, q.group, q.foCode || "—",
    last ? `${dayIST(last)} ${timeIST(last)}` : "—", String(q.quizId)];
}

function ojtRow(f: FoOjtSummary, date: string, status: string) {
  const times = f.ojtLogins ?? [];
  const login = times.find(t => dayIST(new Date(t)) === date);
  const unlocked = f.ojtComplete && (f.averagePercent == null || f.ojtResult === "pass");
  const final = f.finalQuizPassed ? "Passed" : f.bestFinalScore != null ? "Failed" : unlocked ? "Pending" : "Locked";
  const progress = f.readyForProduction ? "Ready for Production" : f.ojtComplete ? "OJT complete" : `Day ${f.currentDay}`;
  return [f.name, f.city, status, login ? timeIST(new Date(login)) : "—",
    `${f.approvedCount} of 5`, score(f.averagePercent), final, score(f.bestFinalScore), progress,
    f.foCode || "—", f.icName || "—", date, String(times.length)];
}

export function StaffReports() {
  const [quiz, setQuiz] = useState(true);
  return <div className="space-y-5">
    <PageTitle kicker="Staff" title="Reports & Downloads" />
    <div className="flex flex-wrap gap-3">
      {["Quiz results", "OJT progress & attendance"].map((label, i) => (
        <button key={label} aria-pressed={quiz === (i === 0)} onClick={() => setQuiz(i === 0)}
          className="min-h-11 rounded-xl border-2 border-foreground bg-card px-4 font-bold aria-pressed:bg-foreground aria-pressed:text-background">{label}</button>
      ))}
    </div>
    {quiz ? <QuizReport /> : <OjtReport />}
  </div>;
}

function QuizReport() {
  const q = useGetQuizReport();
  const [id, setId] = useState("");
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  if (!q.data) return <LoadingList />;
  const quizzes = new Map(q.data.map(r => [r.quizId, r.title]));
  const rows = q.data.filter(r => !id || String(r.quizId) === id).map(quizRow);
  return <ReportTable key={id} rows={rows} headers={quizHeaders} filename={`quiz-results-${id || "all"}-${dayIST(new Date())}`}
    refresh={() => q.refetch()} refreshing={q.isFetching} note="One row per person per quiz. Results use the best score across all attempts."
    filter={<label className="min-w-0">Quiz<select className={inputCls} value={id} onChange={e => setId(e.target.value)}>
      <option value="">All quizzes</option>{[...quizzes].map(([key, title]) => <option key={key} value={key}>{title} · #{key}</option>)}
    </select></label>} />;
}

function OjtReport() {
  const q = useGetOjtOverview();
  const today = dayIST(new Date());
  const [date, setDate] = useState(today);
  const att = useDailyAttendance(date, "ojt");
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  if (!q.data) return <LoadingList />;
  if (att.isError) return <ErrorState error={att.error} onRetry={() => att.refetch()} />;
  if (!att.data) return <LoadingList />;
  const statuses = new Map(att.data.records.map(r => [r.userId, r.status]));
  const rows = q.data.fos.filter(f => f.stage === "ojt").map(f => ojtRow(f, date, statuses.get(f.userId) ?? "—"));
  return <ReportTable rows={rows} headers={ojtHeaders} filename={`ojt-attendance-${date}`}
    refresh={() => {q.refetch(); att.refetch();}} refreshing={q.isFetching || att.isFetching} note="Current OJT roster and progress. Only attendance and first login depend on the selected date."
    filter={<label className="min-w-0">Attendance date (IST)<input className={inputCls} type="date" max={today} value={date} onChange={e => setDate(e.target.value && e.target.value <= today ? e.target.value : today)} /></label>} />;
}

function ReportTable({ rows, headers, filename, filter, refresh, refreshing, note }: {
  rows: string[][]; headers: string[]; filename: string; filter: React.ReactNode; refresh: () => void; refreshing: boolean; note: string;
}) {
  const [city, setCity] = useState("");
  const [status, setStatus] = useState("");
  const [limit, setLimit] = useState(50);
  const cities = [...new Set(rows.map(r => r[1]))].sort();
  const statuses = headers === quizHeaders ? ["Passed", "Failed", "Pending", "Locked"] : ["Present", "No login recorded"];
  const visible = rows.filter(r => (!city || city === r[1]) && (!status || status === r[2]));
  function download() {
    downloadCsv(`${filename}.csv`, [headers, ...visible.map(row => row.map(v => /^[\s\uFEFF]*[=+@-]/.test(v) ? `'${v}` : sheetSafe(v)))]);
  }
  return <section className="logcard min-w-0 space-y-4 p-4">
    <div className="grid gap-3 text-sm font-bold lg:grid-cols-3">
      {filter}
      <label className="min-w-0">City<select className={inputCls} value={city} onChange={e => setCity(e.target.value)}>
        <option value="">All cities</option>{cities.map(c => <option key={c}>{c}</option>)}
      </select></label>
      <label className="min-w-0">{headers[2]}<select className={inputCls} value={status} onChange={e => setStatus(e.target.value)}>
        <option value="">All statuses</option>{statuses.map(s => <option key={s}>{s}</option>)}
      </select></label>
    </div>
    <p className="text-sm text-muted-foreground">{note}</p>
    <div className="flex flex-wrap items-center gap-3">
      <strong className="mr-auto" aria-live="polite">{visible.length} matching rows</strong>
      <Btn variant="outline" onClick={refresh} disabled={refreshing}><RefreshCw className="h-4 w-4" />Refresh</Btn>
      <Btn onClick={download} disabled={!visible.length || refreshing} testId="download-report"><Download className="h-4 w-4" />Download CSV</Btn>
    </div>
    {!visible.length ? <p className="py-6 text-center">No records match these filters.</p> : <>
      <div tabIndex={0} className="max-h-[60vh] overflow-auto rounded-lg border" aria-label="Report preview">
        <table className="w-full whitespace-nowrap text-left text-sm">
          <thead className="sticky top-0 bg-foreground text-background"><tr>{headers.map(h => <th key={h} className="p-3">{h}</th>)}</tr></thead>
          <tbody>{visible.slice(0, limit).map((row, i) => <tr key={i} className="border-t even:bg-muted/50">{row.map((v, j) => <td className={j === 2 ? "p-3 font-bold" : "p-3"} key={j}>{v}</td>)}</tr>)}</tbody>
        </table>
      </div>
      {visible.length > limit && <div className="flex flex-wrap items-center gap-3 text-sm"><Btn variant="outline" onClick={() => setLimit(limit + 50)}>Show more</Btn>Previewing {limit} rows. CSV includes all {visible.length} matches.</div>}
    </>}
  </section>;
}
