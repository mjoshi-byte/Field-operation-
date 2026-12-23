import { format, formatDistanceToNow } from "date-fns";

export function errMsg(e: unknown): string {
  const anyE = e as { data?: { error?: string } | null; message?: string } | null;
  return anyE?.data?.error ?? anyE?.message ?? "Something went wrong";
}

export function errStatus(e: unknown): number | undefined {
  return (e as { status?: number } | null)?.status;
}

export function fmtDate(s?: string | null) {
  if (!s) return "—";
  return format(new Date(s), "d MMM yyyy");
}

export function fmtDateTime(s?: string | null) {
  if (!s) return "—";
  return format(new Date(s), "d MMM, h:mm a");
}

export function ago(s?: string | null) {
  if (!s) return "";
  return formatDistanceToNow(new Date(s), { addSuffix: true });
}

export function timeLeft(deadline: string) {
  const ms = new Date(deadline).getTime() - Date.now();
  const overdue = ms <= 0;
  const abs = Math.abs(ms);
  const h = Math.floor(abs / 3600000);
  const m = Math.floor((abs % 3600000) / 60000);
  const text = h >= 1 ? `${h}h ${m}m` : `${m}m`;
  return { overdue, urgent: !overdue && ms < 12 * 3600000, text: overdue ? `${text} overdue` : `${text} left` };
}

export function initials(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join("");
}

export const LANG: Record<string, string> = { en: "English", hi: "Hindi", kn: "Kannada", te: "Telugu", mr: "Marathi" };
export const ROLE: Record<string, string> = { admin: "Admin", supervisor: "Supervisor", trainer: "Trainer", qa: "QA", viewer: "Viewer (view only)", fo: "Field Officer" };
