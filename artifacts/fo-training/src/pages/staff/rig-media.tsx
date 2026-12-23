import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, ExternalLink, Eye, Inbox, Loader2, Play, RefreshCw } from "lucide-react";
import {
  useGetRigMediaConfig, getGetRigMediaConfigQueryKey, useListRigMedia, getListRigMediaQueryKey, useApproveRigMedia, useRejectRigMedia,
  type ListRigMediaStatus, type RigMediaItem,
} from "@workspace/api-client-react";
import { ErrorState, SkeletonBlock } from "@/components/bits";
import { fmtBytes } from "@/components/library-browser";
import { SwitchBtn } from "@/components/shell";
import { useToast } from "@/hooks/use-toast";
import { useSession } from "@/lib/session";
import { errMsg, fmtDateTime } from "@/lib/fmt";
import { cn } from "@/lib/utils";
import { Kicker, RIG } from "@/pages/fo/rig-media";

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
  rejected: { label: "Needs correction", cls: "bg-[#fde4e1] text-[#a12a1c]" },
};
const REASONS = ["Video too dark", "Wrong item", "Rig not visible", "Too short", "Blurry photo", "Wrong IC number"];
const ctl = "h-9 rounded-lg border bg-white px-3 text-[13px] font-bold outline-none";

/** `standalone` = QA's own full page with its own header (no staff menu). */
export function StaffRigMedia({ standalone }: { standalone?: boolean }) {
  const { user } = useSession();
  // Supervisors and viewers can look and open Drive, but not approve or send back. **Why:** the user asked supervisors to check rig media and Drive (December 2026).
  const viewOnly = user?.role === "supervisor" || user?.role === "viewer";
  const cfg = useGetRigMediaConfig({ query: { queryKey: getGetRigMediaConfigQueryKey() } });
  const [city, setCity] = useState<string | null>(null);
  const [tab, setTab] = useState<ListRigMediaStatus>("pending");
  const [search, setSearch] = useState("");
  const [q, setQ] = useState("");
  const [icName, setIcName] = useState("");
  useEffect(() => { const t = setTimeout(() => setQ(search.trim()), 300); return () => clearTimeout(t); }, [search]);
  useEffect(() => { if (city === null && cfg.data) setCity(cfg.data.defaultCity ?? ""); }, [cfg.data, city]);

  const params = { city: city || undefined, status: tab, search: q || undefined, icName: icName || undefined };
  // IC names to filter by: the chosen city's names, or every city's names for "All cities".
  const nameOptions = [...new Set(city ? cfg.data?.icNames[city] ?? [] : Object.values(cfg.data?.icNames ?? {}).flat())].sort((a, b) => a.localeCompare(b));
  const list = useListRigMedia(params, {
    query: { enabled: city !== null, queryKey: getListRigMediaQueryKey(params), refetchInterval: (query) => (query.state.data?.items.some((i) => i.status === "saving") ? 4000 : 30000) },
  });
  const items = list.data?.items ?? [];
  const counts = list.data?.counts;
  const cityCfg = cfg.data?.cities.find((c) => c.name === city);

  const citySelect = (
    <select value={city ?? ""} onChange={(e) => { setCity(e.target.value); setIcName(""); }} className="h-9 rounded-full border px-3 text-[13px] font-bold outline-none" style={{ borderColor: "#9cc9bb", background: RIG.soft, color: RIG.ink }} data-testid="select-review-city">
      <option value="">All cities</option>
      {cfg.data?.cities.map((c) => <option key={c.name} value={c.name}>{c.name}</option>)}
    </select>
  );

  const body = (
    <div className="mx-auto max-w-[720px] text-[14px]" style={{ color: RIG.ink }}>
      <Kicker>Media review</Kicker>
      <h1 className="mt-1 text-[32px] font-black leading-tight">{city ? `${city} submissions` : "All submissions"}</h1>
      <p className="mt-1 max-w-xl text-[14px]" style={{ color: RIG.muted }}>
        {viewOnly
          ? <>See every video and photo the FOs sent. Approved files are in the {city || "city's"} Google Drive folder, under IC name, date and IC number.</>
          : <>Review each video and photo. Approved files are filed automatically under the IC name, date and IC number in the {city || "city's"} Google Drive folder.</>}
      </p>
      {viewOnly && (
        <div className="mt-3 flex items-center gap-2 rounded-lg border px-3 py-2 text-[13px] font-bold" style={{ borderColor: "#9cc9bb", background: RIG.soft, color: RIG.ink }} data-testid="text-rig-view-only">
          <Eye className="h-4 w-4 shrink-0" style={{ color: RIG.teal }} /> View only: QA approves or sends back files. You can watch them here and check them in Drive.
        </div>
      )}
      <div className="mt-3 flex flex-wrap gap-2 text-[13px] font-bold">
        {!standalone && citySelect}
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

      <section className="mt-4 rounded-2xl border bg-white p-4" style={{ borderColor: RIG.line }}>
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <Kicker>Incoming files</Kicker>
            <h2 className="text-[18px] font-black">{viewOnly ? "Submissions" : "Review queue"}</h2>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search IC number" className={cn(ctl, "w-40 font-normal")} style={{ borderColor: RIG.field }} data-testid="input-review-search" />
            <select value={icName} onChange={(e) => setIcName(e.target.value)} className={cn(ctl, "max-w-44")} style={{ borderColor: RIG.field }} data-testid="select-review-ic-name">
              <option value="">IC Names: All</option>
              {nameOptions.map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
            <select value={tab} onChange={(e) => setTab(e.target.value as ListRigMediaStatus)} className={ctl} style={{ borderColor: RIG.field }} data-testid="select-review-status">
              {TABS.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}
            </select>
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

        <div className="mt-2">
          {(list.isLoading || city === null) && <SkeletonBlock className="mt-3 h-60" />}
          {list.isError && <div className="mt-3"><ErrorState error={list.error} onRetry={() => list.refetch()} /></div>}
          {!list.isLoading && city !== null && items.length === 0 && (
            <div className="grid place-items-center py-12 text-center" style={{ color: RIG.muted }}><Inbox className="h-8 w-8" /><div className="mt-2 font-bold">Nothing here</div></div>
          )}
          {items.map((r) => <Card key={r.id} r={r} viewOnly={viewOnly} />)}
          {items.length >= 300 && <p className="mt-3 text-center text-[12px]" style={{ color: RIG.muted }}>Showing the newest 300. Search an IC number to find older ones.</p>}
        </div>
      </section>
    </div>
  );

  if (!standalone) return body;
  return (
    <div className="min-h-[100dvh]" style={{ background: "#f4f7f6" }}>
      <header className="sticky top-0 z-30 border-b bg-white" style={{ borderColor: RIG.line }}>
        <div className="mx-auto flex max-w-[720px] items-center justify-between gap-3 px-4 py-2.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="grid h-9 w-9 shrink-0 place-items-center rounded-lg text-[13px] font-black text-white" style={{ background: RIG.teal }}>RM</div>
            <div className="min-w-0 leading-tight">
              <div className="text-[15px] font-black" style={{ color: RIG.ink }}>Rig Media Portal</div>
              <div className="truncate text-[11px]" style={{ color: RIG.muted }}>{user?.email ?? user?.name}</div>
            </div>
          </div>
          <div className="flex items-center gap-2">{citySelect}<SwitchBtn /></div>
        </div>
      </header>
      <main className="px-4 py-6">{body}</main>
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
      if (done.status === "pending" && done.driveError) toast({ title: "Could not save to Drive", description: done.driveError, variant: "destructive" });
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

      <div className="mt-2 max-w-[420px]">
        {r.hasFile ? (
          r.kind === "photo" ? (
            <img src={fileUrl} alt={r.mediaLabel} loading="lazy" className="max-h-[360px] rounded-lg border object-contain" style={{ borderColor: RIG.line }} />
          ) : playing ? (
            <video src={fileUrl} controls autoPlay playsInline className="aspect-video w-full rounded-lg bg-[#0e1c1e]" data-testid={`video-rig-${r.id}`} />
          ) : (
            <button onClick={() => setPlaying(true)} className="grid aspect-video w-full place-items-center rounded-lg bg-[#13211f] text-white" data-testid={`button-play-${r.id}`}>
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
      {r.driveError && r.status === "pending" && <div className="mt-2 flex gap-2 rounded-lg bg-[#fde4e1] px-3 py-2 text-[12px] font-bold text-[#a12a1c]"><AlertTriangle className="h-4 w-4 shrink-0" /> Last approve failed: {r.driveError}</div>}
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
