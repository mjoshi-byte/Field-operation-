import { motion } from "framer-motion";
import { AlertTriangle, Clock, RotateCw, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { errMsg, timeLeft } from "@/lib/fmt";

export const DAY_STATUS: Record<string, { label: string; cls: string }> = {
  locked: { label: "Locked", cls: "bg-muted text-muted-foreground border-border" },
  in_progress: { label: "In progress", cls: "bg-accent text-accent-foreground border-foreground" },
  submitted: { label: "Waiting review", cls: "bg-info text-info-foreground border-info" },
  approved: { label: "Approved", cls: "bg-ok text-ok-foreground border-ok" },
  needs_redo: { label: "Sent back", cls: "bg-destructive text-destructive-foreground border-destructive" },
};

export const UPDATE_STATUS: Record<string, { label: string; cls: string }> = {
  new: { label: "New", cls: "bg-accent text-accent-foreground border-foreground" },
  opened: { label: "Opened", cls: "bg-info text-info-foreground border-info" },
  acknowledged: { label: "Quiz pending", cls: "bg-primary text-primary-foreground border-primary" },
  passed: { label: "Passed", cls: "bg-ok text-ok-foreground border-ok" },
  failed: { label: "Failed", cls: "bg-destructive text-destructive-foreground border-destructive" },
};

export const FO_STATUS: Record<string, { label: string; cls: string }> = {
  active: { label: "Active", cls: "bg-ok/15 text-ok border-ok/40" },
  retraining: { label: "Retraining", cls: "bg-accent text-accent-foreground border-foreground" },
  on_hold: { label: "On hold", cls: "bg-destructive text-destructive-foreground border-destructive" },
};

export function Pill({ children, className, testId }: { children: ReactNode; className?: string; testId?: string }) {
  return (
    <span
      data-testid={testId}
      className={cn(
        "inline-flex items-center gap-1 whitespace-nowrap rounded-full border-2 px-2.5 py-0.5 text-[13px] font-bold uppercase tracking-wide",
        className,
      )}
    >
      {children}
    </span>
  );
}

export function StatusPill({ map, status, testId }: { map: Record<string, { label: string; cls: string }>; status: string; testId?: string }) {
  const s = map[status] ?? { label: status, cls: "bg-muted border-border" };
  return <Pill className={s.cls} testId={testId}>{s.label}</Pill>;
}

export function PageTitle({ kicker, title, sub, action }: { kicker?: string; title: ReactNode; sub?: ReactNode; action?: ReactNode }) {
  return (
    <motion.header
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      className="mb-6 flex flex-wrap items-end justify-between gap-4"
    >
      <div className="min-w-0">
        {kicker && <div className="mb-1 font-mono text-xs font-bold uppercase tracking-[0.18em] text-muted-foreground">{kicker}</div>}
        <h1 className="font-display text-3xl font-extrabold leading-[1.05] md:text-4xl">{title}</h1>
        {sub && <p className="mt-2 max-w-2xl text-[17px] text-muted-foreground">{sub}</p>}
      </div>
      {action}
    </motion.header>
  );
}

export function Stagger({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <motion.div
      className={className}
      initial="hidden"
      animate="show"
      variants={{ hidden: {}, show: { transition: { staggerChildren: 0.06 } } }}
    >
      {children}
    </motion.div>
  );
}

export const item = {
  hidden: { opacity: 0, y: 14 },
  show: { opacity: 1, y: 0, transition: { type: "spring" as const, stiffness: 260, damping: 24 } },
};

export function StaggerItem({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <motion.div variants={item} className={className}>
      {children}
    </motion.div>
  );
}

export function SkeletonBlock({ className }: { className?: string }) {
  return <div className={cn("animate-pulse rounded-xl bg-foreground/10", className)} />;
}

export function LoadingList({ rows = 4 }: { rows?: number }) {
  return (
    <div className="space-y-3" data-testid="state-loading">
      {Array.from({ length: rows }).map((_, i) => (
        <SkeletonBlock key={i} className="h-20" />
      ))}
    </div>
  );
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  return (
    <div className="logcard flex flex-col items-start gap-3 p-5" data-testid="state-error">
      <div className="flex items-center gap-2 font-display text-xl font-bold text-destructive">
        <AlertTriangle className="h-6 w-6" /> Couldn't load this
      </div>
      <p className="text-muted-foreground">{errMsg(error)}</p>
      {onRetry && (
        <Btn variant="outline" onClick={onRetry} testId="button-retry">
          <RotateCw className="h-4 w-4" /> Try again
        </Btn>
      )}
    </div>
  );
}

export function EmptyState({ icon: Icon, title, body, action }: { icon: LucideIcon; title: string; body?: ReactNode; action?: ReactNode }) {
  return (
    <div className="ruled flex flex-col items-center rounded-2xl border-2 border-dashed border-foreground/30 px-6 py-10 text-center" data-testid="state-empty">
      <div className="mb-3 grid h-14 w-14 place-items-center rounded-full border-2 border-foreground bg-accent">
        <Icon className="h-7 w-7" />
      </div>
      <div className="font-display text-xl font-bold">{title}</div>
      {body && <p className="mt-1 max-w-sm text-muted-foreground">{body}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function Countdown({ deadline, testId }: { deadline: string; testId?: string }) {
  const t = timeLeft(deadline);
  return (
    <span
      data-testid={testId}
      className={cn(
        "inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-mono text-[13px] font-bold",
        t.overdue ? "bg-destructive text-destructive-foreground" : t.urgent ? "bg-accent text-accent-foreground" : "bg-muted text-foreground",
      )}
    >
      <Clock className="h-3.5 w-3.5" /> {t.text}
    </span>
  );
}

type BtnProps = {
  children: ReactNode;
  onClick?: () => void;
  variant?: "primary" | "accent" | "outline" | "danger" | "ok" | "ghost";
  size?: "md" | "lg";
  disabled?: boolean;
  type?: "button" | "submit";
  className?: string;
  testId?: string;
};

export function Btn({ children, onClick, variant = "primary", size = "md", disabled, type = "button", className, testId }: BtnProps) {
  const v = {
    primary: "bg-primary text-primary-foreground border-foreground",
    accent: "bg-accent text-accent-foreground border-foreground",
    outline: "bg-card text-foreground border-foreground",
    danger: "bg-destructive text-destructive-foreground border-foreground",
    ok: "bg-ok text-ok-foreground border-foreground",
    ghost: "bg-transparent border-transparent shadow-none hover:bg-foreground/5",
  }[variant];
  return (
    <button
      type={type}
      data-testid={testId}
      onClick={onClick}
      disabled={disabled}
      className={cn(
        "inline-flex items-center justify-center gap-2 rounded-xl border-2 font-bold transition-[transform,box-shadow,opacity] duration-100",
        variant !== "ghost" && "shadow-[3px_3px_0_hsl(var(--foreground))] active:translate-x-[3px] active:translate-y-[3px] active:shadow-none",
        size === "lg" ? "min-h-14 px-6 text-lg" : "min-h-11 px-4 text-[16px]",
        "disabled:cursor-not-allowed disabled:opacity-45 disabled:shadow-none disabled:active:translate-x-0 disabled:active:translate-y-0",
        v,
        className,
      )}
    >
      {children}
    </button>
  );
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-bold uppercase tracking-wide">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-sm text-muted-foreground">{hint}</span>}
    </label>
  );
}

export const inputCls =
  "w-full min-h-12 rounded-xl border-2 border-foreground/70 bg-card px-3.5 py-2.5 text-[17px] outline-none focus:border-foreground focus:ring-4 focus:ring-accent/60";

export function Stat({ label, value, tone = "card", testId }: { label: string; value: ReactNode; tone?: "card" | "accent" | "primary" | "ok" | "danger" | "info"; testId?: string }) {
  const t = {
    card: "bg-card text-foreground",
    accent: "bg-accent text-accent-foreground",
    primary: "bg-primary text-primary-foreground",
    ok: "bg-ok text-ok-foreground",
    danger: "bg-destructive text-destructive-foreground",
    info: "bg-info text-info-foreground",
  }[tone];
  return (
    <div className={cn("rounded-xl border-2 border-foreground p-4 shadow-[3px_3px_0_hsl(var(--foreground))]", t)} data-testid={testId}>
      <div className="font-mono text-[11px] font-bold uppercase tracking-[0.16em] opacity-80">{label}</div>
      <div className="mt-1 font-display text-4xl font-extrabold tabular-nums">{value}</div>
    </div>
  );
}

export function Avatar({ name, className }: { name: string; className?: string }) {
  const hue = [...name].reduce((a, c) => a + c.charCodeAt(0), 0) % 4;
  const bg = ["bg-accent text-accent-foreground", "bg-primary text-primary-foreground", "bg-ok text-ok-foreground", "bg-info text-info-foreground"][hue];
  return (
    <div className={cn("grid h-11 w-11 shrink-0 place-items-center rounded-full border-2 border-foreground font-display text-base font-extrabold", bg, className)}>
      {name
        .split(/\s+/)
        .slice(0, 2)
        .map((p) => p[0])
        .join("")
        .toUpperCase()}
    </div>
  );
}
