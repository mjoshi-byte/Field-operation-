import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { getGetMeQueryKey } from "@workspace/api-client-react";
import { Check, Copy, Eye, EyeOff, KeyRound, LogOut } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { useSession } from "@/lib/session";
import { cn } from "@/lib/utils";
import { Btn, inputCls } from "@/components/bits";

const BASE = import.meta.env.BASE_URL;

/** POST to the API outside the generated client (sign-in endpoints). Throws the server's message. */
export async function apiPost<T = Record<string, unknown>>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`${BASE}api/${path}`, { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? "Something went wrong. Please try again.");
  return data as T;
}

/** A password box with a show/hide button. */
export function PasswordInput({ value, onChange, id, autoComplete, testId, className, placeholder }: {
  value: string; onChange: (v: string) => void; id?: string; autoComplete: string; testId?: string; className?: string; placeholder?: string;
}) {
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <input
        id={id} type={show ? "text" : "password"} autoComplete={autoComplete} value={value} placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)} className={cn(className ?? inputCls, "pr-14")} data-testid={testId}
      />
      <button type="button" onClick={() => setShow((s) => !s)} aria-label={show ? "Hide password" : "Show password"}
        className="absolute right-1.5 top-1/2 grid h-11 w-11 -translate-y-1/2 place-items-center rounded-lg hover:bg-foreground/5" data-testid={testId ? `${testId}-toggle` : undefined}>
        {show ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}
      </button>
    </div>
  );
}

/** "Email the password to them" tick box used when adding people or resetting a password. */
export function EmailPasswordToggle({ checked, onChange, testId, label = "Email the password to them" }: { checked: boolean; onChange: (b: boolean) => void; testId?: string; label?: string }) {
  return (
    <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border-2 border-foreground/30 px-3 py-2">
      <input type="checkbox" className="h-5 w-5 accent-[hsl(var(--primary))]" checked={checked} onChange={(e) => onChange(e.target.checked)} data-testid={testId} />
      <span className="font-bold">{label}</span>
    </label>
  );
}

function CopyBtn({ text, label = "Copy", testId }: { text: string; label?: string; testId?: string }) {
  const [done, setDone] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setDone(true);
      setTimeout(() => setDone(false), 1500);
    } catch { /* clipboard blocked; the text is still on screen to copy by hand */ }
  };
  return (
    <Btn variant="outline" onClick={copy} testId={testId} className="shrink-0">
      {done ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />} {done ? "Copied" : label}
    </Btn>
  );
}

/** What to tell the admin about the password email after adding or resetting. */
export function emailNote(asked: boolean, emailed?: boolean, err?: string | null) {
  if (!asked) return undefined;
  return emailed ? "The password was also emailed to them." : err ?? "The email could not be sent. Share the password with them another way.";
}

export type TempPw = { name: string; email?: string | null; password: string };

/** Shows temporary passwords once, after adding people or resetting a password. */
export function TempPasswordDialog({ people, note, onClose }: { people: TempPw[]; note?: string; onClose: () => void }) {
  const many = people.length > 1;
  const all = people.map((p) => `${p.name}\t${p.email ?? ""}\t${p.password}`).join("\n");
  return (
    <Dialog open={people.length > 0} onOpenChange={(b) => !b && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto border-2 border-foreground bg-background sm:max-w-xl">
        <DialogHeader><DialogTitle className="font-display text-2xl">{many ? "Temporary passwords" : `Password for ${people[0]?.name ?? ""}`}</DialogTitle></DialogHeader>
        <div className="rounded-xl border-2 border-foreground bg-accent/30 p-3 text-sm font-bold" data-testid="text-temp-password-warning">
          Shown only once. Copy {many ? "them" : "it"} now and share with {many ? "each person" : "them"}. They will choose their own password when they first sign in.
        </div>
        {note && <p className="text-sm" data-testid="text-temp-password-note">{note}</p>}
        <div className={cn("space-y-2", many && "max-h-[50dvh] overflow-y-auto pr-1")}>
          {people.map((p, i) => (
            <div key={i} className="flex items-center gap-3 rounded-xl border-2 border-foreground/30 p-3" data-testid={`row-temp-password-${i}`}>
              <div className="min-w-0 flex-1">
                <div className="truncate font-bold">{p.name}</div>
                {p.email && <div className="truncate text-sm text-muted-foreground">{p.email}</div>}
                <div className="notranslate mt-1 font-mono text-xl font-bold tracking-wide" translate="no" data-testid={`text-temp-password-${i}`}>{p.password}</div>
              </div>
              <CopyBtn text={p.password} testId={`button-copy-password-${i}`} />
            </div>
          ))}
        </div>
        <div className="flex flex-wrap gap-2">
          {many && <CopyBtn text={all} label="Copy all" testId="button-copy-all-passwords" />}
          <Btn variant="accent" className="flex-1" onClick={onClose} testId="button-close-temp-passwords">Done</Btn>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** Choose a new password. `forced` = on a temporary password, so the current one isn't asked for. */
function ChangePasswordForm({ forced, onDone }: { forced: boolean; onDone: () => void }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    if (next.length < 8) return setError("Use at least 8 characters.");
    if (next !== again) return setError("The two new passwords don't match.");
    setBusy(true);
    try {
      await apiPost("auth/change-password", { currentPassword: forced ? undefined : current, newPassword: next });
      await qc.invalidateQueries({ queryKey: getGetMeQueryKey() });
      toast({ title: "Password saved", description: "Use it next time you sign in." });
      onDone();
    } catch (er) {
      setError((er as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      {!forced && (
        <div>
          <label className="mb-1.5 block text-sm font-bold uppercase tracking-wide" htmlFor="pw-current">Current password</label>
          <PasswordInput id="pw-current" autoComplete="current-password" value={current} onChange={setCurrent} testId="input-current-password" />
        </div>
      )}
      <div>
        <label className="mb-1.5 block text-sm font-bold uppercase tracking-wide" htmlFor="pw-new">New password</label>
        <PasswordInput id="pw-new" autoComplete="new-password" value={next} onChange={setNext} testId="input-new-password" />
        <span className="mt-1 block text-sm text-muted-foreground">At least 8 characters.</span>
      </div>
      <div>
        <label className="mb-1.5 block text-sm font-bold uppercase tracking-wide" htmlFor="pw-again">New password again</label>
        <PasswordInput id="pw-again" autoComplete="new-password" value={again} onChange={setAgain} testId="input-new-password-again" />
      </div>
      {error && <p className="rounded-xl border-2 border-destructive bg-destructive/10 p-3 text-sm font-bold" role="alert" data-testid="text-change-password-error">{error}</p>}
      <Btn type="submit" variant="accent" size="lg" className="w-full" disabled={busy || !next || !again || (!forced && !current)} testId="button-save-password">
        <KeyRound className="h-5 w-5" /> {busy ? "Saving..." : "Save password"}
      </Btn>
    </form>
  );
}

/** Full-screen step shown before anything else when the person is on a temporary password. */
export function ChangePasswordScreen() {
  const { user, signOut } = useSession();
  return (
    <div className="grid min-h-[100dvh] place-items-center bg-primary/10 px-4 py-10">
      <div className="logcard relative w-full max-w-md overflow-hidden p-6 pt-8 md:p-10 md:pt-12">
        <div className="hazard absolute inset-x-0 top-0 h-2" />
        <div className="font-mono text-xs font-bold uppercase tracking-[0.2em] text-muted-foreground">One more step</div>
        <h1 className="mt-2 font-display text-3xl font-extrabold">Choose your password</h1>
        <p className="mt-2 text-muted-foreground">Hi {user?.name}. Pick a password only you know. You'll use it with <b>{user?.email}</b> to sign in.</p>
        <div className="mt-6"><ChangePasswordForm forced onDone={() => {}} /></div>
        <button onClick={signOut} className="mt-5 inline-flex min-h-11 items-center gap-1.5 text-sm font-bold underline-offset-4 hover:underline" data-testid="button-change-password-sign-out">
          <LogOut className="h-4 w-4" /> Sign out
        </button>
      </div>
    </div>
  );
}

/** "Change password" from the menu, for someone already using their own password. */
export function ChangePasswordDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (b: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="border-2 border-foreground bg-background sm:max-w-md">
        <DialogHeader><DialogTitle className="font-display text-2xl">Change password</DialogTitle></DialogHeader>
        {open && <ChangePasswordForm forced={false} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}
