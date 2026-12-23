import { useMemo, useRef, useState } from "react";
import { AlertTriangle, ClipboardPaste, Download, FileSpreadsheet, Pencil, Plus, Trash2, Users } from "lucide-react";
import { createUsersBulk, updateUsersBulk, useListUsers, type Language, type Role, type Stage, type User } from "@workspace/api-client-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { useRefreshAll } from "@/lib/session";
import { LANG, ROLE, errMsg } from "@/lib/fmt";
import { cn } from "@/lib/utils";
import { downloadCsv, readSheetFile } from "@/lib/sheet-file";
import { parsePeopleSheet } from "@/lib/people-sheet";
import { Btn, Field, inputCls } from "@/components/bits";
import { CityInput } from "@/components/city-input";

/** Fields an update row can change on an existing person. */
const EDITABLE = ["name", "city", "mobile", "language", "stage", "icId"] as const;
type Editable = (typeof EDITABLE)[number];
/**
 * icText: the IC as written in an imported file, kept until it matches a supervisor/trainer. error: the server's reason a row failed.
 * update: the row changes the existing person with this email instead of adding someone.
 * given: fields that came from the file/paste or were typed by the admin. When a row becomes an update, every other field
 * is copied from the existing person, so a blank or missing column never wipes what is already saved.
 */
type Row = {
  key: number; name: string; email: string; mobile: string; city: string; role: Role; language: Language; stage: Stage; icId: string;
  icText?: string; error?: string; update?: boolean; given?: Partial<Record<Editable, true>>;
};
type Defaults = Pick<Row, "city" | "role" | "language" | "stage">;

const ROLE_ORDER: Role[] = ["fo", "trainer", "supervisor", "qa", "viewer", "admin"];
const MAX_ROWS = 300; // the server's limit per batch
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
let nextKey = 1;
const blank = (d: Defaults, extra: Partial<Row> = {}): Row => ({ key: nextKey++, name: "", email: "", mobile: "", icId: "", ...d, ...extra });
const isEmpty = (r: Row) => !r.name.trim() && !r.email.trim() && !r.mobile.trim();
const cell = "h-11 px-2 text-sm";
const GRID = "lg:grid-cols-[1.2fr_1.5fr_1fr_1fr_0.9fr_0.9fr_0.8fr_1fr_44px]";

export function downloadPeopleTemplate() {
  downloadCsv("people-template.csv", [
    ["Name", "Email", "City", "Mobile", "IC"],
    ["Ravi Kumar", "ravi.kumar@example.com", "Pune", "9876543210", "Sunita Rao"],
    ["Asha Patel", "asha.patel@example.com", "Surat", "", "sunita.rao@example.com"],
  ]);
}

/** Paste lines like "Name, Email, City, Mobile" (comma or tab separated). */
function parsePaste(text: string, d: Defaults): Row[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((line) => line.split(line.includes("\t") ? "\t" : ",").map((c) => c.trim()))
    .filter((c) => !(c[0]?.toLowerCase() === "name" && c[1]?.toLowerCase().includes("email"))) // skip a header row
    .map(([name = "", email = "", city = "", mobile = ""]) => blank(d, { name, email, city: city || d.city, mobile, given: { ...(name ? { name: true } : {}), ...(city ? { city: true } : {}), ...(mobile ? { mobile: true } : {}) } }));
}

/** What's wrong with a row right now, checked live as the admin edits. */
function rowProblem(r: Row, dupes: Set<string>, existing: Map<string, User>) {
  const email = r.email.trim().toLowerCase();
  if (!r.name.trim()) return "Name is missing";
  if (!email) return "Email is missing";
  if (!EMAIL_RE.test(email)) return "Email doesn't look right";
  if (!r.city.trim()) return "City is missing";
  if (existing.has(email) && !r.update) return "Already on the People list. Update this person instead, or skip the row.";
  if (dupes.has(email)) return "This email appears more than once below";
  if (r.role === "fo" && r.icText && !r.icId) return `IC "${r.icText}" not found. Pick an IC or choose No IC.`;
  return r.error;
}

const userIcId = (u: User) => (u.icId != null ? String(u.icId) : "");

/** Turns a row into an update of person u: fields the admin didn't give are copied from u. Role can't change here. */
function asUpdate(r: Row, u: User): Row {
  const g = r.given ?? {};
  return {
    ...r,
    update: true,
    error: undefined,
    role: u.role,
    name: g.name ? r.name : u.name,
    city: g.city ? r.city : (u.city ?? ""),
    mobile: g.mobile ? r.mobile : (u.mobile ?? ""),
    language: g.language ? r.language : u.language,
    stage: g.stage ? r.stage : (u.stage ?? "ojt"),
    icId: g.icId ? r.icId : userIcId(u),
    icText: g.icId ? r.icText : undefined,
  };
}

type Change = { field: string; from: string; to: string };
/** What an update row will change on person u. */
function changesFor(r: Row, u: User, icName: (id: string) => string): Change[] {
  const out: Change[] = [];
  const add = (field: string, from: string, to: string) => from !== to && out.push({ field, from: from || "(none)", to: to || "(none)" });
  add("Name", u.name, r.name.trim());
  add("City", u.city ?? "", r.city.trim());
  add("Mobile", u.mobile ?? "", r.mobile.trim());
  if (r.language !== u.language) out.push({ field: "Language", from: LANG[u.language], to: LANG[r.language] });
  if (u.role === "fo") {
    if (r.stage !== (u.stage ?? "ojt")) out.push({ field: "Stage", from: u.stage === "production" ? "Production" : "OJT", to: r.stage === "production" ? "Production" : "OJT" });
    if (r.icId !== userIcId(u)) add("IC", icName(userIcId(u)), icName(r.icId));
  }
  return out;
}

export function BulkPeopleDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (b: boolean) => void }) {
  const refresh = useRefreshAll();
  const { toast } = useToast();
  const users = useListUsers();
  const [d, setD] = useState<Defaults>({ city: "", role: "fo", language: "hi", stage: "ojt" });
  const [rows, setRows] = useState<Row[]>(() => [blank(d), blank(d), blank(d)]);
  const [paste, setPaste] = useState("");
  const [showPaste, setShowPaste] = useState(false);
  const [busy, setBusy] = useState(false);
  const [fileNote, setFileNote] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  const ics = useMemo(() => (users.data ?? []).filter((u) => u.role === "supervisor" || u.role === "trainer").sort((a, b) => a.name.localeCompare(b.name)), [users.data]);
  const existing = useMemo(() => new Map((users.data ?? []).filter((u) => u.email).map((u) => [u.email!.toLowerCase(), u] as const)), [users.data]);
  const icName = (id: string) => (id ? (users.data ?? []).find((u) => String(u.id) === id)?.name ?? "Unknown" : "");
  const personFor = (r: Row) => existing.get(r.email.trim().toLowerCase());
  // A row is an update only while its email still belongs to someone on People.
  const isUpdate = (r: Row) => !!r.update && !!personFor(r);
  const filled = rows.filter((r) => !isEmpty(r));
  const changes = new Map(filled.flatMap((r) => { const u = isUpdate(r) ? personFor(r) : undefined; return u ? [[r.key, changesFor(r, u, icName)] as const] : []; }));
  const newRows = filled.filter((r) => !isUpdate(r));
  const updateRows = filled.filter((r) => (changes.get(r.key)?.length ?? 0) > 0);
  const unchanged = filled.length - newRows.length - updateRows.length;
  const couldUpdate = filled.filter((r) => !isUpdate(r) && personFor(r));
  const problems = useMemo(() => {
    const count = new Map<string, number>();
    for (const r of filled) {
      const e = r.email.trim().toLowerCase();
      if (e) count.set(e, (count.get(e) ?? 0) + 1);
    }
    const dupes = new Set([...count].filter(([, n]) => n > 1).map(([e]) => e));
    return new Map(filled.map((r) => [r.key, rowProblem(r, dupes, existing)] as const).filter(([, p]) => !!p));
  }, [filled, existing]);

  const setRow = (key: number, patch: Partial<Row>) =>
    setRows((p) => p.map((r) => {
      if (r.key !== key) return r;
      const given = { ...r.given };
      for (const k of EDITABLE) if (k in patch) given[k] = true;
      // A new email means a different person (or a new one), so the row stops being an update.
      return { ...r, ...patch, given, error: undefined, ...("email" in patch ? { update: false } : {}) };
    }));

  const markUpdate = (keys: Set<number>) =>
    setRows((p) => p.map((r) => { const u = keys.has(r.key) ? personFor(r) : undefined; return u ? asUpdate(r, u) : r; }));
  const markAllUpdates = () => {
    const n = couldUpdate.length;
    markUpdate(new Set(couldUpdate.map((r) => r.key)));
    toast({ title: `${n} row${n === 1 ? "" : "s"} will update people already on the list`, description: "Each row shows what will change. Columns left blank keep what's saved." });
  };

  // Defaults are for new people only, so they never overwrite an existing person's stage or language by accident.
  const applyDefaultsToAll = () => setRows((p) => p.map((r) => (isUpdate(r) ? r : { ...r, ...(d.city ? { city: d.city } : {}), role: d.role, language: d.language, stage: d.stage })));

  const addRows = (added: Row[], what: string) => {
    setRows((p) => [...p.filter((r) => !isEmpty(r)), ...added]);
    toast({ title: `${added.length} row${added.length === 1 ? "" : "s"} added from ${what}`, description: "Check them below, fix or skip any marked rows, then click Add." });
  };

  const addPasted = () => {
    const parsed = parsePaste(paste, d);
    if (!parsed.length) { toast({ title: "Nothing to add", description: "Paste one person per line.", variant: "destructive" }); return; }
    addRows(parsed, "the paste");
    setPaste("");
    setShowPaste(false);
  };

  const importFile = async (file: File) => {
    setFileNote("");
    try {
      const sheet = await readSheetFile(file);
      const found = parsePeopleSheet(sheet, d, ics);
      if (!found) {
        toast({ title: "Couldn't find the columns", description: "The first row needs headings: Name, Email, City, Mobile (and IC if you have it). Download the template to see the layout.", variant: "destructive" });
        return;
      }
      const { cols } = found;
      const parsed = found.people.map((p) => blank(d, p));
      if (!parsed.length) { toast({ title: "No people found in that file", variant: "destructive" }); return; }
      const ignored = (["city", "mobile", "ic"] as const).filter((k) => cols[k] < 0);
      setFileNote(`Read ${parsed.length} ${parsed.length === 1 ? "person" : "people"} from ${file.name}.${ignored.length ? ` No ${ignored.map((k) => (k === "ic" ? "IC" : k)).join(" / ")} column found${ignored.includes("city") ? "; the city above is used" : ""}.` : ""}`);
      addRows(parsed, file.name);
    } catch (er) {
      toast({ title: "Couldn't read that file", description: (er as Error).message, variant: "destructive" });
    } finally {
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const skipProblemRows = () => {
    const n = problems.size;
    setRows((p) => {
      const left = p.filter((r) => isEmpty(r) || !problems.has(r.key));
      return left.length ? left : [blank(d)];
    });
    toast({ title: `Skipped ${n} row${n === 1 ? "" : "s"}` });
  };

  const submit = async () => {
    if (!newRows.length && !updateRows.length) {
      toast({ title: filled.length ? "Nothing to change" : "Add at least one person", description: filled.length ? "The update rows match what's already saved." : undefined, variant: "destructive" });
      return;
    }
    if (problems.size) { toast({ title: `${problems.size} row${problems.size === 1 ? " needs" : "s need"} fixing`, description: "Fix the marked rows or skip them.", variant: "destructive" }); return; }
    if (newRows.length > MAX_ROWS || updateRows.length > MAX_ROWS) { toast({ title: `Up to ${MAX_ROWS} new and ${MAX_ROWS} updated people at a time`, description: "Split the file and do the rest after.", variant: "destructive" }); return; }

    setBusy(true);
    const left: Row[] = [];
    let anyDone = false;
    try {
      if (newRows.length) {
        const sent = newRows;
        const res = await createUsersBulk({
          people: sent.map((r) => ({
            name: r.name.trim(), email: r.email.trim(), city: r.city.trim(), mobile: r.mobile.trim() || undefined,
            role: r.role, language: r.language, stage: r.role === "fo" ? r.stage : undefined,
            icId: r.role === "fo" && r.icId ? Number(r.icId) : undefined,
          })),
          sendPasswordEmail: false,
        });
        const errs = new Map(res.failed.map((f) => [f.row, f.error]));
        left.push(...sent.flatMap((r, i) => (errs.has(i + 1) ? [{ ...r, error: errs.get(i + 1) }] : [])));
        if (res.created.length) {
          anyDone = true;
          toast({ title: `Added ${res.created.length} ${res.created.length === 1 ? "person" : "people"}` });
        }
      }
      if (updateRows.length) {
        const sent = updateRows;
        const res = await updateUsersBulk({
          people: sent.map((r) => {
            const fields = new Set(changes.get(r.key)!.map((c) => c.field));
            return {
              email: r.email.trim(),
              ...(fields.has("Name") ? { name: r.name.trim() } : {}),
              ...(fields.has("City") ? { city: r.city.trim() } : {}),
              ...(fields.has("Mobile") ? { mobile: r.mobile.trim() } : {}),
              ...(fields.has("Language") ? { language: r.language } : {}),
              ...(fields.has("Stage") ? { stage: r.stage } : {}),
              ...(fields.has("IC") ? { icId: r.icId ? Number(r.icId) : null } : {}),
            };
          }),
        });
        const errs = new Map(res.failed.map((f) => [f.row, f.error]));
        left.push(...sent.flatMap((r, i) => (errs.has(i + 1) ? [{ ...r, error: errs.get(i + 1) }] : [])));
        if (res.updated.length) {
          anyDone = true;
          toast({ title: `Updated ${res.updated.length} ${res.updated.length === 1 ? "person" : "people"}` });
        }
      }
      if (left.length) {
        setRows(left);
        toast({ title: `${left.length} row${left.length === 1 ? "" : "s"} could not be saved`, description: "See the reason on each row.", variant: "destructive" });
      } else {
        setRows([blank(d), blank(d), blank(d)]);
        setFileNote("");
        onOpenChange(false);
      }
    } catch (er) {
      // If adding worked but the update call failed, keep only the rows that still need saving.
      if (anyDone) setRows([...left, ...updateRows]);
      toast({ title: "Could not save", description: errMsg(er), variant: "destructive" });
    } finally {
      if (anyDone) refresh();
      setBusy(false);
    }
  };

  const submitLabel = [
    newRows.length ? `Add ${newRows.length} ${newRows.length === 1 ? "person" : "people"}` : "",
    updateRows.length ? `${newRows.length ? "update" : "Update"} ${updateRows.length}` : "",
  ].filter(Boolean).join(", ") || "Add people";

  return (
    <Dialog open={open} onOpenChange={(b) => !busy && onOpenChange(b)}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto border-2 border-foreground bg-background sm:max-w-6xl">
        <DialogHeader><DialogTitle className="font-display text-2xl">Add or update many people</DialogTitle></DialogHeader>

        <div className="rounded-xl border-2 border-foreground/40 p-3">
          <div className="mb-2 text-sm font-bold">Same for everyone new (not used for update rows)</div>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Field label="City"><CityInput value={d.city} onChange={(city) => setD({ ...d, city })} testId="input-bulk-default-city" /></Field>
            <Field label="Role">
              <select className={inputCls} value={d.role} onChange={(e) => setD({ ...d, role: e.target.value as Role })} data-testid="select-bulk-default-role">
                {ROLE_ORDER.map((r) => <option key={r} value={r}>{ROLE[r]}</option>)}
              </select>
            </Field>
            <Field label="Language">
              <select className={inputCls} value={d.language} onChange={(e) => setD({ ...d, language: e.target.value as Language })} data-testid="select-bulk-default-language">
                {Object.entries(LANG).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </Field>
            {d.role === "fo" && (
              <Field label="Stage">
                <select className={inputCls} value={d.stage} onChange={(e) => setD({ ...d, stage: e.target.value as Stage })} data-testid="select-bulk-default-stage">
                  <option value="ojt">OJT (new hire)</option><option value="production">Production (experienced, skips OJT)</option>
                </select>
              </Field>
            )}
          </div>
          <Btn variant="outline" className="mt-3" onClick={applyDefaultsToAll} testId="button-bulk-apply-all">Apply to all new rows below</Btn>
        </div>

        <div className="flex flex-wrap gap-2">
          <Btn variant="accent" onClick={() => fileRef.current?.click()} testId="button-bulk-upload-file"><FileSpreadsheet className="h-4 w-4" /> Upload CSV or Excel</Btn>
          <input ref={fileRef} type="file" accept=".csv,.xlsx,.xls,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="hidden" onChange={(e) => e.target.files?.[0] && importFile(e.target.files[0])} data-testid="input-bulk-file" />
          <Btn variant="outline" onClick={downloadPeopleTemplate} testId="button-bulk-template"><Download className="h-4 w-4" /> Download template</Btn>
          <Btn variant="outline" onClick={() => setShowPaste((s) => !s)} testId="button-bulk-toggle-paste"><ClipboardPaste className="h-4 w-4" /> Paste from a spreadsheet</Btn>
        </div>
        <p className="-mt-2 text-sm text-muted-foreground">
          File columns: <b>Name, Email, City, Mobile, IC</b>. IC can be the supervisor's or trainer's name or email. Language, Stage and Role columns are used too if present.
          Rows whose email is already on People can <b>update</b> that person instead (city, mobile, IC, stage, name, language); blank cells keep what's saved.
        </p>
        {fileNote && <p className="rounded-xl border-2 border-foreground/30 bg-card p-2 text-sm" data-testid="text-bulk-file-note">{fileNote}</p>}
        {showPaste && (
          <div className="space-y-2 rounded-xl border-2 border-dashed border-foreground/40 p-3">
            <p className="text-sm text-muted-foreground">
              One person per line, in this order: <b>Name, Email, City, Mobile</b>. Copy the columns straight from Excel or Google Sheets. If City is blank, the city above is used.
            </p>
            <textarea className={cn(inputCls, "min-h-32 font-mono text-sm")} value={paste} onChange={(e) => setPaste(e.target.value)} placeholder={"Ravi Kumar, ravi@example.com, Pune, 9876543210\nAsha Patel, asha@example.com, Surat"} data-testid="input-bulk-paste" />
            <Btn variant="accent" onClick={addPasted} testId="button-bulk-add-pasted">Add these rows</Btn>
          </div>
        )}

        {problems.size > 0 && (
          <div className="flex flex-wrap items-center gap-3 rounded-xl border-2 border-destructive bg-destructive/10 p-3" data-testid="text-bulk-problems">
            <AlertTriangle className="h-5 w-5 shrink-0 text-destructive" />
            <span className="flex-1 font-bold">{problems.size} of {filled.length} row{filled.length === 1 ? "" : "s"} need{problems.size === 1 ? "s" : ""} fixing. Fix them below or skip them.</span>
            {couldUpdate.length > 0 && (
              <Btn variant="accent" onClick={markAllUpdates} testId="button-bulk-update-all-existing"><Pencil className="h-4 w-4" /> Update {couldUpdate.length} existing</Btn>
            )}
            <Btn variant="outline" onClick={skipProblemRows} testId="button-bulk-skip-problems">Skip {problems.size} row{problems.size === 1 ? "" : "s"}</Btn>
          </div>
        )}
        {(updateRows.length > 0 || unchanged > 0) && (
          <p className="rounded-xl border-2 border-foreground/30 bg-card p-2 text-sm" data-testid="text-bulk-update-summary">
            {updateRows.length} {updateRows.length === 1 ? "person" : "people"} already on People will be updated.
            {unchanged > 0 && ` ${unchanged} update row${unchanged === 1 ? " has" : "s have"} nothing to change and will be left out.`}
            {" "}Moving to Production still needs all five OJT days approved and the final quiz passed.
          </p>
        )}

        <div className="space-y-2">
          <div className={cn("hidden gap-2 px-1 text-xs font-bold uppercase tracking-wide text-muted-foreground lg:grid", GRID)}>
            <span>Name</span><span>Email</span><span>City</span><span>Mobile</span><span>Role</span><span>Language</span><span>Stage</span><span>IC</span><span />
          </div>
          <div className={cn("space-y-2", rows.length > 12 && "max-h-[50dvh] overflow-y-auto pr-1")}>
            {rows.map((r, i) => {
              const problem = isEmpty(r) ? undefined : problems.get(r.key);
              const upd = isUpdate(r);
              const diff = changes.get(r.key);
              const canUpdate = !upd && !isEmpty(r) && !!personFor(r);
              return (
                <div key={r.key} className={cn("rounded-xl border-2 p-2 lg:p-1", problem ? "border-destructive" : upd ? "border-accent bg-accent/5" : "border-foreground/20 lg:border-0 lg:p-0")} data-testid={`row-bulk-${i}`}>
                  <div className={cn("grid grid-cols-2 gap-2", GRID)}>
                    <input className={cn(inputCls, cell, "col-span-2 lg:col-span-1")} placeholder="Full name" value={r.name} onChange={(e) => setRow(r.key, { name: e.target.value })} data-testid={`input-bulk-name-${i}`} />
                    <input type="email" className={cn(inputCls, cell, "col-span-2 lg:col-span-1")} disabled={upd} title={upd ? "This row updates the person with this email. Click Don't update to change the email." : undefined} placeholder="Email" value={r.email} onChange={(e) => setRow(r.key, { email: e.target.value })} data-testid={`input-bulk-email-${i}`} />
                    <CityInput className={cell} placeholder="City" value={r.city} onChange={(city) => setRow(r.key, { city })} testId={`input-bulk-city-${i}`} />
                    <input className={cn(inputCls, cell)} inputMode="tel" placeholder="Mobile" value={r.mobile} onChange={(e) => setRow(r.key, { mobile: e.target.value })} data-testid={`input-bulk-mobile-${i}`} />
                    <select className={cn(inputCls, cell)} value={r.role} disabled={upd} title={upd ? "Role can't be changed from a list. Change it on the person's row on People." : undefined} onChange={(e) => setRow(r.key, { role: e.target.value as Role })} aria-label="Role" data-testid={`select-bulk-role-${i}`}>
                      {ROLE_ORDER.map((x) => <option key={x} value={x}>{ROLE[x]}</option>)}
                    </select>
                    <select className={cn(inputCls, cell)} value={r.language} onChange={(e) => setRow(r.key, { language: e.target.value as Language })} aria-label="Language" data-testid={`select-bulk-language-${i}`}>
                      {Object.entries(LANG).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                    </select>
                    {r.role === "fo" ? (
                      <select className={cn(inputCls, cell)} value={r.stage} onChange={(e) => setRow(r.key, { stage: e.target.value as Stage })} aria-label="Stage" data-testid={`select-bulk-stage-${i}`}>
                        <option value="ojt">OJT</option><option value="production">Production</option>
                      </select>
                    ) : <span className="hidden lg:block" />}
                    {r.role === "fo" ? (
                      <select className={cn(inputCls, cell)} value={r.icId || (r.icText ? "__unmatched" : "")} onChange={(e) => setRow(r.key, { icId: e.target.value, icText: undefined })} aria-label="IC" data-testid={`select-bulk-ic-${i}`}>
                        {!r.icId && r.icText && <option value="__unmatched" disabled>{r.icText} (not found)</option>}
                        <option value="">No IC</option>
                        {ics.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
                      </select>
                    ) : <span className="hidden lg:block" />}
                    <button type="button" onClick={() => setRows((p) => (p.length > 1 ? p.filter((x) => x.key !== r.key) : [blank(d)]))} className="grid h-11 w-11 place-items-center justify-self-end rounded-xl text-destructive hover:bg-destructive/10" aria-label="Remove row" data-testid={`button-bulk-remove-${i}`}>
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                  {upd && diff && (
                    <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 px-1 text-sm" data-testid={`text-bulk-changes-${i}`}>
                      <span className="rounded-md bg-accent px-1.5 py-0.5 text-xs font-bold uppercase text-accent-foreground">Update</span>
                      {diff.length ? diff.map((c) => (
                        <span key={c.field}><b>{c.field}:</b> <span className="text-muted-foreground line-through">{c.from}</span> → <b>{c.to}</b></span>
                      )) : <span className="text-muted-foreground">No changes. This row will be left out.</span>}
                      <button type="button" className="ml-auto text-xs font-bold underline" onClick={() => setRows((p) => p.map((x) => (x.key === r.key ? { ...x, update: false, error: undefined } : x)))} data-testid={`button-bulk-undo-update-${i}`}>Don't update</button>
                    </div>
                  )}
                  {problem && (
                    <div className="mt-1 flex flex-wrap items-center gap-2 px-1 text-sm font-bold text-destructive" data-testid={`text-bulk-error-${i}`}>
                      <span>{problem}</span>
                      {canUpdate && (
                        <button type="button" className="inline-flex min-h-9 items-center gap-1 rounded-lg border-2 border-foreground px-2 text-foreground hover:bg-accent/20" onClick={() => markUpdate(new Set([r.key]))} data-testid={`button-bulk-update-row-${i}`}>
                          <Pencil className="h-3.5 w-3.5" /> Update this person
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          <Btn variant="outline" onClick={() => setRows((p) => [...p, blank(d)])} testId="button-bulk-add-row"><Plus className="h-4 w-4" /> Add row</Btn>
        </div>

        <Btn variant="accent" size="lg" className="w-full" onClick={submit} disabled={busy || (!newRows.length && !updateRows.length)} testId="button-bulk-submit">
          <Users className="h-5 w-5" /> {busy ? "Saving..." : submitLabel}
        </Btn>
      </DialogContent>
    </Dialog>
  );
}
