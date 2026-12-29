import { useEffect, useState, type ReactNode } from "react";
import { Link, useLocation } from "wouter";
import {
  Award, BookOpen, Camera, ClipboardCheck, FileQuestion, GraduationCap, History, Home, Inbox, LayoutDashboard, Library, ListChecks, LogOut, Megaphone, Route, ShieldCheck, UserCog, Users,
  IndianRupee, FileDown, CalendarCheck,
} from "lucide-react";
import { getHealthCheckQueryKey, useHealthCheck } from "@workspace/api-client-react";
import { useSession } from "@/lib/session";
import { ROLE } from "@/lib/fmt";
import { cn } from "@/lib/utils";
import { Avatar, SkeletonBlock } from "./bits";
import { LanguageSelect } from "./language-select";
import { InstaworkLogo } from "./instawork-logo";

function Mark({ light, compact }: { light?: boolean; compact?: boolean }) {
  return (
    <div className="flex items-center gap-2.5">
      <div className="grid h-10 w-10 shrink-0 place-items-center rounded-lg border-2 border-foreground bg-white">
        <InstaworkLogo className="h-6 w-7" />
      </div>
      <div className={cn("notranslate leading-none", compact && "max-[400px]:hidden")} translate="no">
        <div className={cn("font-display text-lg font-extrabold", light && "text-sidebar-foreground")}>Instawork Learn</div>
        <div className={cn("font-mono text-[10px] font-bold uppercase tracking-[0.2em]", light ? "text-sidebar-foreground/60" : "text-muted-foreground")}>Training & OJT</div>
      </div>
    </div>
  );
}

function useGuard(kind: "fo" | "staff") {
  const { user, isLoading } = useSession();
  const [, nav] = useLocation();
  useEffect(() => {
    if (!isLoading && !user) nav("/");
    else if (user && kind === "fo" && user.role !== "fo") nav("/staff");
    else if (user && kind === "staff" && user.role === "fo") nav("/fo");
  }, [isLoading, user, kind, nav]);
  return { user, isLoading };
}


export function SwitchBtn({ light }: { light?: boolean }) {
  const { signOut } = useSession();
  return (
    <button
      onClick={signOut}
      data-testid="button-switch-person"
      aria-label="Sign out"
      className={cn("inline-flex min-h-11 items-center gap-1.5 rounded-xl border-2 px-3 text-sm font-bold", light ? "border-sidebar-foreground/40 text-sidebar-foreground hover:bg-sidebar-accent" : "border-foreground bg-card hover:bg-accent")}
    >
      <LogOut className="h-4 w-4" /> <span className={light ? "" : "hidden sm:inline"}>Sign out</span>
    </button>
  );
}

const FO_NAV = [
  { href: "/fo", label: "Home", icon: Home },
  { href: "/fo/ojt", label: "OJT", icon: Route },
  { href: "/fo/updates", label: "Updates", icon: Inbox },
  { href: "/fo/quizzes", label: "Quizzes", icon: FileQuestion },
  { href: "/fo/rig-media", label: "Rig media", icon: Camera },
  { href: "/fo/library", label: "Library", icon: BookOpen },
];

function active(loc: string, href: string, root: string) {
  return href === root ? loc === root : loc === href || loc.startsWith(href + "/");
}

export function FoShell({ children }: { children: ReactNode }) {
  const { user, isLoading } = useGuard("fo");
  const [loc] = useLocation();
  return (
    <div className="min-h-[100dvh] pb-28">
      <header className="sticky top-0 z-30 border-b-2 border-foreground bg-background/95 backdrop-blur">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-3 px-4 py-3">
          <Link href="/fo" data-testid="link-home"><Mark compact /></Link>
          {/* Small phones: the brand text hides so the header never overflows (overflow made phones zoom out). */}
          <div className="flex items-center gap-1.5">
            <Link href="/fo/history" className="grid h-11 w-11 place-items-center rounded-xl border-2 border-foreground bg-card" data-testid="link-history" aria-label="History">
              <History className="h-5 w-5" />
            </Link>
            <LanguageSelect />
            <SwitchBtn />
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-3xl px-4 pt-6">
        {isLoading || !user ? <SkeletonBlock className="h-40" /> : children}
      </main>
      <nav className="fixed inset-x-0 bottom-0 z-30 border-t-2 border-foreground bg-primary pb-[env(safe-area-inset-bottom)]">
        {/* Always 5 tabs (OJT FOs: OJT; Production FOs: Rig media), so one row. **Why:** the user asked for the bottom bar in one line. */}
        <div className="mx-auto grid max-w-3xl grid-cols-5">
          {FO_NAV.filter((n) => !(user?.stage === "production" && n.href === "/fo/ojt") && !(user?.stage !== "production" && n.href === "/fo/rig-media")).map((n) => {
            const on = active(loc, n.href, "/fo");
            return (
              <Link key={n.href} href={n.href} data-testid={`nav-${n.label.toLowerCase()}`} className="flex min-h-[68px] min-w-0 flex-col items-center justify-center gap-1 text-primary-foreground">
                <span className={cn("grid h-9 w-12 place-items-center rounded-full transition-colors", on ? "bg-accent text-accent-foreground" : "")}>
                  <n.icon className="h-6 w-6" />
                </span>
                <span className={cn("whitespace-nowrap text-[12px]", on ? "font-bold" : "opacity-80")}>{n.label}</span>
              </Link>
            );
          })}
        </div>
      </nav>
    </div>
  );
}

const STAFF_NAV = [
  { href: "/staff", label: "Overview", icon: LayoutDashboard },
  { href: "/staff/reviews", label: "Reviews", icon: ClipboardCheck },
  { href: "/staff/fos", label: "Field Officers", icon: Users },
  { href: "/staff/attendance", label: "Attendance", icon: CalendarCheck },
  { href: "/staff/reports", label: "Reports & Downloads", icon: FileDown },
  { href: "/staff/updates", label: "Updates", icon: Megaphone },
  { href: "/staff/quizzes", label: "Quizzes", icon: GraduationCap },
  { href: "/staff/library", label: "Library", icon: Library },
  { href: "/staff/supervisor", label: "Supervisors", icon: ShieldCheck, roles: ["admin", "trainer", "supervisor", "viewer"] },
  { href: "/staff/rig-media", label: "Rig media", icon: Camera, roles: ["admin", "qa", "supervisor", "viewer"] },
  { href: "/staff/rig-penalties", label: "Rig penalties", icon: IndianRupee, roles: ["admin", "viewer"] },
  { href: "/staff/certificates", label: "Certificates", icon: Award },
  { href: "/staff/checklist", label: "OJT checklist", icon: ListChecks, adminOnly: true },
  { href: "/staff/people", label: "People", icon: UserCog, adminOnly: true },
];

export function StaffShell({ children }: { children: ReactNode }) {
  const { user, isLoading } = useGuard("staff");
  // QA only has Rig media. **Why:** the user chose QA to review rig media.
  const nav = STAFF_NAV.filter((n) => {
    if (user?.role === "qa") return n.href === "/staff/rig-media";
    if ("roles" in n && n.roles) return !!user && n.roles.includes(user.role);
    return !("adminOnly" in n) || user?.role === "admin" || user?.role === "viewer";
  });
  const [loc] = useLocation();
  // QA has no access to the staff health endpoint.
  const showHealth = !!user && user.role !== "qa";
  const health = useHealthCheck({ query: { queryKey: getHealthCheckQueryKey(), enabled: showHealth } });
  return (
    <div className="min-h-[100dvh] md:flex">
      <aside className="sticky top-0 hidden h-[100dvh] w-64 shrink-0 flex-col bg-sidebar p-4 text-sidebar-foreground md:flex">
        <Mark light />
        <nav className="mt-8 min-h-0 flex-1 space-y-1 overflow-y-auto">
          {nav.map((n) => {
            const on = active(loc, n.href, "/staff");
            return (
              <Link key={n.href} href={n.href} data-testid={`nav-${n.label.toLowerCase().replace(/ /g, "-")}`}
                className={cn("flex min-h-11 items-center gap-3 rounded-xl px-3 font-bold transition-colors", on ? "bg-sidebar-primary text-sidebar-primary-foreground" : "hover:bg-sidebar-accent")}>
                <n.icon className="h-5 w-5" /> {n.label}
              </Link>
            );
          })}
        </nav>
        {user && (
          <div className="space-y-3 border-t border-sidebar-border pt-4">
            <div className="flex items-center gap-3">
              <Avatar name={user.name} />
              <div className="min-w-0">
                <div className="truncate font-bold" data-testid="text-current-user">{user.name}</div>
                <div className="text-sm text-sidebar-foreground/70">{ROLE[user.role]} · {user.city}</div>
              </div>
            </div>
            <div className="flex flex-wrap gap-2"><LanguageSelect light /><SwitchBtn light /></div>
            {showHealth && <div className="flex items-center gap-2 font-mono text-[11px] uppercase tracking-wider text-sidebar-foreground/60" data-testid="status-api">
              <span className={cn("h-2 w-2 rounded-full", health.data?.status ? "bg-[hsl(var(--ok))]" : health.isError ? "bg-destructive" : "bg-accent")} />
              {health.data?.status ? "Connected" : health.isError ? "Offline" : "Connecting"}
            </div>}
          </div>
        )}
      </aside>
      <div className="sticky top-0 z-30 bg-sidebar text-sidebar-foreground md:hidden">
        <div className="flex items-center justify-between gap-2 px-4 py-3"><Mark light compact /><div className="flex items-center gap-2"><LanguageSelect light /><SwitchBtn light /></div></div>
        <nav className="flex gap-1 overflow-x-auto px-3 pb-3">
          {nav.map((n) => (
            <Link key={n.href} href={n.href} className={cn("flex min-h-10 shrink-0 items-center gap-1.5 rounded-full px-3 text-sm font-bold", active(loc, n.href, "/staff") ? "bg-sidebar-primary text-sidebar-primary-foreground" : "bg-sidebar-accent")}>
              <n.icon className="h-4 w-4" /> {n.label}
            </Link>
          ))}
        </nav>
      </div>
      <main className="min-w-0 flex-1 px-4 py-6 md:px-10 md:py-10">
        <div className="mx-auto max-w-6xl">{isLoading || !user ? <SkeletonBlock className="h-60" /> : children}</div>
      </main>
    </div>
  );
}
