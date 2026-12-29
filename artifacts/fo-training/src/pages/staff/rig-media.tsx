import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, ExternalLink, Eye, Inbox, Loader2, Play, RefreshCw } from "lucide-react";
import {
  useGetRigMediaConfig, getGetRigMediaConfigQueryKey, useListRigMedia, getListRigMediaQueryKey, useApproveRigMedia, useRejectRigMedia,
  useCheckRigDriveAccess, type ListRigMediaStatus, type RigMediaItem,
} from "@workspace/api-client-react";
import { ErrorState, SkeletonBlock } from "@/components/bits";
import { fmtBytes } from "@/components/library-browser";
import { useToast } from "@/hooks/use-toast";
import { useSession } from "@/lib/session";
import { errMsg, fmtDateTime } from "@/lib/fmt";
import { cn } from "@/lib/utils";
import { Kicker, RIG } from "@/pages/fo/rig-media";
import { ReviewVideo } from "./review-video";
import { ReviewPhoto } from "./review-photo";

// Same layout as the user's old Rig Media Portal review page. **Why:** the user asked QA to get a page like it.
const TABS: { key: ListRigMediaStatus; label: string }[] = [
  { key: "pending", label: "Pending review" },
  { key: "rejected", label: "Needs correction" },
  { key: "approved", label: "Approved & saved" },
  { key: "all", label: "All submissions" },
];
const BADGE: Record<string, { label: string; cls: string }> = {
  pending: { label: "Pending review", cls: "bg-[#fff4d6] text-[#8a5a00]" },
  saving: { label: "Saving to Drive", cls: "bg-[#eef6f3] text-[#1d5c54]" },
  approved: { label: "Approved & saved", cls: "bg-[#dff3ea] text-[#1d5c54]" },
  expired: { label: "Expired · counts as sent", cls: "bg-slate-100 text-slate-700" },
  rejected: { label: "Needs correction", cls: "bg-[#fde4e1] text-[#a12a1c]" },
};
const REASONS = ["Video too dark", "Wrong item", "Rig not visible", "Too short", "Blurry photo", "Wrong IC number"];
const ctl = "h-9 rounded-lg border bg-white px-3 text-[13px] font-bold outline-none";

// 09:00 IST is 03:30 UTC, including across month and year boundaries.
function currentRigDay() {
  return new Date(Date.now() - 210 * 60_000).toISOString().slice(0, 10);
}

const folderStatus = {
  writable: "Can add files",
  denied: "Check folder location and Editor access",
  unavailable: "Could not verify. Try again later.",
  reconnect: "Ask an admin to reconnect the shared account.",
};

function DriveAccessCheck({ city }: { city: string }) {
  const check = useCheckRigDriveAccess();
  const checkingAll = check.isPending && check.variables.data.allCities;
  const results = check.data?.results;
  return (
    <>
      <button type="button" className={`${ctl} h-11 disabled:opacity-60`} disabled={check.isPending}
        onClick={() => check.mutate({ data: { city: city || undefined } })} data-testid="button-check-drive-access">
        {check.isPending && !checkingAll ? "Checking access…" : city ? "Check access" : "Check company folder"}
      </button>
      {!city && <button type="button" className={`${ctl} h-11 disabled:opacity-60`} disabled={check.isPending}
        onClick={() => check.mutate({ data: { allCities: true } })} data-testid="button-check-all-city-folders">
        {checkingAll ? "Checking all city folders…" : "Check all city folders"}
      </button>}
      {check.isError && <p className="order-last basis-full font-bold text-destructive" role="alert">{errMsg(check.error)}</p>}
      {results ? <div className="order-last basis-full" role="status">
        <p className="font-bold">The shared account can add files to the company folder and {results.filter(r => r.status === "writable").length} of {results.length} city folders.</p>
        <ul className="mt-2 grid gap-2 sm:grid-cols-2">
          {results.map(r => <li key={r.city} className={r.status === "writable" ? "" : "text-destructive"}>
            <strong>{r.city}:</strong> {folderStatus[r.status]}
          </li>)}
        </ul>
      </div> : check.data && <p className="order-last basis-full font-bold" role="status">
        {check.data.city
          ? `The shared account can add files to the company folder and its ${check.data.city} folder.`
          : "The shared account can add files to the company folder. City folders were not checked."}
      </p>}
    </>
  );
}

export function StaffRigMedia() {
  const { user } = useSession();
  const queryClient = useQueryClient();
  useEffect(() => {
    if (typeof EventSource === "undefined") return;
    let stream: EventSource | undefined;
    function connect() {
      stream?.close();
      if (document.hidden) return;
      stream = new EventSource(`${import.meta.env.BASE_URL}api/rig-media/events`);
      stream.onmessage = () => {
        void queryClient.invalidateQueries({queryKey: getListRigMediaQueryKey()});
      };
    }
    connect();
    document.addEventListener("visibilitychange", connect);
    return () => { stream?.close(); document.removeEventListener("visibilitychange", connect); };
  }, [queryClient]);
  // Supervisors and viewers can look and open Drive, but not approve or send back. **Why:** the user asked supervisors to check rig media and Drive (December 2026).
  const viewOnly = user?.role === "supervisor" || user?.role === "viewer";
  const cfg = useGetRigMediaConfig({ query: { queryKey: [...getGetRigMediaConfigQueryKey(), user?.id], refetchOnMount: "always", refetchOnWindowFocus: true } });
  const qa = user?.role === "qa";
  const [city, setCity] = useState<string | null>(qa ? "" : null);
  const queue = useRef<HTMLElement>(null);
  const [dayFilter, setDayFilter] = useState("all");
  const [customDate, setCustomDate] = useState("");
  const [rigDay, setRigDay] = useState(currentRigDay);
  useEffect(() => {
    const tick = () => setRigDay(currentRigDay());
    const timer = setInterval(tick, 15000);
    document.addEventListener("visibilitychange", tick);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", tick); };
  }, []);
  const [tab, setTab] = useState<ListRigMediaStatus>("pending");
  const [search, setSearch] = useState("");
  const [q, setQ] = useState("");
  const [icName, setIcName] = useState("");
  useEffect(() => { const t = setTimeout(() => setQ(search.trim()), 300); return () => clearTimeout(t); }, [search]);
  useEffect(() => { if (city === null && cfg.data) setCity(cfg.data.defaultCity ?? ""); }, [cfg.data, city]);

  const [offset, setOffset] = useState(0);
  useEffect(() => setOffset(0), [dayFilter, customDate, rigDay, city, tab, q, icName]);
  const params = { offset, date: dayFilter === "today" ? rigDay : dayFilter === "custom" ? customDate || undefined : undefined, city: city || undefined, status: tab, search: q || undefined, icName: icName || undefined };
  // IC names to filter by: the chosen city's names, or every city's names for "All cities".
  const nameOptions = [...new Set(city ? cfg.data?.icNames[city] ?? [] : Object.values(cfg.data?.icNames ?? {}).flat())].sort((a, b) => a.localeCompare(b));
  const list = useListRigMedia(params, {
    request: { cache: "no-store" },
    query: {
      enabled: city !== null, queryKey: getListRigMediaQueryKey(params),
      refetchOnWindowFocus: "always", refetchOnReconnect: "always", refetchOnMount: "always",
      refetchInterval: query => query.state.data?.items.some(i => i.status === "saving") ? 4000 : qa ? 10000 : 30000,
    },
  });
  const items = list.data?.items ?? [];
  const counts = list.data?.counts;
  const total = counts?.[tab] ?? 0;
  useEffect(() => {
    if (counts && offset && offset >= total) setOffset(Math.max(0, offset - 300));
  }, [counts, offset, total]);
  const latest = offset ? undefined : items[0];
  const filtered = !!(offset || city || search || q || icName || dayFilter !== "all" || tab !== "pending");
  function showNewest() {
    setOffset(0); setCity(""); setSearch(""); setQ(""); setIcName(""); setTab("pending"); setDayFilter("all");
    if (!filtered) void list.refetch();
    queue.current?.scrollIntoView({ behavior: "smooth" });
  }
  const pages = total > 300 && (
    <div className="my-3 flex flex-wrap items-center justify-between gap-2 text-sm font-bold" style={{ color: RIG.teal }}>
      <button className="min-h-11 disabled:opacity-40" disabled={!offset} onClick={() => { setOffset(offset - 300); queue.current?.scrollIntoView(); }}>← Newer</button>
      <span>{offset + 1}–{offset + items.length} of {total}</span>
      <button className="min-h-11 disabled:opacity-40" disabled={offset + 300 >= total} onClick={() => { setOffset(offset + 300); queue.current?.scrollIntoView(); }}>Older →</button>
    </div>
  );
  const cityCfg = cfg.data?.cities.find((c) => c.name === city);

  const citySelect = (
    <select value={city ?? ""} onChange={(e) => { setCity(e.target.value); setIcName(""); }} className="h-9 rounded-full border px-3 text-[13px] font-bold outline-none" style={{ borderColor: "#9cc9bb", background: RIG.soft, color: RIG.ink }} data-testid="select-review-city">
      <option value="">All cities</option>
      {cfg.data?.cities.map((c) => <option key={c.name} value={c.name}>{c.name}</option>)}
    </select>
  );

  return (
    <div className="mx-auto w-full min-w-0 max-w-[1200px] text-[14px]" style={{ color: RIG.ink }}>
      <Kicker>Media review</Kicker>
      <h1 className="mt-1 text-[32px] font-black leading-tight">{city ? `${city} submissions` : "All submissions"}</h1>
      <p className="mt-1 max-w-xl text-[14px]" style={{ color: RIG.muted }}>
        {viewOnly
          ? <>See every video and photo the FOs sent. Approved files are in the {city || "city's"} Google Drive folder, under IC name, date and IC number.</>
          : <>Review each video and photo. Approved files are filed automatically under the IC name, date and IC number in the {city || "city's"} Google Drive folder.</>}
      </p>
      {(qa || user?.role === "admin") && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3 text-[13px]" style={{ background: RIG.soft }}>
          <div className="min-w-0 flex-1 basis-64 break-words">
            <div className="font-bold">Shared Drive · mjoshi@ailabs.instawork.com</div>
            <p>Approved photos and videos are saved through this account. Your name stays on the approval record.</p>
          </div>
          {city !== null && <DriveAccessCheck key={`${user?.id}:${city}`} city={city} />}
        </div>
      )}
      {viewOnly && (
        <div className="mt-3 flex items-center gap-2 rounded-lg border px-3 py-2 text-[13px] font-bold" style={{ borderColor: "#9cc9bb", background: RIG.soft, color: RIG.ink }} data-testid="text-rig-view-only">
          <Eye className="h-4 w-4 shrink-0" style={{ color: RIG.teal }} /> View only: QA approves or sends back files. You can watch them here and check them in Drive.
        </div>
      )}
      <div className="mt-3 flex flex-wrap gap-2 text-[13px] font-bold">
        {citySelect}
        {/* "All cities" opens the main folder that holds every city folder. **Why:** the user asked for the Drive link for all cities too. */}
        {!cityCfg && cfg.data && <a href={cfg.data.driveRootUrl} target="_blank" rel="noreferrer" className="inline-flex h-9 items-center gap-1 rounded-lg border bg-white px-3" style={{ borderColor: RIG.field }} data-testid="link-rig-drive-all">Open Drive folder (all cities) <ExternalLink className="h-3.5 w-3.5" /></a>}
        {cityCfg && <a href={cityCfg.driveFolderUrl} target="_blank" rel="noreferrer" className="inline-flex h-9 items-center gap-1 rounded-lg border bg-white px-3" style={{ borderColor: RIG.field }}>Open Drive folder <ExternalLink className="h-3.5 w-3.5" /></a>}
        {cfg.data && <a href={cfg.data.sheetUrl} target="_blank" rel="noreferrer" className="inline-flex h-9 items-center gap-1 rounded-lg border bg-white px-3" style={{ borderColor: RIG.field }}>Open Sheet <ExternalLink className="h-3.5 w-3.5" /></a>}
      </div>

      <div className="mt-4 grid grid-cols-3 gap-3">
        {([["pending", "Pending review", counts?.pending], ["approved", "Approved & saved", counts?.approved], ["rejected", "Needs correction", counts?.rejected]] as const).map(([k, label, n]) => (
          <button key={k} onClick={() => setTab(k)} className={cn("rounded-xl border bg-white p-3 text-left", tab === k && "ring-2")} style={{ borderColor: tab === k ? RIG.teal : RIG.line, ["--tw-ring-color" as string]: RIG.teal }} data-testid={`stat-rig-${k}`}>
            <div className="text-[12px]" style={{ color: RIG.muted }}>{label}</div>
            <div className="text-[26px] font-black tabular-nums">{n ?? "–"}</div>
          </button>
        ))}
      </div>

      <section ref={queue} className="mt-4 scroll-mt-24 rounded-2xl border bg-white p-4" style={{ borderColor: RIG.line }}>
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <Kicker>Incoming files</Kicker>
            <h2 className="text-[18px] font-black">{viewOnly ? "Submissions" : "Review queue"}</h2>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search FO or IC" className={cn(ctl, "w-40 font-normal")} style={{ borderColor: RIG.field }} data-testid="input-review-search" />
            <select value={icName} onChange={(e) => setIcName(e.target.value)} className={cn(ctl, "max-w-44")} style={{ borderColor: RIG.field }} data-testid="select-review-ic-name">
              <option value="">IC Names: All</option>
              {nameOptions.map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
            <select value={tab} onChange={(e) => setTab(e.target.value as ListRigMediaStatus)} className={ctl} style={{ borderColor: RIG.field }} data-testid="select-review-status">
              {TABS.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}
            </select>
            <select aria-label="Rig day" value={dayFilter} onChange={e => setDayFilter(e.target.value)} className={ctl} style={{ borderColor: RIG.field }}>
              <option value="all">All rig days</option>
              <option value="today">Today · {rigDay}</option>
              <option value="custom">Choose rig date</option>
            </select>
            {dayFilter === "custom" && <input type="date" aria-label="Choose rig date" value={customDate} max={rigDay} onChange={e => setCustomDate(e.target.value)} className={ctl} style={{ borderColor: RIG.field }} />}
            <button onClick={() => list.refetch()} className={cn(ctl, "inline-flex items-center gap-1")} style={{ borderColor: RIG.field }} data-testid="button-review-refresh">
              <RefreshCw className={cn("h-3.5 w-3.5", list.isFetching && "animate-spin")} /> Refresh
            </button>
          </div>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          {TABS.map((t) => {
            const n = counts ? (t.key === "pending" ? counts.pending : t.key === "approved" ? counts.approved : t.key === "rejected" ? counts.rejected : counts.all) : null;
            const on = tab === t.key;
            return (
              <button key={t.key} onClick={() => setTab(t.key)} className={cn("inline-flex h-9 items-center gap-1.5 rounded-full border px-3 text-[12px] font-bold", on && "text-white")} style={on ? { background: RIG.teal, borderColor: RIG.teal } : { borderColor: RIG.line }} data-testid={`tab-rig-${t.key}`}>
                {t.label} {n != null && <span className={cn("rounded-full px-1.5 text-[11px]", on ? "bg-white/20" : "bg-[#eef1f0]")}>{n}</span>}
              </button>
            );
          })}
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg px-3 py-2 text-xs" style={{ background: RIG.soft }}>
          <div>
            <div className="font-bold">Newest first{latest && ` · ${latest.icNumber} · ${fmtDateTime(latest.createdAt)}`}</div>
            {list.dataUpdatedAt > 0 && <div>Last refreshed {new Date(list.dataUpdatedAt).toLocaleTimeString("en-IN")}</div>}
          </div>
          {filtered && <button onClick={showNewest} className="min-h-11 font-bold underline">Show all pending · clear filters</button>}
        </div>
        {qa && latest && <button onClick={() => queue.current?.scrollIntoView({ behavior: "smooth" })}
          className="sticky top-24 z-10 mt-2 min-h-11 max-w-full truncate rounded-full px-4 text-xs font-bold text-white shadow-sm md:top-3"
          style={{ background: RIG.teal }}>↑ Newest in this list · {latest.icNumber} · {latest.mediaLabel}</button>}
        <div className="mt-2">
          {list.isError && items.length > 0 && <p role="alert" className="font-bold text-destructive">Refresh failed. These files may be out of date.</p>}
          {(list.isLoading || city === null) && <SkeletonBlock className="mt-3 h-60" />}
          {list.isError && <div className="mt-3"><ErrorState error={list.error} onRetry={() => list.refetch()} /></div>}
          {!list.isError && !list.isLoading && city !== null && items.length === 0 && (
            <div className="grid place-items-center py-12 text-center" style={{ color: RIG.muted }}><Inbox className="h-8 w-8" /><div className="mt-2 font-bold">Nothing here</div></div>
          )}
          {pages}
          {items.map((r) => <Card key={r.id} r={r} viewOnly={viewOnly} />)}
          {pages}
        </div>
      </section>
    </div>
  );
}

function Card({ r, viewOnly }: { r: RigMediaItem; viewOnly: boolean }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const approve = useApproveRigMedia();
  const reject = useRejectRigMedia();
  const [playing, setPlaying] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const fileUrl = `${import.meta.env.BASE_URL}api/rig-media/${r.id}/file`;
  const busy = approve.isPending || reject.isPending;
  const b = BADGE[r.status] ?? BADGE.pending;
  const refresh = () => qc.invalidateQueries({ queryKey: ["/api/rig-media"] });

  const doApprove = async () => {
    try {
      // The server answers once the copy to Drive is finished (or failed).
      const done = await approve.mutateAsync({ itemId: r.id });
      if (done.status !== "approved") toast({ title: "Could not save to Drive", description: done.driveError || "Check the review status and retry.", variant: "destructive" });
      else toast({ title: "Approved", description: `${r.mediaLabel} for ${r.icNumber} is saved in Google Drive.` });
    } catch (e) { toast({ title: "Could not approve", description: errMsg(e), variant: "destructive" }); }
    void refresh();
  };
  const doReject = async () => {
    if (!reason.trim()) return;
    try {
      await reject.mutateAsync({ itemId: r.id, data: { reason: reason.trim() } });
      toast({ title: "Correction requested", description: "The FO will see the reason and upload it again." });
    } catch (e) { toast({ title: "Could not send back", description: errMsg(e), variant: "destructive" }); }
    void refresh();
  };

  return (
    <article className="border-t py-4" style={{ borderColor: "#eef1f0" }} data-testid={`card-rig-${r.id}`}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="text-[11px] font-extrabold" style={{ color: RIG.teal }}>{r.city} · {r.dateFolder}{r.shift === "night" ? " · Night shift" : ""}</div>
          <div className="flex flex-wrap items-baseline gap-x-2">
            <span className="text-[20px] font-black">{r.icNumber}</span>
            <span className="text-[13px]">{r.mediaLabel}</span>
            {r.icName && <span className="text-[12px]" style={{ color: RIG.muted }}>IC name {r.icName}</span>}
          </div>
          <div className="truncate text-[11px]" style={{ color: RIG.muted }}>{fmtDateTime(r.createdAt)} · {fmtBytes(r.fileSize)} · {r.fileName} · by {r.foName}</div>
        </div>
        <span className={cn("shrink-0 rounded-full px-2.5 py-1 text-[11px] font-bold", b.cls)}>{b.label}</span>
      </div>

      <div className={cn("mt-2 w-full", r.kind === "photo" && "max-w-[420px]")}>
        {r.hasFile ? (
          r.kind === "photo" ? (
            <ReviewPhoto src={fileUrl} label={`${r.icNumber} · ${r.mediaLabel}`} />
          ) : playing ? (
            <ReviewVideo key={r.id} id={r.id} src={fileUrl} label={`${r.icNumber} · ${r.mediaLabel}`} />
          ) : (
            <button onClick={() => setPlaying(true)} className="grid aspect-video max-h-[42dvh] w-full place-items-center rounded-lg bg-[#13211f] text-white" data-testid={`button-play-${r.id}`}>
              <span className="flex flex-col items-center gap-1.5">
                <span className="grid h-11 w-11 place-items-center rounded-full" style={{ background: RIG.teal }}><Play className="h-5 w-5 fill-white" /></span>
                <span className="text-[14px] font-bold">Click to Play Video</span>
                <span className="text-[11px] text-white/60">{r.mediaLabel} · {fmtBytes(r.fileSize)}</span>
              </span>
            </button>
          )
        ) : null}
        {r.status === "approved" && r.driveLink && (
          <a href={r.driveLink} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-[13px] font-bold underline" style={{ color: RIG.teal }}>Open in Google Drive <ExternalLink className="h-3.5 w-3.5" /></a>
        )}
      </div>

      {r.status === "approved" && <div className="mt-2 text-[12px]" style={{ color: RIG.muted }}>Approved by {r.reviewedByName}</div>}
      {r.status === "rejected" && <div className="mt-2 text-[13px] font-bold text-[#a12a1c]">Correction asked by {r.reviewedByName}: {r.reviewNote}</div>}
      {r.driveError && r.status === "pending" && <div className="mt-2 flex gap-2 rounded-lg bg-[#fde4e1] px-3 py-2 text-[12px] font-bold text-[#a12a1c]"><AlertTriangle className="h-4 w-4 shrink-0" /> {r.driveError.startsWith("Connect your Google Drive again") ? "Retry approval to save with the shared Drive account." : `Last approve failed: ${r.driveError}`}</div>}
      {r.status === "saving" && <div className="mt-2 flex items-center gap-2 text-[13px] font-bold" style={{ color: RIG.teal }}><Loader2 className="h-4 w-4 animate-spin" /> Sending to Google Drive… big videos can take a few minutes.</div>}

      {r.status === "pending" && !viewOnly && (
        <>
          <div className="mt-2 flex flex-wrap gap-2">
            <button onClick={doApprove} disabled={busy} className="h-9 rounded-lg px-3 text-[12px] font-bold text-white disabled:opacity-50" style={{ background: RIG.teal }} data-testid={`button-rig-approve-${r.id}`}>
              {approve.isPending ? "Approving…" : "Approve & send to Drive"}
            </button>
            <button onClick={() => setRejecting((v) => !v)} disabled={busy} className="h-9 rounded-lg border bg-white px-3 text-[12px] font-bold text-[#a12a1c] disabled:opacity-50" style={{ borderColor: "#e3b4ad" }} data-testid={`button-rig-reject-${r.id}`}>
              Request Correction
            </button>
          </div>
          {rejecting && (
            <div className="mt-2 max-w-[420px]">
              <div className="flex flex-wrap gap-1.5 text-[12px] font-bold">
                {REASONS.map((x) => <button key={x} onClick={() => setReason(x)} className={cn("h-8 rounded-full border px-2.5", reason === x && "text-white")} style={reason === x ? { background: RIG.teal, borderColor: RIG.teal } : { borderColor: RIG.field }}>{x}</button>)}
              </div>
              <textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={2} maxLength={300} placeholder="What should the FO fix? (they see this)" className="mt-2 w-full rounded-lg border px-3 py-2 text-[13px] outline-none" style={{ borderColor: RIG.field }} data-testid={`input-rig-reason-${r.id}`} />
              <button onClick={doReject} disabled={busy || !reason.trim()} className="mt-1 h-9 rounded-lg bg-[#a12a1c] px-3 text-[12px] font-bold text-white disabled:opacity-50" data-testid={`button-rig-reject-confirm-${r.id}`}>Send back to FO</button>
            </div>
          )}
        </>
      )}
    </article>
  );
}
