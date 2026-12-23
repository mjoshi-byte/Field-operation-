import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AlertTriangle, ArrowLeft, Camera, Check, ChevronRight, Clock, Image as ImageIcon, Loader2, Lock, Play, Plus, RefreshCw, Upload, X } from "lucide-react";
import {
  createRigMedia, requestRigMediaUploadUrl, useGetRigMediaConfig, getGetRigMediaConfigQueryKey, useGetRigMediaStatus, getGetRigMediaStatusQueryKey,
  useGetMyRigs, getGetMyRigsQueryKey, type MyRigsRigsItem, type RigMediaItem, type RigShift,
} from "@workspace/api-client-react";
import { putWithProgress } from "@/components/library-upload";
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
  rejected: { label: "Rejected", cls: "bg-[#fde4e1] text-[#a12a1c]" },
};

const selectCls = "h-12 w-full rounded-lg border bg-white px-3 text-[16px] outline-none focus:ring-2 focus:ring-[#1d5c54]/40";
const SAVED = "rig-media-form";

function normalizeIc(v: string) {
  const c = v.trim().toUpperCase().replace(/[\s_-]/g, "");
  const d = c.startsWith("IC") ? c.slice(2) : c;
  return /^\d{1,6}$/.test(d) ? `IC-${Number(d)}` : "";
}

/** The current rig day (9 AM to 9 AM India time), worked out on the phone; the server decides for real. */
function rigDayNow(now: Date) {
  const ist = new Date(now.getTime() + 330 * 60_000);
  const start = new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate() - (ist.getUTCHours() < 9 ? 1 : 0), 9) - 330 * 60_000);
  return { start, end: new Date(start.getTime() + 24 * 3600_000) };
}
const fmtRig = (d: Date) => d.toLocaleString("en-IN", { timeZone: "Asia/Kolkata", weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
const fmtDay = (ymd: string) => new Date(`${ymd}T12:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
const rupees = (n: number) => `₹${n.toLocaleString("en-IN")}`;

/** Rig day banner with the time left. **Why:** the user asked for 9 AM–9 AM rig days with a ₹250 penalty per missing item (December 2026). */
function RigDayBanner({ perItem, count }: { perItem: number; count: number }) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => { const t = setInterval(() => setNow(new Date()), 30_000); return () => clearInterval(t); }, []);
  const { start, end } = rigDayNow(now);
  const left = Math.max(0, end.getTime() - now.getTime());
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

export function FoRigMedia() {
  const cfg = useGetRigMediaConfig({ query: { queryKey: getGetRigMediaConfigQueryKey() } });
  const mine = useGetMyRigs({ query: { queryKey: getGetMyRigsQueryKey(), refetchInterval: 60_000 } });
  const saved = useMemo(() => { try { return JSON.parse(localStorage.getItem(SAVED) ?? "{}") as { city?: string; shift?: RigShift; ic?: string; icName?: string }; } catch { return {}; } }, []);
  const [city, setCity] = useState(saved.city ?? "");
  const [shift, setShift] = useState<RigShift>(saved.shift ?? "day");
  const [icRaw, setIcRaw] = useState(saved.ic ?? "");
  const [icName, setIcName] = useState(saved.icName ?? "");
  const [picked, setPicked] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode>("list");
  const [editDetails, setEditDetails] = useState(false);
  const topRef = useRef<HTMLDivElement>(null);

  useEffect(() => { if (!city && cfg.data?.defaultCity) setCity(cfg.data.defaultCity); }, [cfg.data, city]);
  useEffect(() => { localStorage.setItem(SAVED, JSON.stringify({ city, shift, ic: icRaw, icName })); }, [city, shift, icRaw, icName]);

  const ic = normalizeIc(icRaw);
  const isB = city === "Bangalore";
  const ready = !!city && !!ic && icName.trim().length >= 2;
  const params = { city, shift, icNumber: ic };
  const rigs = mine.data?.rigs ?? [];
  // No rigs yet today: go straight to a new rig.
  const view: Mode = mode === "list" && mine.isSuccess && rigs.length === 0 ? "new" : mode;
  const showRig = view !== "list";
  const status = useGetRigMediaStatus(params, { query: { enabled: ready && showRig, queryKey: getGetRigMediaStatusQueryKey(params), refetchInterval: 60_000 } });
  const items = ready && showRig ? status.data?.items ?? [] : [];

  if (cfg.isLoading || mine.isLoading) return <SkeletonBlock className="h-96" />;
  if (cfg.isError || !cfg.data) return <ErrorState error={cfg.error} onRetry={() => cfg.refetch()} />;
  const types = cfg.data.mediaTypes;

  // Same rule as the server: an item opens once the one before it is sent and not rejected.
  const sent = (key: string) => items.some((i) => i.mediaType === key && i.status !== "rejected");
  const stateOf = (idx: number) => {
    const key = types[idx].key;
    if (sent(key)) return "done";
    if (!ready) return "locked";
    if (idx === 0 || sent(types[idx - 1].key)) return "open";
    return "locked";
  };
  const current = types.find((t) => t.key === picked);

  const openRig = (r: (typeof rigs)[number]) => {
    setCity(r.city); setShift(r.shift); setIcRaw(r.icNumber); setIcName(r.icName ?? "");
    setPicked(null); setEditDetails(false); setMode("open");
    topRef.current?.scrollIntoView({ behavior: "smooth" });
  };
  const newRig = () => { setIcRaw(""); setIcName(""); setPicked(null); setEditDetails(true); setMode("new"); };
  const backToList = () => { setPicked(null); setMode("list"); void mine.refetch(); };
  const formOpen = view === "new" || editDetails || !ready;

  return (
    <div ref={topRef} className="mx-auto max-w-[560px] space-y-4 text-[15px]" style={{ color: RIG.ink }}>
      <div>
        <Kicker>Production FO</Kicker>
        <h1 className="mt-1 text-[30px] font-black leading-tight">Submit rig media</h1>
        <p className="mt-1 text-[14px]" style={{ color: RIG.muted }}>Upload the {types.length} items for each rig in order. Every IC needs all {types.length} each rig day (9 AM to 9 AM), even when the same IC went out yesterday. QA checks each item before it is saved in Google Drive.</p>
      </div>
      <RigDayBanner perItem={status.data?.penaltyPerItem ?? 250} count={types.length} />

      {view === "list" && (
        <section className="rounded-2xl border bg-white p-4 shadow-sm" style={{ borderColor: RIG.line }} data-testid="my-rigs">
          <div className="flex items-end justify-between gap-2">
            <div><Kicker>My rigs today</Kicker><h2 className="text-[20px] font-black">{rigs.length} {rigs.length === 1 ? "rig" : "rigs"} · tap one to open</h2></div>
            <button onClick={newRig} className="inline-flex min-h-10 items-center gap-1.5 rounded-lg px-3 text-[13px] font-bold text-white" style={{ background: RIG.teal }} data-testid="button-new-rig"><Plus className="h-4 w-4" /> New rig</button>
          </div>
          {rigs.map((r) => <RigCard key={`${r.city}|${r.icNumber}`} rig={r} types={types} onOpen={() => openRig(r)} />)}
          {mine.isError && <div className="mt-3"><ErrorState error={mine.error} onRetry={() => mine.refetch()} /></div>}
        </section>
      )}

      {showRig && (
        <section className="rounded-2xl border bg-white p-4 shadow-sm" style={{ borderColor: RIG.line }}>
          {rigs.length > 0 && <button onClick={backToList} className="inline-flex items-center gap-1 text-[13px] font-bold" style={{ color: RIG.teal }} data-testid="button-all-rigs"><ArrowLeft className="h-4 w-4" /> All my rigs</button>}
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
                <span className="mt-1 block text-[12px]" style={{ color: RIG.muted }}>Only decides the folder in Google Drive. All items are due by 9 AM either way.</span>
              </label>
              {/* Every city asks for the IC name (Drive: City / IC name / date / IC-###). Bangalore picks from its fixed list; others type, with names used before suggested. */}
              <label className="block">
                <span className="mb-1 block text-[14px] font-bold">IC name</span>
                {isB ? (
                  <select value={icName} onChange={(e) => { setIcName(e.target.value); setPicked(null); }} className={selectCls} style={{ borderColor: RIG.field }} data-testid="select-rig-ic-name">
                    <option value="">Select IC name</option>
                    {cfg.data.bangaloreIcNames.map((n) => <option key={n} value={n}>{n}</option>)}
                  </select>
                ) : (
                  <>
                    <input value={icName} onChange={(e) => { setIcName(e.target.value); setPicked(null); }} list="rig-ic-names" maxLength={40} autoComplete="off" placeholder="e.g. Mohit" className={selectCls} style={{ borderColor: RIG.field }} data-testid="input-rig-ic-name" />
                    <datalist id="rig-ic-names">{(cfg.data.icNames[city] ?? []).map((n) => <option key={n} value={n} />)}</datalist>
                    <span className="mt-1 block text-[12px]" style={{ color: RIG.muted }}>Type the IC's name the same way every time.</span>
                  </>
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

          {ready && status.data?.previous && (
            <div className={cn("mt-3 rounded-xl border px-4 py-3 text-[14px] font-bold", status.data.previous.penalty ? "border-[#e3b4ad] bg-[#fde4e1] text-[#a12a1c]" : "border-[#9cc9bb] text-[#1d5c54]")} style={status.data.previous.penalty ? undefined : { background: RIG.soft }} data-testid="rig-previous-day">
              Yesterday ({fmtDay(status.data.previous.rigDay)}) · {ic}: {status.data.previous.sent} of {status.data.previous.sent + status.data.previous.missing.length} sent
              {status.data.previous.penalty ? <> · {rupees(status.data.previous.penalty)} penalty<div className="mt-0.5 text-[12px] font-normal">Missing: {status.data.previous.missing.join(", ")}</div></> : " · no penalty"}
            </div>
          )}

          <div className="mt-4 flex items-end justify-between gap-2">
            <Kicker>{types.length} media items · in order</Kicker>
            <button onClick={() => status.refetch()} disabled={!ready} className="inline-flex items-center gap-1 text-[12px] font-bold disabled:opacity-50" style={{ color: RIG.teal }} data-testid="button-rig-refresh">
              <RefreshCw className={cn("h-3.5 w-3.5", status.isFetching && "animate-spin")} /> Refresh
            </button>
          </div>
          {ready && status.isError && <div className="mt-3"><ErrorState error={status.error} onRetry={() => status.refetch()} /></div>}
          {types.map((t, idx) => (
            <ItemRow
              key={t.key}
              n={idx + 1}
              type={t}
              latest={items.find((i) => i.mediaType === t.key)}
              state={stateOf(idx)}
              hint={!ready ? "Fill the rig details first" : idx > 0 ? `Opens after ${types[idx - 1].label}` : ""}
              picked={picked === t.key}
              onUpload={() => setPicked(t.key)}
            />
          ))}
          {ready && status.data && (() => {
            const left = types.filter((t) => !sent(t.key)).length;
            if (!left) return <div className="mt-3 flex items-center gap-2 rounded-lg px-3 py-2 text-[13px] font-bold" style={{ background: RIG.soft, color: RIG.teal }}><Check className="h-4 w-4" /> All {types.length} sent for {ic} today. No penalty.</div>;
            return <div className="mt-3 flex items-center gap-2 rounded-lg bg-[#fff4d6] px-3 py-2 text-[13px] font-bold text-[#8a5a00]" data-testid="rig-items-left"><AlertTriangle className="h-4 w-4 shrink-0" /> {left} of {types.length} still to send. If not sent by 9 AM: {rupees(left * status.data.penaltyPerItem)}.</div>;
          })()}
        </section>
      )}

      {showRig && current && ready && stateOf(types.indexOf(current)) === "open" && (
        <UploadPanel
          key={current.key}
          type={current}
          city={city}
          shift={shift}
          ic={ic}
          icName={icName.trim()}
          maxBytes={current.kind === "photo" ? cfg.data.maxPhotoBytes : cfg.data.maxVideoBytes}
          onClose={() => setPicked(null)}
          onSent={() => { setPicked(null); setMode("open"); setEditDetails(false); void status.refetch(); void mine.refetch(); }}
        />
      )}
      <p className="pb-2 text-center text-[12px]" style={{ color: RIG.muted }}>Uploads stay private until QA approves them. Keep this page open while a file is uploading.</p>
    </div>
  );
}

type MediaType = { key: string; label: string; kind: string };

/** One rig on "My rigs today": progress bar and counts of approved / waiting / rejected / not sent. */
function RigCard({ rig, types, onOpen }: { rig: MyRigsRigsItem; types: MediaType[]; onOpen: () => void }) {
  const latest = types.map((t) => rig.items.find((i) => i.mediaType === t.key));
  const approved = latest.filter((i) => i && (i.status === "approved" || i.status === "saving")).length;
  const waiting = latest.filter((i) => i?.status === "pending").length;
  const rejected = latest.filter((i) => i?.status === "rejected").length;
  const todo = latest.filter((i) => !i).length;
  const pct = (n: number) => `${(n / types.length) * 100}%`;
  return (
    <button onClick={onOpen} className="mt-3 block w-full rounded-xl border p-3 text-left hover:bg-[#f8fbfa]" style={{ borderColor: RIG.line }} data-testid={`rig-card-${rig.icNumber}`}>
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
            <Upload className="h-3.5 w-3.5" /> {latest?.status === "rejected" ? "Upload again" : "Upload"}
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

function UploadPanel({ type, city, shift, ic, icName, maxBytes, onClose, onSent }: {
  type: { key: string; label: string; kind: string }; city: string; shift: RigShift; ic: string; icName: string; maxBytes: number; onClose: () => void; onSent: () => void;
}) {
  const { toast } = useToast();
  const [file, setFile] = useState<File | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const recordRef = useRef<HTMLInputElement>(null);
  const pickRef = useRef<HTMLInputElement>(null);
  const isPhoto = type.kind === "photo";
  const busy = progress != null;

  const choose = (f: File | undefined) => {
    setErr(null);
    if (!f) return;
    if (f.size > maxBytes) { setErr(`This file is ${fmtBytes(f.size)}. The limit is ${fmtBytes(maxBytes)}.`); return; }
    setFile(f);
  };

  const send = async () => {
    if (!file) return;
    setErr(null);
    setProgress(0);
    try {
      const contentType = guessType(file, type.kind);
      const { uploadURL, objectPath } = await requestRigMediaUploadUrl({ mediaType: type.key, name: file.name, size: file.size, contentType });
      await putWithProgress(uploadURL, file, setProgress);
      await createRigMedia({ city, shift, icNumber: ic, icName, mediaType: type.key, objectPath, fileName: file.name, contentType });
      toast({ title: `${type.label} sent`, description: `${type.label} for ${ic} (${city}) is waiting for QA approval.` });
      onSent();
    } catch (e) {
      setErr(errMsg(e));
      setProgress(null);
    }
  };

  return (
    <section className="rounded-2xl border-2 bg-white p-4 shadow-sm" style={{ borderColor: "#9cc9bb" }} data-testid="rig-upload-panel">
      <div className="flex items-start justify-between">
        <div>
          <Kicker>New submission</Kicker>
          <h3 className="text-[19px] font-black">Upload {type.label}</h3>
          <div className="text-[12px]" style={{ color: RIG.muted }}>{ic} · {city}{icName ? ` · ${icName}` : ""} · {shift === "night" ? "Night" : "Day"} shift · {isPhoto ? "Photo" : "Video"}</div>
        </div>
        <button onClick={onClose} disabled={busy} aria-label="Close" className="grid h-10 w-10 place-items-center rounded-lg bg-[#eef1f0] disabled:opacity-50"><X className="h-4 w-4" /></button>
      </div>
      <div className="mt-3 grid place-items-center rounded-xl border-2 border-dashed px-3 py-6 text-center" style={{ background: "#f8fbfa", borderColor: "#9cc9bb" }}>
        <div className="grid h-10 w-10 place-items-center rounded-full bg-white shadow-sm" style={{ color: RIG.teal }}>{busy ? <Loader2 className="h-5 w-5 animate-spin" /> : <Upload className="h-5 w-5" />}</div>
        {file ? (
          <>
            <div className="mt-2 max-w-full truncate text-[15px] font-bold" data-testid="text-rig-file">{file.name}</div>
            <div className="text-[12px]" style={{ color: RIG.muted }}>{fmtBytes(file.size)}</div>
          </>
        ) : (
          <>
            <div className="mt-2 text-[15px] font-bold">Choose a {isPhoto ? "photo" : "video file"}</div>
            <div className="text-[12px]" style={{ color: RIG.muted }}>{isPhoto ? "JPG, PNG, WEBP or HEIC · up to 25 MB" : "MP4, MOV, M4V, WEBM, AVI, MKV or 3GP · up to 1 GB"}</div>
          </>
        )}
        {!busy && (
          <div className="mt-3 flex flex-wrap justify-center gap-2">
            <button onClick={() => recordRef.current?.click()} className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border bg-white px-3 text-[13px] font-bold" style={{ borderColor: RIG.field }} data-testid="button-rig-record"><Camera className="h-4 w-4" /> {isPhoto ? "Take photo" : "Record"}</button>
            <button onClick={() => pickRef.current?.click()} className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border bg-white px-3 text-[13px] font-bold" style={{ borderColor: RIG.field }} data-testid="button-rig-pick"><Upload className="h-4 w-4" /> From phone</button>
          </div>
        )}
        <input ref={recordRef} type="file" accept={isPhoto ? "image/*" : "video/*"} capture="environment" className="hidden" onChange={(e) => { choose(e.target.files?.[0]); e.target.value = ""; }} />
        <input ref={pickRef} type="file" accept={isPhoto ? PHOTO_ACCEPT : VIDEO_ACCEPT} className="hidden" onChange={(e) => { choose(e.target.files?.[0]); e.target.value = ""; }} data-testid="input-rig-file" />
      </div>
      {busy && (
        <div className="mt-3">
          <div className="h-2 overflow-hidden rounded-full bg-[#eef1f0]"><div className="h-full transition-[width]" style={{ width: `${Math.round((progress ?? 0) * 100)}%`, background: RIG.teal }} /></div>
          <div className="mt-1 text-[12px] font-bold" style={{ color: RIG.muted }}>Uploading… {Math.round((progress ?? 0) * 100)}%. Keep this page open.</div>
        </div>
      )}
      {err && <div className="mt-3 rounded-lg bg-[#fde4e1] px-3 py-2 text-[13px] font-bold text-[#a12a1c]" data-testid="text-rig-error">{err}</div>}
      <div className="mt-3 flex justify-end">
        <button onClick={send} disabled={!file || busy} className="min-h-11 rounded-lg px-4 text-[14px] font-bold text-white disabled:opacity-50" style={{ background: RIG.teal }} data-testid="button-rig-send">
          {busy ? "Uploading…" : "Upload for approval"}
        </button>
      </div>
    </section>
  );
}
