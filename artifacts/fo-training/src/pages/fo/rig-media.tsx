import { showSubmittedRig } from "@/lib/rig-confirmation";
import { RigHistory } from "./rig-history";
import { FastRecord } from "./fast-record";
import { useQueryClient } from "@tanstack/react-query";
import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AlertTriangle, ArrowLeft, Camera, Check, ChevronRight, Clock, Image as ImageIcon, Lock, Play, Plus, RefreshCw, Upload, X } from "lucide-react";
import {
  useGetRigMediaConfig, getGetRigMediaConfigQueryKey, useGetRigMediaStatus, getGetRigMediaStatusQueryKey,
  useGetMyRigs, getGetMyRigsQueryKey, type MyRigsRigsItem, type RigMediaItem, type RigShift,
} from "@workspace/api-client-react";
import { currentRigItems, rigDayWindow, rigUploadKey } from "@/lib/rig-day";
import { submitRig, type RigJob } from "@/lib/rig-upload";
import { fmtBytes } from "@/components/library-browser";
import { ErrorState, SkeletonBlock } from "@/components/bits";
import { useToast } from "@/hooks/use-toast";
import { errMsg, fmtDateTime } from "@/lib/fmt";
import { cn } from "@/lib/utils";

// Colours from the approved rig media design (the user's own portal look).
export const RIG = { ink: "#0f2a2e", teal: "#1d5c54", soft: "#eef6f3", line: "#dfe7e4", field: "#cfdcd8", muted: "#5b6f6c" };

export function Kicker({ children }: { children: ReactNode }) {
  return <div className="text-[11px] font-extrabold uppercase tracking-[0.16em]" style={{ color: RIG.teal }}>{children}</div>;
}

export const RIG_STATUS: Record<string, { label: string; cls: string }> = {
  pending: { label: "Waiting for review", cls: "bg-[#fff4d6] text-[#8a5a00]" },
  saving: { label: "Approved · saving to Drive", cls: "bg-[#eef6f3] text-[#1d5c54]" },
  approved: { label: "Approved", cls: "bg-[#dff3ea] text-[#1d5c54]" },
  expired: { label: "Expired · counts as sent", cls: "bg-slate-100 text-slate-700" },
  rejected: { label: "Rejected", cls: "bg-[#fde4e1] text-[#a12a1c]" },
};

const selectCls = "h-12 w-full rounded-lg border bg-white px-3 text-[16px] outline-none focus:ring-2 focus:ring-[#1d5c54]/40";
const SAVED = "rig-media-form";

function normalizeIc(v: string) {
  const c = v.trim().toUpperCase().replace(/[\s_-]/g, "");
  const d = c.startsWith("IC") ? c.slice(2) : c;
  return /^\d{1,6}$/.test(d) ? `IC-${Number(d)}` : "";
}

type UploadJob = RigJob & { rigDay: string };

function useRigClock() {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    function tick() {
      clearTimeout(timer);
      const time = Date.now();
      setNow(time);
      timer = setTimeout(tick, Math.min(30_000, rigDayWindow(time).end.getTime() - time));
    }
    tick();
    document.addEventListener("visibilitychange", tick);
    window.addEventListener("focus", tick);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", tick);
      window.removeEventListener("focus", tick);
    };
  }, []);
  return now;
}

const fmtRig = (d: Date) => d.toLocaleString("en-IN", { timeZone: "Asia/Kolkata", weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
const fmtDay = (ymd: string) => new Date(`${ymd}T12:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
const rupees = (n: number) => `₹${n.toLocaleString("en-IN")}`;

/** Rig day banner with the time left. **Why:** the user asked for 9 AM–9 AM rig days with a ₹250 penalty per missing item (December 2026). */
function RigDayBanner({ now, perItem, count }: { now: number; perItem: number; count: number }) {
  const { start, end } = rigDayWindow(now);
  const left = Math.max(0, end.getTime() - now);
  const h = Math.floor(left / 3600_000), m = Math.floor((left % 3600_000) / 60_000);
  return (
    <div className="rounded-2xl p-4 text-white" style={{ background: RIG.teal }} data-testid="rig-day-banner">
      <div className="text-[11px] font-extrabold uppercase tracking-[0.16em] text-white/75">Today's rig day</div>
      <div className="mt-0.5 text-[18px] font-black leading-snug">{fmtRig(start)} → {fmtRig(end)}</div>
      <div className="mt-1.5 flex items-center gap-1.5 text-[14px] font-bold"><Clock className="h-4 w-4" /> {h} h {m} m left to send all {count} · {rupees(perItem)} per missing item</div>
    </div>
  );
}

type Mode = "list" | "open" | "new";

const rigKey = (city: string, ic: string) => `${city}|${ic}`;

export function FoRigMedia() {
  const now = useRigClock();
  const { day } = rigDayWindow(now);
  const client = useQueryClient();
  const { toast } = useToast();
  const [uploads, setUploads] = useState<Record<string, { job: UploadJob; message: string; progress: number; error?: string }>>({});
  const active = useRef(new Set<string>());
  const remove = (key: string) => setUploads(prev => {
    const next = { ...prev };
    delete next[key];
    return next;
  });
  const send = async (job: UploadJob) => {
    const { city, icNumber, type, file } = job;
    const key = rigUploadKey(job.rigDay, city, icNumber);
    if (active.current.has(key)) return;
    active.current.add(key);
    const update = (message: string, progress: number, error?: string, retryJob = job) =>
      setUploads(prev => ({ ...prev, [key]: { job: retryJob, message, progress, error } }));
    try {
      let confirmed: RigMediaItem | undefined;
      const failed = await submitRig(job, guessType(file, type.kind), update, item => { confirmed = item; });
      if (failed) {
        update("", failed.job.objectPath ? 1 : 0, failed.error, { ...failed.job, rigDay: job.rigDay });
        void mine.refetch();
        return;
      }
      toast({ title: `${icNumber} · ${type.label} sent`, description: `${city} · Waiting for QA approval.` });
      remove(key);
      if (confirmed) showSubmittedRig(client, confirmed);
    } catch (error) {
      update("", 0, errMsg(error));
    } finally {
      active.current.delete(key);
    }
  };
  const cfg = useGetRigMediaConfig({ query: { queryKey: getGetRigMediaConfigQueryKey(), refetchOnWindowFocus: true, refetchInterval: 60_000 } });
  // Never reuse yesterday’s cached checklist when the same IC goes out again.
  const fresh = { refetchInterval: 60_000, refetchOnWindowFocus: "always", refetchOnReconnect: "always" } as const;
  const mine = useGetMyRigs({ request: { cache: "no-store" }, query: { ...fresh, queryKey: [...getGetMyRigsQueryKey(), day] } });
  const saved = useMemo(() => { try { return JSON.parse(localStorage.getItem(SAVED) ?? "{}") as { city?: string; shift?: RigShift; ic?: string; icName?: string }; } catch { return {}; } }, []);
  const [city, setCity] = useState(saved.city ?? "");
  const [shift, setShift] = useState<RigShift>(saved.shift ?? "day");
  const [icRaw, setIcRaw] = useState(saved.ic ?? "");
  const [icName, setIcName] = useState(saved.icName ?? "");
  const [picked, setPicked] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode>("list");
  const [editDetails, setEditDetails] = useState(false);
  const [previewId, setPreviewId] = useState<number | null>(null);
  const detailsRef = useRef<HTMLElement>(null);
  const topRef = useRef<HTMLDivElement>(null);

  useEffect(() => { if (!city && cfg.data?.defaultCity) setCity(cfg.data.defaultCity); }, [cfg.data, city]);
  useEffect(() => { localStorage.setItem(SAVED, JSON.stringify({ city, shift, ic: icRaw, icName })); }, [city, shift, icRaw, icName]);

  const ic = normalizeIc(icRaw);

  const supervisors = cfg.data?.icNames[city] ?? [];
  const selectedSupervisor = supervisors.find(name => name.toLowerCase() === icName.trim().replace(/\s+/g, " ").toLowerCase());
  const validSupervisor = !!selectedSupervisor;
  // A retired IC name must never hide an existing rig’s submissions.
  const canRead = !!city && !!ic;
  const ready = canRead && validSupervisor;
  const params = { city, shift, icNumber: ic };
  const rigs = mine.data?.rigs ?? [];
  // No rigs yet today: go straight to a new rig.
  const view: Mode = mode === "list" && mine.isSuccess && rigs.length === 0 ? "new" : mode;
  const showRig = view !== "list";
  const status = useGetRigMediaStatus(params, {
    request: { cache: "no-store" },
    query: { ...fresh, enabled: canRead && showRig, queryKey: [...getGetRigMediaStatusQueryKey(params), day] },
  });
  // The server decides the business date, even when the phone clock is inaccurate.
  const rigDay = status.data?.rigDay ?? mine.data?.rigDay ?? day;
  const uploading = uploads[rigUploadKey(rigDay, city, ic)];
  const savedRig = mine.data?.rigDay === rigDay ? rigs.find(r => r.city === city && r.icNumber === ic) : undefined;
  const items = canRead && showRig ? currentRigItems(rigDay, status.data?.items ?? savedRig?.items ?? []) : [];
  useEffect(() => { setPicked(null); setPreviewId(null); }, [day]);

  if (cfg.isLoading || mine.isLoading) return <SkeletonBlock className="h-96" />;
  if (cfg.isError || !cfg.data) return <ErrorState error={cfg.error} onRetry={() => cfg.refetch()} />;
  const types = cfg.data.mediaTypes;

  // Same rule as the server: an item opens once the one before it is sent and not rejected.
  const sent = (key: string) => items.some((i) => i.mediaType === key && i.status !== "rejected");
  const stateOf = (idx: number) => {
    const key = types[idx].key;
    if (sent(key)) return "done";
    if (!ready || !status.data || uploading) return "locked";
    if (idx === 0 || sent(types[idx - 1].key)) return "open";
    return "locked";
  };
  const { maxPhotoBytes, maxVideoBytes } = cfg.data;

  const openRig = (r: (typeof rigs)[number]) => {
    setCity(r.city); setShift(r.shift); setIcRaw(r.icNumber); setIcName(r.icName ?? "");
    setPicked(null); setEditDetails(false); setMode("open");
    setPreviewId(null);
    requestAnimationFrame(() => detailsRef.current?.scrollIntoView({ behavior: "smooth" }));
  };
  const newRig = () => { setIcRaw(""); setIcName(""); setPicked(null); setEditDetails(true); setMode("new"); topRef.current?.scrollIntoView(); };
  const backToList = () => { setPicked(null); setMode("list"); topRef.current?.scrollIntoView(); void mine.refetch(); };
  const formOpen = view === "new" || editDetails || !ready;

  return (
    <div ref={topRef} className="mx-auto max-w-[560px] space-y-4 text-[15px]" style={{ color: RIG.ink }}>
      <div>
        <Kicker>Production FO</Kicker>
        <h1 className="mt-1 text-[30px] font-black leading-tight">Submit rig media</h1>
        <p className="mt-1 text-[14px]" style={{ color: RIG.muted }}>Upload the {types.length} items for each rig in order. Every IC needs all {types.length} each rig day (9 AM to 9 AM), even when the same IC went out yesterday. QA checks each item before it is saved in Google Drive.</p>
      </div>
      <RigDayBanner now={now} perItem={status.data?.penaltyPerItem ?? 250} count={types.length} />

      <RigHistory />
      {Object.entries(uploads).map(([key, { job, message, progress, error }]) => (
        <section key={key} className="rounded-xl border bg-white p-4 text-sm" style={{ borderColor: RIG.line }}>
          <h2 className="break-words font-black">{job.icNumber} · {job.type.label}</h2>
          <p className="break-words">{job.city} · {job.icName} · {job.shift} shift · {fmtDay(job.rigDay)}</p>
          <p className="truncate" title={job.file.name}>{job.file.name}</p>
          {error ? <>
            <p role="alert" className="mt-2 break-words text-destructive">{error}</p>
            {job.rigDay !== (mine.data?.rigDay ?? day) ? <p>Previous rig day closed. Start today’s checklist below.</p> : <button className="min-h-11 pr-5 font-bold" onClick={() => send(job)}>{job.objectPath ? "Retry submission" : "Retry upload"}</button>}
            <button className="min-h-11 font-bold" onClick={() => remove(key)}>Dismiss</button>
          </> : <>
            <progress aria-label={`${job.icNumber} upload`} className="mt-2 w-full accent-[#1d5c54]" value={progress} max={1} />
            <p>{message} · Keep this page open.</p>
          </>}
        </section>
      ))}
      {(rigs.length > 0 || view === "list" || mine.isError) && (
        <section className="rounded-2xl border bg-white p-4 shadow-sm" style={{ borderColor: RIG.line }} data-testid="my-rigs">
          <div className="flex items-end justify-between gap-2">
            <div><Kicker>My rigs today</Kicker><h2 className="text-[20px] font-black">{rigs.length} {rigs.length === 1 ? "rig" : "rigs"} · tap one to open</h2></div>
            {!showRig && <button onClick={newRig} className="inline-flex min-h-10 items-center gap-1.5 rounded-lg px-3 text-[13px] font-bold text-white" style={{ background: RIG.teal }} data-testid="button-new-rig"><Plus className="h-4 w-4" /> New rig</button>}
          </div>
          <p className="mt-1 text-[13px]" style={{ color: RIG.muted }}>Play a submitted video here without leaving your current rig. Approved files move to Drive.</p>
          {rigs.map((r) => (
            <RigCard key={rigKey(r.city, r.icNumber)} rig={r} types={types} onOpen={() => openRig(r)}
              selected={showRig && city === r.city && ic === r.icNumber}
              previewId={previewId} onPreview={setPreviewId} />
          ))}
          {mine.isError && <div className="mt-3"><ErrorState error={mine.error} onRetry={() => mine.refetch()} /></div>}
        </section>
      )}

      {showRig && (
        <section ref={detailsRef} className="scroll-mt-24 rounded-2xl border bg-white p-4 shadow-sm" style={{ borderColor: RIG.line }}>
          <div className="flex flex-wrap items-center justify-between gap-2">
          {rigs.length > 0 && <button onClick={backToList} className="inline-flex items-center gap-1 text-[13px] font-bold" style={{ color: RIG.teal }} data-testid="button-all-rigs"><ArrowLeft className="h-4 w-4" /> All my rigs</button>}
          {canRead && !picked && <button onClick={newRig} className="inline-flex min-h-11 items-center gap-1 rounded-lg border px-3 text-sm font-bold" style={{ color: RIG.teal }}><Plus className="h-4 w-4" /> Add another IC</button>}
          </div>
          {!formOpen ? (
            <div className="mt-1 flex items-start justify-between gap-2">
              <div>
                <h2 className="text-[22px] font-black" data-testid="text-rig-title">{ic} · {icName}</h2>
                <div className="text-[12px]" style={{ color: RIG.muted }}>{city} · {shift === "night" ? "Night" : "Day"} shift</div>
              </div>
              <button onClick={() => setEditDetails(true)} className="rounded-lg border px-2.5 py-1.5 text-[12px] font-bold" style={{ borderColor: RIG.field }}>Change details</button>
            </div>
          ) : (
            <div className="mt-1 space-y-3">
              {view === "new" && <h2 className="text-[20px] font-black">New rig</h2>}
              <label className="block">
                <span className="mb-1 block text-[14px] font-bold">City</span>
                <select value={city} onChange={(e) => { setCity(e.target.value); setIcName(""); setPicked(null); }} className={selectCls} style={{ borderColor: RIG.field }} data-testid="select-rig-city">
                  <option value="">Select your city</option>
                  {cfg.data.cities.map((c) => <option key={c.name} value={c.name}>{c.name}</option>)}
                </select>
              </label>
              <label className="block">
                <span className="mb-1 block text-[14px] font-bold">Shift</span>
                <select value={shift} onChange={(e) => { setShift(e.target.value as RigShift); setPicked(null); }} className={selectCls} style={{ borderColor: RIG.field }} data-testid="select-rig-shift">
                  <option value="day">Day / Morning shift</option>
                  <option value="night">Night shift</option>
                </select>
                <span className="mt-1 block text-[12px]" style={{ color: RIG.muted }}>Only decides the folder in Google Drive. Both shifts are due by 9 AM IST the day after the rig day starts.</span>
              </label>
              <label className="block">
                <span className="mb-1 block text-[14px] font-bold">IC name (Supervisor)</span>
                <select value={selectedSupervisor ?? ""} disabled={!city || !supervisors.length}
                  onChange={e => { setIcName(e.target.value); setPicked(null); }}
                  className={selectCls} style={{ borderColor: RIG.field }} data-testid="select-rig-ic-name">
                  <option value="">{city ? "Select supervisor" : "Select a city first"}</option>
                  {supervisors.map(name => <option key={name} value={name}>{name}</option>)}
                </select>
                {city && !supervisors.length ? (
                  <span className="mt-1 block text-sm text-destructive">No active supervisors. Ask an admin to add one in People.</span>
                ) : city && icName && !validSupervisor && (
                  <span className="mt-1 block text-sm text-destructive">Previous uploads are shown below. Select an active supervisor for new uploads.</span>
                )}
              </label>
              <label className="block">
                <span className="mb-1 block text-[14px] font-bold">Rig IC number</span>
                <input value={icRaw} onChange={(e) => { setIcRaw(e.target.value); setPicked(null); }} inputMode="numeric" placeholder="e.g. 121" className={selectCls} style={{ borderColor: RIG.field }} data-testid="input-rig-ic" />
                <span className="mt-1 block text-[12px]" style={{ color: icRaw && !ic ? "#a12a1c" : RIG.muted }}>{icRaw && !ic ? "Type only the number, like 121 or IC-121." : `You can type 121 or IC-121.${ic ? ` Using ${ic}.` : ""}`}</span>
              </label>
              {ready && editDetails && <button onClick={() => setEditDetails(false)} className="min-h-10 rounded-lg px-3 text-[13px] font-bold text-white" style={{ background: RIG.teal }}>Done</button>}
            </div>
          )}

          {canRead && status.data?.previous && (
            <p className="mt-3 text-sm font-bold" style={{ color: RIG.teal }}>Yesterday’s pending reviews do not block today’s uploads.</p>
          )}
          <div className="mt-4 flex items-end justify-between gap-2">
            <Kicker>{fmtDay(rigDay)} · {types.length} items in order</Kicker>
            <button onClick={() => { void mine.refetch(); void status.refetch(); }} disabled={!canRead} className="inline-flex items-center gap-1 text-[12px] font-bold disabled:opacity-50" style={{ color: RIG.teal }} data-testid="button-rig-refresh">
              <RefreshCw className={cn("h-3.5 w-3.5", status.isFetching && "animate-spin")} /> Refresh
            </button>
          </div>
          {canRead && status.isError && <div className="mt-3"><ErrorState error={status.error} onRetry={() => status.refetch()} /></div>}
          {canRead && status.isLoading && <p role="status">Checking today’s uploads…</p>}
          {types.map((t, idx) => (
            <Fragment key={`${city}|${ic}|${t.key}`}>
            <ItemRow
              n={idx + 1}
              type={t}
              latest={items.find((i) => i.mediaType === t.key)}
              state={stateOf(idx)}
              hint={uploading ? (uploading.error ? "Retry or dismiss the failed upload above" : "Upload in progress") : !canRead ? "Fill the rig details first" : !validSupervisor ? "Select an active supervisor to upload" : idx > 0 ? `Opens after ${types[idx - 1].label}` : ""}
              picked={picked === t.key}
              onUpload={() => setPicked(picked === t.key ? null : t.key)}
            />
            {picked === t.key && ready && stateOf(idx) === "open" && (
              <UploadPanel
                key={t.key}
                type={t}
                city={city}
                shift={shift}
                ic={ic}
                icName={icName.trim()}
                maxBytes={t.kind === "photo" ? maxPhotoBytes : maxVideoBytes}
                onClose={() => setPicked(null)}
                onSend={(file) => {
                  setPicked(null); setMode("open"); setEditDetails(false);
                  void send({ rigDay, city, shift, icNumber: ic, icName: icName.trim(), type: t, file });
                  topRef.current?.scrollIntoView();
                }}
              />
            )}
            </Fragment>
          ))}
          {canRead && status.data && (() => {
            const left = types.filter((t) => !sent(t.key)).length;
            if (!left) return <div className="mt-3 flex items-center gap-2 rounded-lg px-3 py-2 text-[13px] font-bold" style={{ background: RIG.soft, color: RIG.teal }}><Check className="h-4 w-4" /> All {types.length} sent for {ic} today. No penalty.</div>;
            const dueDate = new Date(status.data.closesAt).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short" });
            return <div className="mt-3 flex items-center gap-2 rounded-lg bg-[#fff4d6] px-3 py-2 text-[13px] font-bold text-[#8a5a00]" data-testid="rig-items-left"><AlertTriangle className="h-4 w-4 shrink-0" /> {left} of {types.length} still to send. Penalty if not sent by 9 AM IST the next day ({dueDate}): {rupees(left * status.data.penaltyPerItem)}.</div>;
          })()}
          {canRead && status.data?.previous && (
            <div className={cn("mt-3 rounded-xl border px-4 py-3 text-[14px] font-bold", status.data.previous.penalty ? "border-[#e3b4ad] bg-[#fde4e1] text-[#a12a1c]" : "border-[#9cc9bb] text-[#1d5c54]")} style={status.data.previous.penalty ? undefined : { background: RIG.soft }} data-testid="rig-previous-day">
              Yesterday ({fmtDay(status.data.previous.rigDay)}) · {ic}: {status.data.previous.sent} of {status.data.previous.sent + status.data.previous.missing.length} sent
              {status.data.previous.penalty ? <> · {rupees(status.data.previous.penalty)} penalty<div className="mt-0.5 text-[12px] font-normal">Missing: {status.data.previous.missing.join(", ")}</div></> : " · no penalty"}
            </div>
          )}
        </section>
      )}

      <p className="pb-2 text-center text-[12px]" style={{ color: RIG.muted }}>Uploads stay private until QA approves them. Keep this page open while a file is uploading.</p>
    </div>
  );
}

type MediaType = { key: string; label: string; kind: string };

/** One rig on "My rigs today": progress bar and counts of approved / waiting / rejected / not sent. */
function RigCard({ rig, types, onOpen, selected, previewId, onPreview }: {
  rig: MyRigsRigsItem; types: MediaType[]; onOpen: () => void;
  selected: boolean; previewId: number | null; onPreview: (id: number | null) => void;
}) {
  const latest = types.map((t) => rig.items.find((i) => i.mediaType === t.key));
  const approved = latest.filter((i) => i && (i.status === "approved" || i.status === "saving")).length;
  const waiting = latest.filter((i) => i?.status === "pending").length;
  const rejected = latest.filter((i) => i?.status === "rejected").length;
  const todo = latest.filter((i) => !i).length;
  const pct = (n: number) => `${(n / types.length) * 100}%`;
  const videos = latest.filter((item): item is RigMediaItem =>
    !!item && item.kind === "video" && item.hasFile && item.status !== "rejected");
  const preview = videos.find(item => item.id === previewId);
  return (
    <div className="mt-3 overflow-hidden rounded-xl border" style={{ borderColor: selected ? RIG.teal : RIG.line }}>
    <button onClick={onOpen} aria-current={selected || undefined} className="block w-full p-3 text-left hover:bg-[#f8fbfa]" data-testid={`rig-card-${rig.icNumber}`}>
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="truncate text-[16px] font-black">{rig.icNumber}{rig.icName ? ` · ${rig.icName}` : ""}</div>
          <div className="text-[12px]" style={{ color: RIG.muted }}>{rig.city} · {rig.shift === "night" ? "Night" : "Day"} shift · {approved + waiting} of {types.length} sent</div>
        </div>
        <ChevronRight className="h-5 w-5 shrink-0" />
      </div>
      <div className="mt-2 flex h-2 overflow-hidden rounded-full bg-[#eef1f0]">
        <div style={{ width: pct(approved), background: "#1d7a4f" }} /><div style={{ width: pct(waiting), background: "#e0a526" }} /><div style={{ width: pct(rejected), background: "#c0392b" }} />
      </div>
      <div className="mt-2 flex flex-wrap gap-1.5 text-[11px] font-bold">
        {approved > 0 && <span className="rounded-full bg-[#dff3ea] px-2 py-0.5 text-[#1d5c54]">{approved} approved</span>}
        {waiting > 0 && <span className="rounded-full bg-[#fff4d6] px-2 py-0.5 text-[#8a5a00]">{waiting} waiting</span>}
        {rejected > 0 && <span className="rounded-full bg-[#fde4e1] px-2 py-0.5 text-[#a12a1c]">{rejected} rejected · upload again</span>}
        {todo > 0 ? <span className="rounded-full bg-[#f1f3f2] px-2 py-0.5 text-[#5b6f6c]">{todo} not sent</span> : !rejected && <span className="rounded-full bg-[#dff3ea] px-2 py-0.5 text-[#1d5c54]">All sent</span>}
      </div>
    </button>
    {videos.length > 0 && (
      <div className="flex flex-wrap gap-2 px-3 pb-3">
        {videos.map(video => (
          <button key={video.id} aria-expanded={previewId === video.id}
            onClick={() => onPreview(previewId === video.id ? null : video.id)}
            className="inline-flex min-h-11 items-center gap-1 rounded-lg px-3 text-sm font-bold"
            style={{ color: RIG.teal, background: RIG.soft }}>
            <Play className="h-4 w-4" />{previewId === video.id ? "Hide" : "Play"} {types.find(t => t.key === video.mediaType)?.label}
          </button>
        ))}
      </div>
    )}
    {preview && <video key={preview.id} controls playsInline preload="metadata"
      aria-label={`${rig.icNumber} ${preview.mediaType}`}
      src={`${import.meta.env.BASE_URL}api/rig-media/${preview.id}/file`}
      className="max-h-[420px] w-full bg-black" />}
    </div>
  );
}

/** One of the 10 items inside an opened rig: status, open the sent file (until it moves to Drive), upload / upload again. */
function ItemRow({ n, type, latest, state, hint, picked, onUpload }: {
  n: number; type: MediaType; latest: RigMediaItem | undefined; state: "done" | "open" | "locked"; hint: string; picked: boolean; onUpload: () => void;
}) {
  const [show, setShow] = useState(false);
  const Icon = type.kind === "photo" ? ImageIcon : Play;
  const s = latest ? RIG_STATUS[latest.status] ?? RIG_STATUS.pending : null;
  const fileUrl = latest ? `${import.meta.env.BASE_URL}api/rig-media/${latest.id}/file` : "";
  const sub = latest?.status === "rejected" ? null
    : latest?.status === "approved" ? "Saved in Google Drive"
    : latest ? `Sent ${fmtDateTime(latest.createdAt)}`
    : state === "locked" ? hint : type.kind === "photo" ? "Photo" : "Video";
  return (
    <div className={cn("mt-2.5 border-t pt-2.5", picked && "rounded-lg bg-[#f8fbfa]")} style={{ borderColor: "#eef1f0" }} data-testid={`rig-item-${type.key}`}>
      <div className="flex items-center gap-3">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg" style={{ background: RIG.soft, color: RIG.teal }}><Icon className="h-4 w-4" /></span>
        <div className="min-w-0 flex-1">
          <div className="text-[14px] font-bold">{n}. {type.label}</div>
          {latest?.status === "rejected"
            ? <div className="text-[12px] font-bold text-[#a12a1c]">Rejected{latest.reviewNote ? `: ${latest.reviewNote}` : ""}</div>
            : <div className="text-[12px]" style={{ color: RIG.muted }}>{sub}</div>}
        </div>
        {latest?.hasFile && latest.status !== "rejected" && (
          <button onClick={() => setShow((v) => !v)} className="shrink-0 rounded-lg border px-2.5 py-1.5 text-[12px] font-bold" style={{ borderColor: RIG.field }} data-testid={`button-open-${type.key}`}>{show ? "Hide" : "▶ Open"}</button>
        )}
        {state === "open" ? (
          <button onClick={onUpload} className="inline-flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-1.5 text-[12px] font-bold text-white" style={{ background: RIG.teal }} data-testid={`button-upload-${type.key}`}>
            <Upload className="h-3.5 w-3.5" /> {picked ? "Close" : latest?.status === "rejected" ? "Upload again" : "Upload"}
          </button>
        ) : state === "locked" ? <Lock className="h-4 w-4 shrink-0 text-[#c98a2b]" />
          : s && <span className={cn("shrink-0 rounded-full px-2.5 py-1 text-[11px] font-bold", s.cls)}>{latest?.status === "approved" && <Check className="mr-0.5 inline h-3 w-3" />}{s.label}</span>}
      </div>
      {show && latest && (
        <div className="mt-2 overflow-hidden rounded-lg bg-black">
          {latest.kind === "photo"
            ? <img src={fileUrl} alt={type.label} className="mx-auto max-h-[420px] w-auto" />
            : <video src={fileUrl} controls playsInline preload="metadata" className="max-h-[420px] w-full" />}
        </div>
      )}
    </div>
  );
}

const VIDEO_ACCEPT = "video/mp4,video/quicktime,video/webm,video/x-m4v,video/3gpp,.mp4,.mov,.m4v,.webm,.avi,.mkv,.3gp";
const PHOTO_ACCEPT = "image/jpeg,image/png,image/webp,image/heic,.jpg,.jpeg,.png,.webp,.heic,.heif";

function guessType(f: File, kind: string) {
  if (f.type) return f.type;
  const ext = f.name.toLowerCase().split(".").pop() ?? "";
  const map: Record<string, string> = { mp4: "video/mp4", mov: "video/quicktime", m4v: "video/x-m4v", webm: "video/webm", avi: "video/x-msvideo", mkv: "video/x-matroska", "3gp": "video/3gpp", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", heic: "image/heic", heif: "image/heif" };
  return map[ext] ?? (kind === "photo" ? "image/jpeg" : "video/mp4");
}

function UploadPanel({ type, city, shift, ic, icName, maxBytes, onClose, onSend }: {
  type: { key: string; label: string; kind: string }; city: string; shift: RigShift; ic: string; icName: string; maxBytes: number; onClose: () => void; onSend: (file: File) => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [preview, setPreview] = useState("");
  useEffect(() => {
    if (!file || type.kind !== "video") { setPreview(""); return; }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file, type.kind]);
  const panel = useRef<HTMLElement>(null);
  useEffect(() => { panel.current?.scrollIntoView({ block: "center" }); }, []);
  const recordRef = useRef<HTMLInputElement>(null);
  const pickRef = useRef<HTMLInputElement>(null);
  const isPhoto = type.kind === "photo";

  const choose = (f: File | undefined) => {
    setErr(null);
    setFile(null);
    if (!f) return;
    if (!f.size) { setErr("This file is empty. Choose another file."); return; }
    if (f.size > maxBytes) { setErr(`This file is ${fmtBytes(f.size)}. The limit is ${fmtBytes(maxBytes)}.`); return; }
    setFile(f);
  };

  return (
    <section className="rounded-2xl border-2 bg-white p-4 shadow-sm" style={{ borderColor: "#9cc9bb" }} ref={panel} data-testid="rig-upload-panel">
      <div className="flex items-start justify-between">
        <div>
          <Kicker>New submission</Kicker>
          <h3 className="text-[19px] font-black">Upload {type.label}</h3>
          <div className="text-[12px]" style={{ color: RIG.muted }}>{ic} · {city}{icName ? ` · ${icName}` : ""} · {shift === "night" ? "Night" : "Day"} shift · {isPhoto ? "Photo" : "Video"}</div>
        </div>
        <button onClick={onClose} aria-label="Close" className="grid h-10 w-10 place-items-center rounded-lg bg-[#eef1f0] disabled:opacity-50"><X className="h-4 w-4" /></button>
      </div>
      <div className="mt-3 grid grid-cols-1 place-items-center rounded-xl border-2 border-dashed px-3 py-6 text-center" style={{ background: "#f8fbfa", borderColor: "#9cc9bb" }}>
        <div className="grid h-10 w-10 place-items-center rounded-full bg-white shadow-sm" style={{ color: RIG.teal }}><Upload className="h-5 w-5" /></div>
        {file ? (
          <>
            {preview && <video controls playsInline preload="metadata" src={preview} className="mt-2 max-h-56 w-full rounded-lg bg-black" />}
            <div className="mt-2 max-w-full truncate text-[15px] font-bold" data-testid="text-rig-file">{file.name}</div>
            <div className="text-[12px]" style={{ color: RIG.muted }}>{fmtBytes(file.size)}</div>
          </>
        ) : (
          <>
            <div className="mt-2 text-[15px] font-bold">Choose a {isPhoto ? "photo" : "video file"}</div>
            <div className="text-[12px]" style={{ color: RIG.muted }}>{isPhoto ? "JPG, PNG, WEBP or HEIC" : "MP4, MOV, M4V, WEBM, AVI, MKV or 3GP"} · up to {fmtBytes(maxBytes)}</div>
          </>
        )}
          <div className="mt-3 flex flex-wrap justify-center gap-2">
            <button onClick={() => recordRef.current?.click()} className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border bg-white px-3 text-[13px] font-bold" style={{ borderColor: RIG.field }} data-testid="button-rig-record"><Camera className="h-4 w-4" /> {isPhoto ? "Take photo" : "Record"}</button>
            <button onClick={() => pickRef.current?.click()} className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border bg-white px-3 text-[13px] font-bold" style={{ borderColor: RIG.field }} data-testid="button-rig-pick"><Upload className="h-4 w-4" /> From phone</button>
          </div>
        {!isPhoto && <FastRecord limit={maxBytes} onChoose={choose} />}
        <input ref={recordRef} type="file" accept={isPhoto ? "image/*" : "video/*"} capture="environment" className="hidden" onChange={(e) => { choose(e.target.files?.[0]); e.target.value = ""; }} />
        <input ref={pickRef} type="file" accept={isPhoto ? PHOTO_ACCEPT : VIDEO_ACCEPT} className="hidden" onChange={(e) => { choose(e.target.files?.[0]); e.target.value = ""; }} data-testid="input-rig-file" />
      </div>
      {err && <div className="mt-3 rounded-lg bg-[#fde4e1] px-3 py-2 text-[13px] font-bold text-[#a12a1c]" data-testid="text-rig-error">{err}</div>}
      <div className="mt-3 flex justify-end">
        <button onClick={() => file && onSend(file)} disabled={!file} className="min-h-11 rounded-lg px-4 text-[14px] font-bold text-white disabled:opacity-50" style={{ background: RIG.teal }} data-testid="button-rig-send">
          {file ? "Upload for approval" : "Choose a file first"}
        </button>
      </div>
    </section>
  );
}
