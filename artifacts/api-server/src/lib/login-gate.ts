import type { Request, Response } from "express";

// No waiting list. Keep room in the ten-client pool for ordinary requests.
const active = new Map<string, number>();
let total = 0;
const releases = new WeakMap<Request, () => void>();

export function admitLogin(req: Request, res: Response) {
  const ip = req.ip ?? "unknown";
  const current = active.get(ip) ?? 0;
  if (current >= 2 || total >= 4) {
    res.status(429).json({ error: "Sign-in is busy. Please try again shortly." });
    return;
  }
  total++;
  active.set(ip, current + 1);
  const release = () => {
    if (!releases.delete(req)) return;
    total--;
    const remaining = active.get(ip)! - 1;
    if (remaining) active.set(ip, remaining);
    else active.delete(ip);
  };
  releases.set(req, release);
  return release;
}

export function loginHandler(handle: (req: Request, res: Response) => Promise<void>) {
  return async (req: Request, res: Response) => {
    const release = releases.get(req);
    if (release) res.off("close", release);
    // A disconnected caller must not free a slot while hashing or writing.
    try {
      if (!res.destroyed) await handle(req, res);
    } finally {
      release?.();
    }
  };
}
