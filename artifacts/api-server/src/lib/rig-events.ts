import type { Response } from "express";
import { db, rigMediaTable } from "@workspace/db";
import { desc } from "drizzle-orm";
import { logger } from "./logger";

// One indexed lookup per instance while a review screen is open. Submissions
// can arrive on a different server. Never put file or reviewer details in SSE.
const watchers = new Map<Response, number>();
function send(res: Response, data: string) {
  // Drop slow consumers instead of accumulating messages; EventSource reconnects.
  if (res.destroyed || res.writableEnded) return;
  if (!res.write(data)) res.destroy();
}
let timer: ReturnType<typeof setInterval> | undefined;
let last: number | undefined;
let checking = false;
async function check() {
  if (checking) return;
  checking = true;
  try {
    const [row] = await db
      .select({ id: rigMediaTable.id })
      .from(rigMediaTable)
      .orderBy(desc(rigMediaTable.id))
      .limit(1);
    const latest = row?.id ?? 0;
    if (latest !== last) {
      last = latest;
      for (const res of watchers.keys()) send(res, "data: refresh\n\n");
    }
  } catch {
    logger.warn(
      "Live rig updates interrupted; review pages will refresh normally",
    );
    for (const res of watchers.keys()) res.end();
  } finally {
    checking = false;
  }
}

export function watchRigUploads(res: Response, userId: number) {
  if (res.destroyed) return;
  if (watchers.size >= 200 || [...watchers.values()].filter(id => id === userId).length >= 4) {
    res.status(429).set("Retry-After", "30").json({ error: "Too many live review connections. Close another tab or try later." });
    return;
  }
  res.set({
    "Content-Type": "text/event-stream",
    "Cache-Control": "private, no-store, no-transform",
    "X-Accel-Buffering": "no",
  });
  watchers.set(res, userId);
  const keepAlive = setInterval(() => send(res, ": heartbeat\n\n"), 15000);
  const expire = setTimeout(() => res.end(), 240000);
  res.on("close", () => {
    clearInterval(keepAlive);
    clearTimeout(expire);
    watchers.delete(res);
    if (!watchers.size) {
      clearInterval(timer);
      timer = undefined;
      last = undefined;
    }
  });
  send(res, "retry: 2500\n\n");
  if (!timer && watchers.size) {
    timer = setInterval(check, 500);
    void check();
  }
}
