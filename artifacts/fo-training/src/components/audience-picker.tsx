import { useMemo, useState } from "react";
import { Check, Factory, GraduationCap, MapPin, Search, ShieldCheck, UserCheck, Users } from "lucide-react";
import { useListUsers, type Audience, type User } from "@workspace/api-client-react";
import { cn } from "@/lib/utils";
import { inputCls } from "@/components/bits";

export const ALL_FOS: Audience = { all: true, userIds: [], icIds: [], cities: [] };

const norm = (c: string) => c.trim().toLowerCase();
const STAGE_LABEL = { ojt: "OJT", production: "Production" } as const;

/** The FOs an audience reaches, using the same rule as the server: picked FOs + FOs under picked ICs + FOs in picked cities. */
export function recipientsOf(a: Audience, users: User[]): User[] {
  if (a.supervisors) return users.filter((u) => u.role === "supervisor");
  const fos = users.filter((u) => u.role === "fo");
  if (a.all) return fos;
  if (a.stage) return fos.filter((f) => f.stage === a.stage);
  const cities = new Set(a.cities.map(norm));
  return fos.filter((f) => a.userIds.includes(f.id) || (f.icId != null && a.icIds.includes(f.icId)) || cities.has(norm(f.city)));
}

export function isEmptyAudience(a: Audience) {
  return !a.all && !a.stage && !a.supervisors && !a.userIds.length && !a.icIds.length && !a.cities.length;
}

/** Publish button text that follows the chosen audience. */
export function publishLabel(a: Audience, count: number) {
  if (a.all) return "Publish to all FOs";
  if (a.supervisors) return count ? `Publish to ${count} supervisor${count === 1 ? "" : "s"}` : "No supervisors yet";
  if (a.stage && !count) return `No FOs in ${STAGE_LABEL[a.stage]} yet`;
  if (a.stage) return `Publish to ${count} ${STAGE_LABEL[a.stage]} FO${count === 1 ? "" : "s"}`;
  if (!count) return "Pick who gets it";
  return `Publish to ${count} FO${count === 1 ? "" : "s"}`;
}

function Chip({ on, onClick, children, testId }: { on: boolean; onClick: () => void; children: React.ReactNode; testId?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={on}
      className={cn("inline-flex min-h-10 items-center gap-1.5 rounded-full border-2 px-3 text-sm font-bold", on ? "border-foreground bg-primary text-primary-foreground" : "border-foreground/40 bg-card hover:border-foreground")}
      data-testid={testId}
    >
      {on && <Check className="h-4 w-4" />}
      {children}
    </button>
  );
}

type Tab = "cities" | "ics" | "fos";
const TABS: { key: Tab; label: string; icon: typeof Users }[] = [
  { key: "cities", label: "City", icon: MapPin },
  { key: "ics", label: "IC", icon: UserCheck },
  { key: "fos", label: "Pick FOs", icon: Users },
];
const FO_LIMIT = 40;

const Label = ({ children }: { children: React.ReactNode }) => <span className="mb-1.5 block text-sm font-bold uppercase tracking-wide">{children}</span>;

type Mode = "all" | "ojt" | "production" | "chosen" | "supervisors";
const modeOf = (a: Audience): Mode => (a.all ? "all" : a.supervisors ? "supervisors" : a.stage ?? "chosen");

/**
 * Staff: choose who an update or quiz goes to. allowStage adds "OJT FOs" and "Production FOs" (worked out at publish time);
 * allowSupervisors adds "Supervisors" (supervisor-only quiz).
 */
export function AudiencePicker({ value, onChange, allowStage = false, allowSupervisors = false }: { value: Audience; onChange: (a: Audience) => void; allowStage?: boolean; allowSupervisors?: boolean }) {
  const users = useListUsers();
  const all = users.data ?? [];
  const fos = useMemo(() => all.filter((u) => u.role === "fo").sort((a, b) => a.name.localeCompare(b.name)), [all]);
  const ics = useMemo(() => all.filter((u) => u.role === "supervisor" || u.role === "trainer").sort((a, b) => a.name.localeCompare(b.name)), [all]);
  const cities = useMemo(() => {
    const m = new Map<string, string>();
    for (const f of fos) if (!m.has(norm(f.city))) m.set(norm(f.city), f.city.trim());
    return [...m.values()].sort((a, b) => a.localeCompare(b));
  }, [fos]);
  const [q, setQ] = useState("");
  const [tab, setTab] = useState<Tab>("cities");
  const count = recipientsOf(value, all).length;

  const toggle = <K extends "userIds" | "icIds" | "cities">(k: K, v: Audience[K][number]) => {
    const list = value[k] as (typeof v)[];
    onChange({ ...value, [k]: list.includes(v) ? list.filter((x) => x !== v) : [...list, v] });
  };
  const underIc = (id: number) => fos.filter((f) => f.icId === id).length;
  const inCity = (c: string) => fos.filter((f) => norm(f.city) === norm(c)).length;
  const shown = fos.filter((f) => { const n = q.trim().toLowerCase(); return !n || f.name.toLowerCase().includes(n) || f.city.toLowerCase().includes(n); });

  return (
    <div className="space-y-3" data-testid="field-audience">
      <Label>Send to</Label>
      <div className={cn("grid gap-2", allowStage && allowSupervisors ? "grid-cols-2 sm:grid-cols-3" : allowStage ? "grid-cols-2 sm:grid-cols-4" : "grid-cols-2")}>
        {([
          { mode: "all", label: "All FOs", icon: Users },
          ...(allowStage ? [{ mode: "ojt", label: "OJT FOs", icon: GraduationCap }, { mode: "production", label: "Production FOs", icon: Factory }] : []),
          { mode: "chosen", label: "Chosen FOs", icon: UserCheck },
          ...(allowSupervisors ? [{ mode: "supervisors", label: "Supervisors", icon: ShieldCheck }] : []),
        ] as { mode: Mode; label: string; icon: typeof Users }[]).map((o) => (
          <button
            key={o.mode}
            type="button"
            onClick={() => onChange(o.mode === "all" ? ALL_FOS : o.mode === "supervisors" ? { all: false, userIds: [], icIds: [], cities: [], supervisors: true } : o.mode === "chosen" ? { ...value, all: false, stage: null, supervisors: false } : { all: false, userIds: [], icIds: [], cities: [], stage: o.mode })}
            className={cn("flex min-h-12 items-center justify-center gap-2 rounded-xl border-2 px-2 text-center font-bold leading-tight", modeOf(value) === o.mode ? "border-foreground bg-accent text-accent-foreground" : "border-foreground/40 bg-card")}
            data-testid={`audience-${o.mode}`}
          >
            <o.icon className="h-5 w-5 shrink-0" /> {o.label}
          </button>
        ))}
      </div>

      {modeOf(value) === "chosen" && (
        <div className="rounded-xl border-2 border-foreground/40">
          <div className="grid grid-cols-3 border-b-2 border-foreground/20" role="tablist">
            {TABS.map((t) => {
              const n = t.key === "cities" ? value.cities.length : t.key === "ics" ? value.icIds.length : value.userIds.length;
              return (
                <button
                  key={t.key}
                  type="button"
                  role="tab"
                  aria-selected={tab === t.key}
                  onClick={() => setTab(t.key)}
                  className={cn("flex min-h-11 items-center justify-center gap-1.5 px-1 text-sm font-bold", tab === t.key ? "bg-foreground text-background" : "hover:bg-foreground/5")}
                  data-testid={`audience-tab-${t.key}`}
                >
                  <t.icon className="h-4 w-4 shrink-0" /><span className="truncate">{t.label}</span>{n > 0 && <span className="rounded-full bg-accent px-1.5 text-xs text-accent-foreground">{n}</span>}
                </button>
              );
            })}
          </div>
          <div className="p-3">
            {tab === "cities" && (cities.length ? (
              <div className="flex max-h-40 flex-wrap gap-2 overflow-y-auto">
                {cities.map((c) => <Chip key={c} on={value.cities.some((x) => norm(x) === norm(c))} onClick={() => onChange({ ...value, cities: value.cities.some((x) => norm(x) === norm(c)) ? value.cities.filter((x) => norm(x) !== norm(c)) : [...value.cities, c] })} testId={`audience-city-${c}`}>{c} <span className="opacity-70">{inCity(c)}</span></Chip>)}
              </div>
            ) : <p className="text-sm text-muted-foreground">No FOs yet.</p>)}

            {tab === "ics" && (ics.length ? (
              <>
                <div className="flex max-h-40 flex-wrap gap-2 overflow-y-auto">
                  {ics.map((ic) => <Chip key={ic.id} on={value.icIds.includes(ic.id)} onClick={() => toggle("icIds", ic.id)} testId={`audience-ic-${ic.id}`}>{ic.name} <span className="opacity-70">{underIc(ic.id)}</span></Chip>)}
                </div>
                {ics.every((ic) => !underIc(ic.id)) && <p className="mt-2 text-sm text-muted-foreground">No FO has an IC yet. Set one on the People page.</p>}
              </>
            ) : <p className="text-sm text-muted-foreground">No supervisors or trainers yet.</p>)}

            {tab === "fos" && (
              <>
                <div className="relative mb-2">
                  <Search className="pointer-events-none absolute left-3.5 top-1/2 h-5 w-5 -translate-y-1/2 text-muted-foreground" />
                  <input className={`${inputCls} pl-11`} placeholder="Search name or city" value={q} onChange={(e) => setQ(e.target.value)} data-testid="input-audience-search" />
                </div>
                <ul className="max-h-48 space-y-0.5 overflow-y-auto">
                  {shown.slice(0, FO_LIMIT).map((f) => {
                    const on = value.userIds.includes(f.id);
                    return (
                      <li key={f.id}>
                        <button type="button" onClick={() => toggle("userIds", f.id)} className={cn("flex min-h-11 w-full items-center gap-3 rounded-lg px-2 text-left", on ? "bg-primary/15" : "hover:bg-foreground/5")} data-testid={`audience-fo-${f.id}`}>
                          <span className={cn("grid h-6 w-6 shrink-0 place-items-center rounded border-2 border-foreground", on && "bg-primary text-primary-foreground")}>{on && <Check className="h-4 w-4" />}</span>
                          <span className="min-w-0 flex-1 truncate font-bold">{f.name}</span>
                          <span className="shrink-0 text-sm text-muted-foreground">{f.city}</span>
                        </button>
                      </li>
                    );
                  })}
                  {!shown.length && <li className="p-2 text-sm text-muted-foreground">No FOs match.</li>}
                </ul>
                {shown.length > FO_LIMIT && <p className="mt-1 text-xs text-muted-foreground">Showing {FO_LIMIT} of {shown.length}. Search to find others.</p>}
              </>
            )}
          </div>
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <p className="font-bold" data-testid="text-audience-count">
          {value.all ? `All ${count} FOs will get it.` : value.supervisors ? `All ${count} supervisor${count === 1 ? "" : "s"} will get it. FOs won't see it.` : value.stage ? `${count} FO${count === 1 ? "" : "s"} in ${STAGE_LABEL[value.stage]} right now will get it.` : `${count} FO${count === 1 ? "" : "s"} will get it.`}
        </p>
        {modeOf(value) === "chosen" && !isEmptyAudience(value) && (
          <button type="button" onClick={() => onChange({ all: false, userIds: [], icIds: [], cities: [] })} className="min-h-9 font-bold underline" data-testid="button-audience-clear">Clear</button>
        )}
      </div>
    </div>
  );
}

/** Staff: one line saying who an item was sent to, with the names on hover/tap. */
export function SentTo({ audience, recipientIds, testId }: { audience?: Audience; recipientIds?: number[] | null; testId?: string }) {
  const users = useListUsers();
  const [open, setOpen] = useState(false);
  if (audience?.supervisors) return <div className="mt-2 inline-flex items-center gap-1.5 text-sm font-bold" data-testid={testId}><ShieldCheck className="h-4 w-4" /> Supervisors only</div>;
  if (!recipientIds) return <div className="mt-2 inline-flex items-center gap-1.5 text-sm font-bold" data-testid={testId}><Users className="h-4 w-4" /> Sent to all FOs</div>;
  const byId = new Map((users.data ?? []).map((u) => [u.id, u]));
  const parts: string[] = [];
  if (audience?.stage) parts.push(`${STAGE_LABEL[audience.stage]} FOs`);
  if (audience?.cities.length) parts.push(audience.cities.join(", "));
  if (audience?.icIds.length) parts.push(`under ${audience.icIds.map((id) => byId.get(id)?.name ?? "a removed IC").join(", ")}`);
  if (audience?.userIds.length) parts.push(`${audience.userIds.length} picked`);
  const names = recipientIds.map((id) => byId.get(id)?.name ?? "Removed FO");
  return (
    <div className="mt-2 text-sm" data-testid={testId}>
      <button type="button" onClick={() => setOpen(!open)} className="inline-flex min-h-9 items-center gap-1.5 font-bold underline">
        <UserCheck className="h-4 w-4" /> Sent to {recipientIds.length} FO{recipientIds.length === 1 ? "" : "s"}
      </button>
      {parts.length > 0 && <span className="line-clamp-1 text-muted-foreground">{parts.join(" · ")}</span>}
      {open && <p className="mt-1 max-h-24 overflow-y-auto text-muted-foreground">{names.join(", ")}</p>}
    </div>
  );
}
