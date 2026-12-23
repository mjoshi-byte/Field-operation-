import { Check, ChevronRight, Clock, Image as ImageIcon, Lock, Play, Plus, Upload } from "lucide-react";

const RIG = { ink: "#0f2a2e", teal: "#1d5c54", soft: "#eef6f3", line: "#dfe7e4", field: "#cfdcd8", muted: "#5b6f6c" };
const ST = {
  approved: { label: "Approved", cls: "bg-[#dff3ea] text-[#1d5c54]" },
  pending: { label: "Waiting for review", cls: "bg-[#fff4d6] text-[#8a5a00]" },
  rejected: { label: "Rejected", cls: "bg-[#fde4e1] text-[#a12a1c]" },
  todo: { label: "Not sent", cls: "bg-[#f1f3f2] text-[#5b6f6c]" },
};
const Kicker = ({ children }: { children: React.ReactNode }) => <div className="text-[11px] font-extrabold uppercase tracking-[0.16em]" style={{ color: RIG.teal }}>{children}</div>;

const rigs = [
  { ic: "IC-0", name: "Mohit", city: "Bangalore", shift: "Night", approved: 4, pending: 2, rejected: 1, todo: 3, open: true },
  { ic: "IC-121", name: "Hari", city: "Bangalore", shift: "Day", approved: 10, pending: 0, rejected: 0, todo: 0 },
  { ic: "IC-87", name: "Tejas", city: "Bangalore", shift: "Day", approved: 2, pending: 1, rejected: 0, todo: 7 },
];

const items: { label: string; kind: "video" | "photo"; st: keyof typeof ST; note?: string }[] = [
  { label: "Pre-check", kind: "video", st: "approved" },
  { label: "Pre-pack", kind: "video", st: "approved" },
  { label: "Data Collector", kind: "photo", st: "approved" },
  { label: "Environment", kind: "video", st: "approved" },
  { label: "Installation", kind: "video", st: "rejected", note: "Video is blurry, record again" },
  { label: "Armband", kind: "photo", st: "pending" },
  { label: "Rig Preview", kind: "video", st: "pending" },
  { label: "Post-check", kind: "video", st: "todo" },
  { label: "Post-pack", kind: "video", st: "todo" },
  { label: "SD Card Image", kind: "photo", st: "todo" },
];

function Bar({ r }: { r: (typeof rigs)[number] }) {
  const seg = (n: number, c: string) => <div style={{ width: `${n * 10}%`, background: c }} />;
  return <div className="mt-2 flex h-2 overflow-hidden rounded-full bg-[#eef1f0]">{seg(r.approved, "#1d7a4f")}{seg(r.pending, "#e0a526")}{seg(r.rejected, "#c0392b")}</div>;
}

export function MyRigs() {
  return (
    <div className="min-h-screen bg-[#f3f5f9] p-6 text-[15px]" style={{ color: RIG.ink, fontFamily: "'Hanken Grotesk', system-ui, sans-serif" }}>
      <div className="mx-auto grid max-w-[1180px] grid-cols-2 gap-8">
        {/* Screen 1: list */}
        <div className="space-y-4">
          <div className="text-[12px] font-bold text-[#8a5a00]">① Top of the Rig media page</div>
          <div className="rounded-2xl p-4 text-white" style={{ background: RIG.teal }}>
            <div className="text-[11px] font-extrabold uppercase tracking-[0.16em] text-white/75">Today's rig day</div>
            <div className="mt-0.5 text-[18px] font-black">Tue, 22 Dec, 9:00 am → Wed, 23 Dec, 9:00 am</div>
            <div className="mt-1.5 flex items-center gap-1.5 text-[14px] font-bold"><Clock className="h-4 w-4" /> 14 h 48 m left · ₹250 per missing item</div>
          </div>
          <section className="rounded-2xl border bg-white p-4 shadow-sm" style={{ borderColor: RIG.line }}>
            <div className="flex items-end justify-between">
              <div><Kicker>My rigs today</Kicker><h2 className="text-[20px] font-black">3 rigs · tap one to open</h2></div>
              <button className="inline-flex min-h-10 items-center gap-1.5 rounded-lg px-3 text-[13px] font-bold text-white" style={{ background: RIG.teal }}><Plus className="h-4 w-4" /> New rig</button>
            </div>
            {rigs.map((r) => {
              const sent = r.approved + r.pending;
              return (
                <div key={r.ic} className={`mt-3 rounded-xl border p-3 ${r.open ? "ring-2 ring-[#1d5c54]" : ""}`} style={{ borderColor: RIG.line }}>
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="text-[16px] font-black">{r.ic} · {r.name}</div>
                      <div className="text-[12px]" style={{ color: RIG.muted }}>{r.city} · {r.shift} shift · {sent} of 10 sent</div>
                    </div>
                    <ChevronRight className="h-5 w-5" />
                  </div>
                  <Bar r={r} />
                  <div className="mt-2 flex flex-wrap gap-1.5 text-[11px] font-bold">
                    {r.approved > 0 && <span className={`rounded-full px-2 py-0.5 ${ST.approved.cls}`}>{r.approved} approved</span>}
                    {r.pending > 0 && <span className={`rounded-full px-2 py-0.5 ${ST.pending.cls}`}>{r.pending} waiting</span>}
                    {r.rejected > 0 && <span className={`rounded-full px-2 py-0.5 ${ST.rejected.cls}`}>{r.rejected} rejected · upload again</span>}
                    {r.todo > 0 ? <span className={`rounded-full px-2 py-0.5 ${ST.todo.cls}`}>{r.todo} not sent</span> : <span className="rounded-full bg-[#dff3ea] px-2 py-0.5 text-[#1d5c54]">All done</span>}
                  </div>
                </div>
              );
            })}
          </section>
        </div>

        {/* Screen 2: opened rig */}
        <div className="space-y-4">
          <div className="text-[12px] font-bold text-[#8a5a00]">② After tapping IC-0 (details filled in for them)</div>
          <section className="rounded-2xl border bg-white p-4 shadow-sm" style={{ borderColor: RIG.line }}>
            <div className="text-[12px] font-bold" style={{ color: RIG.teal }}>← All my rigs</div>
            <h2 className="mt-1 text-[20px] font-black">IC-0 · Mohit</h2>
            <div className="text-[12px]" style={{ color: RIG.muted }}>Bangalore · Night shift · 6 of 10 sent · 4 still to send (₹1,000 if not sent by 9 AM)</div>
            {items.map((it, i) => {
              const s = ST[it.st];
              const Icon = it.kind === "photo" ? ImageIcon : Play;
              const canPlay = it.st === "pending";
              const next = i === 4;
              const locked = it.st === "todo";
              return (
                <div key={it.label} className="mt-2.5 flex items-center gap-3 border-t pt-2.5" style={{ borderColor: "#eef1f0" }}>
                  <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg" style={{ background: RIG.soft, color: RIG.teal }}><Icon className="h-4 w-4" /></span>
                  <div className="min-w-0 flex-1">
                    <div className="text-[14px] font-bold">{i + 1}. {it.label}</div>
                    {it.note ? <div className="text-[12px] font-bold text-[#a12a1c]">Reason: {it.note}</div> : <div className="text-[12px]" style={{ color: RIG.muted }}>{it.st === "approved" ? "Saved in Google Drive" : it.st === "pending" ? "Sent 7:42 pm" : "Opens after the one above"}</div>}
                  </div>
                  {canPlay && <button className="rounded-lg border px-2.5 py-1.5 text-[12px] font-bold" style={{ borderColor: RIG.field }}>▶ Open</button>}
                  {next ? <button className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[12px] font-bold text-white" style={{ background: RIG.teal }}><Upload className="h-3.5 w-3.5" /> Upload again</button>
                    : locked ? <Lock className="h-4 w-4 text-[#c98a2b]" />
                    : <span className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-bold ${s.cls}`}>{it.st === "approved" && <Check className="mr-0.5 inline h-3 w-3" />}{s.label}</span>}
                </div>
              );
            })}
          </section>
        </div>
      </div>
    </div>
  );
}
