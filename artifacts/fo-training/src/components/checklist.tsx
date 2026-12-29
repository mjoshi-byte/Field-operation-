import { motion } from "framer-motion";
import type { OjtItem } from "@workspace/api-client-react";
import { cn } from "@/lib/utils";

export function Tick({ on, size = 28 }: { on: boolean; size?: number }) {
  return (
    <motion.span
      animate={on ? { scale: [1, 1.25, 1] } : { scale: 1 }}
      transition={{ duration: 0.28 }}
      className={cn(
        "grid shrink-0 place-items-center rounded-lg border-[3px] border-foreground transition-colors",
        on ? "bg-ok" : "bg-card",
      )}
      style={{ width: size, height: size }}
    >
      <svg viewBox="0 0 24 24" width={size - 8} height={size - 8} fill="none">
        <motion.path
          d="M4 12.5l5 5L20 6.5"
          stroke="hsl(var(--ok-foreground))"
          strokeWidth={3.5}
          strokeLinecap="round"
          strokeLinejoin="round"
          initial={false}
          animate={{ pathLength: on ? 1 : 0, opacity: on ? 1 : 0 }}
          transition={{ duration: 0.25, ease: "easeOut" }}
        />
      </svg>
    </motion.span>
  );
}

export function Checklist({
  items,
  checked,
  editable,
  onToggle,
  evidence,
}: {
  items: OjtItem[];
  checked: string[];
  editable: boolean;
  evidence?: (id: string) => React.ReactNode;
  onToggle?: (key: string) => void;
}) {
  const set = new Set(checked);
  return (
    <div className="space-y-4">
      {items.map((it, i) => {
        const done = it.subcheckIds.every((id) => set.has(id));
        const count = it.subcheckIds.filter((id) => set.has(id)).length;
        return (
          <motion.section
            key={i}
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: i * 0.05 }}
            className={cn("logcard overflow-hidden", done && "border-ok shadow-[4px_4px_0_hsl(var(--ok))]")}
            data-testid={`card-item-${i}`}
          >
            <div className={cn("flex items-center gap-3 border-b-2 px-4 py-3", done ? "border-ok bg-ok text-ok-foreground" : "border-foreground/80 bg-secondary")}>
              <span className="font-mono text-sm font-bold">{String(i + 1).padStart(2, "0")}</span>
              <h3 className="flex-1 font-display text-lg font-bold leading-tight">{it.title}</h3>
              <span className="font-mono text-sm font-bold">{count}/{it.subchecks.length}</span>
            </div>
            <ul>
              {it.subchecks.map((s, j) => {
                const key = it.subcheckIds[j];
                const on = set.has(key);
                return (
                  <li key={key} className="border-b border-border last:border-b-0">
                    <button
                      type="button"
                      disabled={!editable}
                      onClick={() => onToggle?.(key)}
                      data-testid={`check-${key}`}
                      className={cn(
                        "flex min-h-16 w-full items-center gap-4 px-4 py-3 text-left text-[17px] transition-colors",
                        editable ? "active:bg-accent/30 hover:bg-accent/10" : "cursor-default",
                        on && "font-bold",
                      )}
                    >
                      <Tick on={on} />
                      <span className={cn(on && !editable && "text-foreground")}>{s}</span>
                    </button>
                    {evidence?.(key)}
                  </li>
                );
              })}
            </ul>
          </motion.section>
        );
      })}
    </div>
  );
}
