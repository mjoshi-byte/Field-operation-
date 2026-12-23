import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, Loader2, Mail } from "lucide-react";
import {
  deleteGoogleConnection, testGoogleConnection, useGetGoogleConnection, getGetGoogleConnectionQueryKey, type GoogleConnectionTest,
} from "@workspace/api-client-react";
import { Btn } from "@/components/bits";
import { useToast } from "@/hooks/use-toast";
import { errMsg, fmtDateTime } from "@/lib/fmt";
import { cn } from "@/lib/utils";

/** What came back from Google after "Connect Google account" (the server redirects to /staff?google=...). */
const RESULT: Record<string, { title: string; body: string; bad?: boolean }> = {
  connected: { title: "Google account connected", body: "Emails, Drive and the Sheet now use this account. If it couldn't open the company folder, a \"Rig Media - Instawork Learn\" folder with city folders and the reports Sheet was made in its Drive. Press Test to check." },
  cancelled: { title: "Not connected", body: "Google sign-in was cancelled.", bad: true },
  missing_permissions: { title: "Not connected", body: "Tick every permission on Google's screen (email, Drive and Sheets), then try again.", bad: true },
  no_refresh: { title: "Not connected", body: "Google didn't give lasting access. Try again.", bad: true },
  not_admin: { title: "Not connected", body: "Only the app owner can connect the Google account.", bad: true },
  no_keys: { title: "Not connected", body: "The app's Google keys are not set.", bad: true },
  workspace_blocked: { title: "Blocked by your Google admin", body: "Your company's Google Workspace admin must mark this app as Trusted (Admin console → Security → API controls), then connect again.", bad: true },
  failed: { title: "Not connected", body: "Google refused the connection. Try again; if it keeps failing, your Google admin may be blocking it.", bad: true },
};

/**
 * Admin card: the Google work account the app uses for Gmail, Drive and Sheets. **Why:** the Replit Google
 * connections stopped and would not reconnect (December 2026), so the app connects to Google itself.
 */
export function GoogleConnectionCard({ isAdmin }: { isAdmin: boolean }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const conn = useGetGoogleConnection({ query: { queryKey: getGetGoogleConnectionQueryKey() } });
  const [busy, setBusy] = useState<"test" | "off" | null>(null);
  const [test, setTest] = useState<GoogleConnectionTest | null>(null);

  useEffect(() => {
    const url = new URL(window.location.href);
    const r = url.searchParams.get("google");
    if (!r) return;
    const m = RESULT[r] ?? RESULT.failed;
    toast({ title: m.title, description: m.body, variant: m.bad ? "destructive" : undefined });
    url.searchParams.delete("google");
    window.history.replaceState(null, "", url);
  }, [toast]);

  const c = conn.data;
  if (!c) return null;
  const robot = !!c.robotEmail;
  const ok = robot || (c.connected && !c.lastError);
  const connectHref = `${import.meta.env.BASE_URL}api/auth/google/connect`;

  const runTest = async () => {
    setBusy("test");
    setTest(null);
    try {
      setTest(await testGoogleConnection());
      await qc.invalidateQueries({ queryKey: getGetGoogleConnectionQueryKey() });
    } catch (e) {
      toast({ title: "Test failed", description: errMsg(e), variant: "destructive" });
    } finally {
      setBusy(null);
    }
  };
  const disconnect = async () => {
    if (!window.confirm("Disconnect this Google account? Emails, Drive and the Sheet go back to the old connection.")) return;
    setBusy("off");
    try {
      await deleteGoogleConnection();
      setTest(null);
      await qc.invalidateQueries({ queryKey: getGetGoogleConnectionQueryKey() });
    } catch (e) {
      toast({ title: "Could not disconnect", description: errMsg(e), variant: "destructive" });
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className={cn("mb-5 rounded-xl border-2 p-4", ok ? "border-foreground/20 bg-card" : "border-destructive bg-destructive/5")} data-testid="card-google-connection">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          {ok ? <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-ok" /> : <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-destructive" />}
          <div className="min-w-0">
            <div className="font-bold">Google: Drive, Sheet and emails</div>
            {robot && (
              <div className="text-sm text-muted-foreground" data-testid="text-google-robot">
                Drive and Sheet use the robot account <b className="break-all text-foreground">{c.robotEmail}</b>.
              </div>
            )}
            <div className="text-sm text-muted-foreground" data-testid="text-google-status">
              {c.connected
                ? <>Connected: <b className="text-foreground">{c.email}</b>{c.connectedAt && <> · {fmtDateTime(c.connectedAt)}{c.connectedByName && ` by ${c.connectedByName}`}</>}</>
                : "Not connected. Emails, rig media Drive copies and the Sheet are off. Connect a Google account (a personal Gmail works)."}
            </div>
            {c.lastError && <div className="mt-1 text-sm font-bold text-destructive">{c.lastError}</div>}
          </div>
        </div>
        {isAdmin && (
          <div className="flex flex-wrap gap-2">
            {c.keysSet && (
              <a href={connectHref} className="inline-flex min-h-11 items-center gap-2 rounded-xl border-2 border-foreground bg-primary px-4 font-bold text-primary-foreground shadow-[3px_3px_0_hsl(var(--foreground))]" data-testid="button-google-connect">
                <Mail className="h-4 w-4" /> {c.connected ? "Connect again" : "Connect Google account"}
              </a>
            )}
            {(c.connected || robot) && <Btn variant="outline" onClick={runTest} disabled={!!busy} testId="button-google-test">{busy === "test" && <Loader2 className="h-4 w-4 animate-spin" />} Test</Btn>}
            {c.connected && <Btn variant="ghost" onClick={disconnect} disabled={!!busy} testId="button-google-disconnect">Disconnect</Btn>}
          </div>
        )}
      </div>
      {test && (
        <ul className="mt-3 space-y-1 border-t pt-3 text-sm" data-testid="list-google-test">
          {([["Email", test.gmail], ["Drive", test.drive], ["Sheet", test.sheets]] as const).map(([label, r]) => (
            <li key={label} className={r.ok ? "text-ok" : "text-destructive"}><b>{label}:</b> {r.ok ? "✓ " : "✗ "}{r.message}</li>
          ))}
        </ul>
      )}
    </section>
  );
}
