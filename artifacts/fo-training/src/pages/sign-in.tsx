import { useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { getGetMeQueryKey, type EmailLogin200 } from "@workspace/api-client-react";
import { motion } from "framer-motion";
import { useLocation } from "wouter";
import { LogIn, ShieldAlert } from "lucide-react";
import { FcGoogle } from "react-icons/fc";
import { useSession } from "@/lib/session";
import { Btn } from "@/components/bits";
import { cn } from "@/lib/utils";
import { LanguageSelect } from "@/components/language-select";
import { apiPost } from "@/components/passwords";
import { InstaworkLogo } from "@/components/instawork-logo";

function useNotice() {
  return useMemo(() => {
    const q = new URLSearchParams(window.location.search);
    const reason = q.get("signin");
    const email = q.get("email");
    if (reason === "not_invited")
      return { tone: "danger", title: "You're not on the list yet", body: `${email ?? "This email"} hasn't been added. Ask your admin to add you on the People page, then sign in again with the same email.` };
    if (reason === "no_email") return { tone: "danger", title: "We couldn't read your email", body: "Try again and choose an account that has an email address." };
    if (reason === "google_off") return { tone: "danger", title: "Google sign-in isn't set up yet", body: "Sign in with your email below." };
    if (reason === "failed") return { tone: "danger", title: "Sign-in didn't finish", body: "Please try again." };
    return null;
  }, []);
}

export default function SignIn({ destination }: { destination?: string }) {
  const { user } = useSession();
  const [, nav] = useLocation();
  const notice = useNotice();

  useEffect(() => {
    if (user && !destination) nav(user.role === "fo" ? "/fo" : "/staff");
  }, [user, nav, destination]);

  return (
    <div className="min-h-[100dvh] lg:grid lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
      <section className="relative flex min-h-[38dvh] flex-col justify-between overflow-hidden bg-primary px-6 pb-8 pt-10 text-primary-foreground lg:sticky lg:top-0 lg:h-[100dvh] lg:px-12 lg:pb-14 lg:pt-14">
        <div className="hazard absolute inset-x-0 top-0 h-3" />
        <FieldMap />
        <motion.div initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4 }} className="relative flex items-center gap-3">
          <div className="grid h-11 w-11 shrink-0 place-items-center rounded-xl border-2 border-accent bg-white"><InstaworkLogo className="h-7 w-8" /></div>
          <div className="font-mono text-xs font-bold uppercase tracking-[0.25em] text-accent">Instawork Learn</div>
        </motion.div>
        <motion.h1 initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5, delay: 0.1 }} className="relative mt-10 font-display text-5xl font-extrabold leading-[0.92] md:text-7xl">
          <span className="whitespace-nowrap">FO Training</span><br /><span className="text-accent">&amp; OJT</span>
        </motion.h1>
      </section>

      <section className="flex items-center px-4 py-10 md:px-10 lg:min-h-[100dvh]">
        <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.15 }} className="logcard relative mx-auto w-full max-w-md overflow-hidden p-6 pt-8 md:p-10 md:pt-12">
          <div className="hazard absolute inset-x-0 top-0 h-2" />
          <div className="flex items-center justify-between gap-3">
            <div className="font-mono text-xs font-bold uppercase tracking-[0.2em] text-muted-foreground">Sign in</div>
            <LanguageSelect />
          </div>
          <h2 className="mt-2 font-display text-3xl font-extrabold">Welcome back</h2>
          <p className="mt-2 text-muted-foreground">Sign in to continue.</p>

          {notice && (
            <div className={cn("mt-5 flex gap-3 rounded-xl border-2 p-4", notice.tone === "danger" ? "border-destructive bg-destructive/10" : "border-foreground bg-accent/30")} data-testid="text-signin-notice">
              <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0" />
              <div>
                <div className="font-bold">{notice.title}</div>
                <div className="text-sm">{notice.body}</div>
              </div>
            </div>
          )}

          <GoogleButton destination={destination} />
          <SignInForm />

          <div className="mt-6 border-t-2 border-foreground/15 pt-4 text-sm text-muted-foreground">
            Only people added by an admin can sign in. If you're new, ask your trainer or admin to add your email on the People page.
          </div>
        </motion.div>
      </section>
    </div>
  );
}

/** Shown only when the server has Google sign-in keys. Goes through Google, then back here. */
function GoogleButton({ destination }: { destination?: string }) {
  const [on, setOn] = useState(false);
  useEffect(() => {
    fetch(`${import.meta.env.BASE_URL}api/auth/options`, { credentials: "include" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { google?: boolean } | null) => setOn(!!d?.google))
      .catch(() => setOn(false));
  }, []);
  if (!on) return null;
  return (
    <div className="mt-6">
      <a href={`${import.meta.env.BASE_URL}api/auth/google${destination ? `?returnTo=${encodeURIComponent(destination)}` : ""}`} className="flex h-14 w-full items-center justify-center gap-3 rounded-xl border-2 border-foreground bg-card text-lg font-bold transition hover:bg-accent/30 focus:outline-none focus:ring-4 focus:ring-accent/50" data-testid="button-sign-in-google">
        <FcGoogle className="h-6 w-6" /> Continue with Google
      </a>
      <div className="mt-5 flex items-center gap-3 text-xs font-bold uppercase tracking-[0.2em] text-muted-foreground">
        <span className="h-0.5 flex-1 bg-foreground/15" /> or <span className="h-0.5 flex-1 bg-foreground/15" />
      </div>
    </div>
  );
}

const inputCls = "h-14 w-full rounded-xl border-2 border-foreground bg-card px-4 text-lg outline-none focus:ring-4 focus:ring-accent/50";
const labelCls = "block font-bold";

function SignInForm() {
  const qc = useQueryClient();
  const [email, setEmail] = useState("");
  const [code, setCode] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const signIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(""); setBusy(true);
    try {
      const result = await apiPost<EmailLogin200>("auth/email-login", { email, code: code ?? undefined });
      if (result.status === "code_sent") {
        setCode("");
      } else {
        await qc.invalidateQueries({ queryKey: getGetMeQueryKey() });
      }
    } catch (er) {
      setError((er as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={signIn} className="mt-6 space-y-3">
      <label className={labelCls} htmlFor="signin-email">Email</label>
      <input id="signin-email" type="email" autoComplete="username" inputMode="email" required readOnly={busy || code !== null} className={inputCls} value={email}
        onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" data-testid="input-signin-email" />
      {code !== null && <>
        <p role="status" className="text-sm">If your email is on the People list, check your inbox for an 8-digit code. It expires in 10 minutes. If it doesn’t arrive, try Google or ask your admin to check Gmail.</p>
        <label className={labelCls} htmlFor="signin-code">Sign-in code</label>
        <input id="signin-code" autoFocus inputMode="numeric" autoComplete="one-time-code" required
          className={inputCls} value={code} onChange={e => setCode(e.target.value.replace(/\D/g, "").slice(0, 8))} />
        <button type="button" className="text-sm font-bold underline" disabled={busy}
          onClick={() => { setCode(null); setError(""); }}>Change email or request another code</button>
      </>}
      <Btn type="submit" variant="accent" size="lg" className="w-full" disabled={busy || !email.trim() || (code !== null && code.length !== 8)} testId="button-sign-in">
        <LogIn className="h-5 w-5" /> {code === null ? (busy ? "Sending..." : "Send sign-in code") : (busy ? "Signing in..." : "Sign in")}
      </Btn>
      {error && <p className="rounded-xl border-2 border-destructive bg-destructive/10 p-3 text-sm font-bold" role="alert" data-testid="text-signin-error">{error}</p>}
    </form>
  );
}

/** Decorative contour lines and a dashed route — a field map, drawn in the panel background. */
function FieldMap() {
  const rings = Array.from({ length: 9 }, (_, i) => {
    const r = 40 + i * 34;
    const pts = Array.from({ length: 49 }, (_, k) => {
      const a = (k / 48) * Math.PI * 2;
      const wob = 1 + 0.09 * Math.sin(a * 3 + i * 0.7) + 0.05 * Math.cos(a * 5 - i);
      return `${(330 + Math.cos(a) * r * 1.25 * wob).toFixed(1)},${(250 + Math.sin(a) * r * wob).toFixed(1)}`;
    });
    return `M${pts.join(" L")}Z`;
  });
  return (
    <svg aria-hidden viewBox="0 0 600 700" preserveAspectRatio="xMidYMid slice" className="pointer-events-none absolute inset-0 h-full w-full">
      <g fill="none" stroke="currentColor" strokeWidth="1.2" className="opacity-[0.12]">
        {rings.map((d, i) => <path key={i} d={d} />)}
      </g>
      <motion.path
        d="M40 640 C 140 560, 120 470, 230 430 S 380 380, 400 300 S 470 170, 560 120"
        fill="none" stroke="hsl(var(--accent))" strokeWidth="3" strokeDasharray="2 12" strokeLinecap="round" className="opacity-70"
        initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 1.6, ease: "easeInOut", delay: 0.3 }}
      />
      {[[230, 430], [400, 300], [560, 120]].map(([x, y], i) => (
        <motion.g key={i} initial={{ opacity: 0, scale: 0.5 }} animate={{ opacity: 1, scale: 1 }} transition={{ delay: 0.6 + i * 0.4 }} style={{ transformOrigin: `${x}px ${y}px` }}>
          <circle cx={x} cy={y} r="11" fill="hsl(var(--primary))" stroke="hsl(var(--accent))" strokeWidth="3" />
          <circle cx={x} cy={y} r="3.5" fill="hsl(var(--accent))" />
        </motion.g>
      ))}
    </svg>
  );
}
