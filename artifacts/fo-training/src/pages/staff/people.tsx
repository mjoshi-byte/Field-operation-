import { filterPeople } from "@/lib/people-filter";
import { TrainerSelect, trainerLabel } from "@/components/ojt-trainer";
import { useMemo, useState } from "react";
import { Link } from "wouter";
import { Download, Mail, Pencil, Search, Trash2, UserCog, UserPlus, Users } from "lucide-react";
import {
  useListUsers, useCreateUser, useUpdateUser, useDeleteUser,
  type User, type Language, type Role, type Stage,
} from "@workspace/api-client-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useToast } from "@/hooks/use-toast";
import { useSession, useRefreshAll } from "@/lib/session";
import { LANG, ROLE, ago, errMsg, fmtDateTime } from "@/lib/fmt";
import { BulkPeopleDialog } from "@/components/bulk-people";
import { CityInput } from "@/components/city-input";
import { downloadCsv } from "@/lib/sheet-file";
import { PEOPLE_HEADER, peopleExportRow } from "@/lib/people-sheet";
import { Avatar, Btn, EmptyState, ErrorState, Field, LoadingList, PageTitle, Pill, Stagger, StaggerItem, inputCls } from "@/components/bits";

type Form = { name: string; email: string; mobile: string; city: string; language: Language; role: Role; stage: Stage; shadowingFoName: string; icId: string; trainerId: string };
const EMPTY: Form = { name: "", email: "", mobile: "", city: "", language: "hi", role: "fo", stage: "ojt", shadowingFoName: "", icId: "", trainerId: "" };
const ROLE_ORDER: Role[] = ["admin", "supervisor", "trainer", "qa", "viewer", "fo"];


const STALE_MS = 7 * 24 * 60 * 60 * 1000;
/** Last time they used the app; older rows only have their last password/Google sign-in. */
export const lastLogin = (u: Pick<User, "lastActiveAt" | "lastSignInAt">) => u.lastActiveAt ?? u.lastSignInAt ?? null;
const loginTime = (u: User) => { const l = lastLogin(u); return l ? new Date(l).getTime() : 0; };

function PersonDialog({ person, open, onOpenChange }: { person?: User; open: boolean; onOpenChange: (b: boolean) => void }) {
  const { userId } = useSession();
  const create = useCreateUser();
  const update = useUpdateUser();
  const refresh = useRefreshAll();
  const { toast } = useToast();
  const [f, setF] = useState<Form>(() =>
    person
      ? { name: person.name, email: person.email ?? "", mobile: person.mobile ?? "", city: person.city, language: person.language, role: person.role, stage: person.stage ?? "ojt", shadowingFoName: person.shadowingFoName ?? "", icId: person.icId ? String(person.icId) : "", trainerId: String(person.trainerId ?? "") }
      : EMPTY,
  );
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((p) => ({ ...p, [k]: v }));
  const busy = create.isPending || update.isPending;
  const users = useListUsers();
  const ics = (users.data ?? []).filter((u) => u.role === "supervisor" || u.role === "trainer").sort((a, b) => a.name.localeCompare(b.name));
  const ojt = f.role === "fo" && f.stage === "ojt";
  const production = f.role === "fo" && f.stage === "production";
  const trainerId = f.trainerId ? Number(f.trainerId) : null;
  const icId = f.icId ? Number(f.icId) : null;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!f.name.trim() || !f.email.trim() || !f.city.trim()) {
      toast({ title: "Name, email and city are required", variant: "destructive" });
      return;
    }
    const done = (u: User) => {
      refresh();
      toast({ title: person ? `${u.name} updated` : `${u.name} added` });
      onOpenChange(false);
    };
    const fail = (er: unknown) => toast({ title: person ? "Could not save" : "Could not add", description: errMsg(er), variant: "destructive" });
    if (person) {
      update.mutate(
        { userId: person.id, data: { name: f.name.trim(), email: f.email.trim(), mobile: f.mobile.trim(), city: f.city.trim(), language: f.language, role: f.role, shadowingFoName: f.shadowingFoName.trim(),
          ...(production && icId !== (person.icId ?? null) ? { icId } : {}),
          ...(ojt && trainerId !== (person.trainerId ?? null) ? { trainerId } : {}), } },
        { onSuccess: done, onError: fail },
      );
    } else {
      create.mutate(
        {
          data: {
            name: f.name.trim(), email: f.email.trim(), city: f.city.trim(), language: f.language, role: f.role,
            trainerId: ojt ? trainerId : undefined, stage: f.role === "fo" ? f.stage : undefined, mobile: f.mobile.trim() || undefined,
            shadowingFoName: f.role === "fo" ? f.shadowingFoName.trim() || undefined : undefined, icId: production ? icId : undefined, actorId: userId, sendPasswordEmail: false,
          },
        },
        { onSuccess: done, onError: fail },
      );
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto border-2 border-foreground bg-background sm:max-w-lg">
        <DialogHeader><DialogTitle className="font-display text-2xl">{person ? `Edit ${person.name}` : "Add a person"}</DialogTitle></DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          <Field label="Full name"><input className={inputCls} value={f.name} onChange={(e) => set("name", e.target.value)} data-testid="input-person-name" /></Field>
          <Field label="Email" hint="They sign in with an email code or Google">
            <input type="email" className={inputCls} value={f.email} onChange={(e) => set("email", e.target.value)} data-testid="input-person-email" />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Role">
              <select className={inputCls} value={f.role} onChange={(e) => set("role", e.target.value as Role)} data-testid="select-person-role">
                {ROLE_ORDER.map((r) => <option key={r} value={r}>{ROLE[r]}</option>)}
              </select>
            </Field>
            <Field label="City"><CityInput value={f.city} onChange={(v) => set("city", v)} testId="input-person-city" /></Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Mobile"><input className={inputCls} inputMode="tel" value={f.mobile} onChange={(e) => set("mobile", e.target.value)} data-testid="input-person-mobile" /></Field>
            <Field label="Language">
              <select className={inputCls} value={f.language} onChange={(e) => set("language", e.target.value as Language)} data-testid="select-person-language">
                {Object.entries(LANG).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </Field>
          </div>
          {f.role === "fo" && (
            <div className="grid grid-cols-2 gap-3">
              {!person && (
                <Field label="Stage">
                  <select className={inputCls} value={f.stage} onChange={(e) => set("stage", e.target.value as Stage)} data-testid="select-person-stage">
                    <option value="ojt">OJT (new hire)</option><option value="production">Production (experienced, skips OJT)</option>
                  </select>
                </Field>
              )}
              <Field label="Shadowing FO"><input className={inputCls} value={f.shadowingFoName} onChange={(e) => set("shadowingFoName", e.target.value)} data-testid="input-person-shadowing" /></Field>
              {ojt ? (
                <div className="col-span-2"><TrainerSelect label="Trainer" value={f.trainerId} exclude={person?.id} onChange={v => set("trainerId", v)} testId="select-person-trainer" /></div>
              ) : (
                <Field label="IC (in-charge)" hint="Used to send updates and quizzes to an IC's FOs">
                  <select className={inputCls} value={f.icId} onChange={(e) => set("icId", e.target.value)} data-testid="select-person-ic">
                    <option value="">No IC</option>
                    {ics.map((u) => <option key={u.id} value={u.id}>{u.name} ({ROLE[u.role]})</option>)}
                  </select>
                </Field>
              )}
            </div>
          )}
          <Btn type="submit" variant="accent" size="lg" className="w-full" disabled={busy} testId="button-save-person">
            {person ? <Pencil className="h-5 w-5" /> : <UserPlus className="h-5 w-5" />}
            {busy ? "Saving..." : person ? "Save changes" : "Add person"}
          </Btn>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function StaffPeople() {
  const { user: me } = useSession();
  const users = useListUsers();
  const del = useDeleteUser();
  const refresh = useRefreshAll();
  const { toast } = useToast();
  const [q, setQ] = useState("");
  const [role, setRole] = useState<"all" | Role>("all");
  const [stage, setStage] = useState<"all" | Stage>("all");
  const [adding, setAdding] = useState(false);
  const [bulk, setBulk] = useState(false);
  const [city, setCity] = useState("all");
  const [sort, setSort] = useState<"role" | "login" | "oldest">("role");
  const [stale, setStale] = useState(false);
  const [editing, setEditing] = useState<User | null>(null);
  const [removing, setRemoving] = useState<User | null>(null);

  const now = Date.now();
  const isStale = (u: User) => now - loginTime(u) > STALE_MS;
  const base = useMemo(() => filterPeople(users.data ?? [], q, role, stage, city), [users.data, q, role, stage, city]);
  const staleCount = base.filter(isStale).length;
  const list = useMemo(
    () =>
      base
        .filter((u) => !stale || isStale(u))
        .sort((a, b) =>
          sort === "login" ? loginTime(b) - loginTime(a) || a.name.localeCompare(b.name)
          : sort === "oldest" ? loginTime(a) - loginTime(b) || a.name.localeCompare(b.name)
          : ROLE_ORDER.indexOf(a.role) - ROLE_ORDER.indexOf(b.role) || a.name.localeCompare(b.name),
        ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [base, sort, stale],
  );
  const byId = useMemo(() => new Map((users.data ?? []).map((u) => [u.id, u])), [users.data]);
  const cities = useMemo(() => [...new Set((users.data ?? []).map((u) => u.city.trim()))].sort((a, b) => a.localeCompare(b)), [users.data]);

  /** Same columns as the import template, so the file can be edited and brought back in. */
  const downloadList = () => {
    const rows = list.map((u) => peopleExportRow(u, byId));
    const date = new Date().toISOString().slice(0, 10);
    downloadCsv(`people-${date}.csv`, [PEOPLE_HEADER, ...rows]);
    toast({ title: `Downloaded ${rows.length} ${rows.length === 1 ? "person" : "people"}`, description: "Opens in Excel. Edit and use Add many to bring new people back in." });
  };

  if (me && me.role !== "admin") {
    return <EmptyState icon={UserCog} title="Admins only" body="Ask an admin to add or change people." />;
  }

  const confirmRemove = () => {
    if (!removing) return;
    const p = removing;
    del.mutate(
      { userId: p.id },
      {
        onSuccess: () => { refresh(); toast({ title: `${p.name} removed`, description: "They can no longer sign in." }); setRemoving(null); },
        onError: (er) => { toast({ title: "Could not remove", description: errMsg(er), variant: "destructive" }); setRemoving(null); },
      },
    );
  };

  return (
    <div>
      <PageTitle
        kicker="Access"
        title="People"
        sub="Everyone who can sign in. They sign in with an email code or Google; remove them to take access away."
        action={
          <div className="flex flex-wrap gap-2">
            <Btn variant="outline" onClick={downloadList} disabled={!users.data || list.length === 0} testId="button-download-people"><Download className="h-5 w-5" /> Download list</Btn>
            <Btn variant="outline" onClick={() => setBulk(true)} testId="button-add-many"><Users className="h-5 w-5" /> Add many</Btn>
            <Btn variant="accent" onClick={() => setAdding(true)} testId="button-add-person"><UserPlus className="h-5 w-5" /> Add person</Btn>
          </div>
        }
      />
      <div className={`mb-5 grid grid-cols-1 gap-3 ${role === "fo" ? "sm:grid-cols-3 lg:grid-cols-[minmax(0,1fr)_10rem_10rem_10rem]" : "sm:grid-cols-[1fr_200px_200px]"}`}>
        <div className={role === "fo" ? "relative sm:col-span-3 lg:col-span-1" : "relative"}>
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-5 w-5 -translate-y-1/2 text-muted-foreground" />
          <input className={`${inputCls} pl-11`} placeholder="Search name, FO ID, email or city" value={q} onChange={(e) => setQ(e.target.value)} data-testid="input-search-people" />
        </div>
        <select className={inputCls} value={role} onChange={(e) => { setRole(e.target.value as "all" | Role); setStage("all"); }} data-testid="filter-people-role">
          <option value="all">All roles</option>
          {ROLE_ORDER.map((r) => <option key={r} value={r}>{ROLE[r]}</option>)}
        </select>
        {role === "fo" && (
          <select aria-label="Field Officer stage" className={inputCls} value={stage} onChange={(e) => setStage(e.target.value as "all" | Stage)} data-testid="filter-people-stage">
            <option value="all">All stages</option>
            <option value="ojt">OJT</option>
            <option value="production">Production</option>
          </select>
        )}
        <select className={inputCls} value={city} onChange={(e) => setCity(e.target.value)} data-testid="filter-people-city">
          <option value="all">All cities</option>
          {cities.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
      </div>

      <div className="mb-5 flex flex-wrap items-center gap-2">
        <select className={`${inputCls} w-auto min-h-10 rounded-full py-1 text-sm font-bold`} value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} data-testid="sort-people">
          <option value="role">Sort: Role, then name</option>
          <option value="login">Sort: Last login, newest first</option>
          <option value="oldest">Sort: Last login, oldest first</option>
        </select>
        <button onClick={() => setStale(!stale)} className={`min-h-10 rounded-full border-2 border-foreground px-4 text-sm font-bold ${stale ? "bg-foreground text-background" : "bg-card"}`} data-testid="button-filter-stale">
          Not logged in 7+ days · {staleCount}
        </button>
      </div>

      {users.isLoading && <LoadingList />}
      {users.isError && <ErrorState error={users.error} onRetry={() => users.refetch()} />}
      {users.data && list.length === 0 && <EmptyState icon={UserCog} title="No one matches" body="Try a different search, role or city." />}

      <Stagger className="grid gap-3">
        {list.map((u) => (
          <StaggerItem key={u.id}>
            <div className="logcard flex flex-col gap-3 p-4 sm:flex-row sm:items-center" data-testid={`row-person-${u.id}`}>
              <div className="flex min-w-0 flex-1 items-center gap-3">
                <Avatar name={u.name} className="h-12 w-12" />
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    {u.role === "fo" ? (
                      <Link href={`/staff/fos/${u.id}`} className="truncate text-lg font-bold underline-offset-4 hover:underline">{u.name}</Link>
                    ) : (
                      <span className="truncate text-lg font-bold">{u.name}</span>
                    )}
                    {u.foCode && <Pill className="border-foreground/40 bg-card font-mono" testId={`text-fo-code-${u.id}`}>{u.foCode}</Pill>}
                    <Pill className={u.role === "admin" ? "border-foreground bg-accent text-accent-foreground" : "border-foreground/40 bg-card"}>{ROLE[u.role]}</Pill>
                    {u.id === me?.id && <Pill className="border-foreground/40 bg-card">You</Pill>}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 text-sm text-muted-foreground">
                    <span className="inline-flex items-center gap-1 break-all"><Mail className="h-3.5 w-3.5 shrink-0" />{u.email ?? "No email yet"}</span>
                    <span>{u.city}</span>
                    {u.stage === "ojt" && <span data-testid={`text-trainer-${u.id}`}>OJT trainer: {trainerLabel(u.trainerId, byId.get(u.trainerId ?? 0))}</span>}
                    {u.icId && <span data-testid={`text-ic-${u.id}`}>IC: {byId.get(u.icId)?.name ?? "—"}</span>}
                  </div>
                </div>
              </div>
              <div className="shrink-0 sm:text-right" data-testid={`text-last-signin-${u.id}`}>
                <div className="font-mono text-[10px] font-bold uppercase tracking-widest text-muted-foreground">Last login</div>
                {lastLogin(u) ? (
                  <div className={`text-sm font-bold ${isStale(u) ? "text-destructive" : ""}`}>{fmtDateTime(lastLogin(u))} · {ago(lastLogin(u))}</div>
                ) : (
                  <div className="text-sm font-bold text-destructive">Never logged in</div>
                )}
              </div>
              <div className="flex shrink-0 flex-wrap gap-2">
                <Btn variant="outline" onClick={() => setEditing(u)} testId={`button-edit-person-${u.id}`}><Pencil className="h-4 w-4" /> Edit</Btn>
                <Btn variant="outline" onClick={() => setRemoving(u)} disabled={u.id === me?.id} testId={`button-remove-person-${u.id}`} className="text-destructive"><Trash2 className="h-4 w-4" /> Remove</Btn>
              </div>
            </div>
          </StaggerItem>
        ))}
      </Stagger>

      {adding && <PersonDialog open onOpenChange={setAdding} />}
      <BulkPeopleDialog open={bulk} onOpenChange={setBulk} />

      {editing && <PersonDialog key={editing.id} person={editing} open onOpenChange={(b) => !b && setEditing(null)} />}

      <AlertDialog open={!!removing} onOpenChange={(b) => !b && setRemoving(null)}>
        <AlertDialogContent className="border-2 border-foreground">
          <AlertDialogHeader>
            <AlertDialogTitle>Remove {removing?.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              They won't be able to sign in any more. Their OJT progress, quiz results and certificate will also be deleted. This can't be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel data-testid="button-cancel-remove">Keep</AlertDialogCancel>
            <AlertDialogAction onClick={confirmRemove} className="bg-destructive text-destructive-foreground" data-testid="button-confirm-remove">Remove</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
