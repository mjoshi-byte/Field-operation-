import type { NextFunction, Request, Response } from "express";
import { eq } from "drizzle-orm";
import { db, usersTable, type UserRow } from "@workspace/db";
import { admitLogin } from "../lib/login-gate";
import { clearSession, getSession, getSessionId, type SessionData } from "../lib/auth";

declare global {
  namespace Express {
    interface Request {
      me?: UserRow;
      signInMethod?: SessionData["method"];
    }
  }
}

const ACTIVE_EVERY_MS = 5 * 60 * 1000;

/** Loads the signed-in person from the session. The person row is re-read on every request so role changes and removals apply immediately. */
export async function authMiddleware(req: Request, res: Response, next: NextFunction) {
  // Admit before any cookie lookup. Hold the slot through that lookup even
  // if the caller disconnects, then hand it to the route for verification.
  const isLogin = req.method === "POST" && /^\/api\/auth\/(password|email)-login\/?$/i.test(req.path);
  const release = isLogin ? admitLogin(req, res) : undefined;
  if (isLogin && !release) return;
  try {
    await loadSession(req, res);
    if (release) {
      if (res.destroyed) return release();
      res.once("close", release); // e.g. requireAuth denies this request
    }
    next();
  } catch (error) {
    release?.();
    throw error;
  }
}

async function loadSession(req: Request, res: Response) {
  const sid = getSessionId(req);
  if (!sid) return;
  const session = await getSession(sid);
  if (!session?.userId) {
    await clearSession(res, sid);
    return;
  }
  const [me] = await db.select().from(usersTable).where(eq(usersTable.id, session.userId));
  if (!me) {
    await clearSession(res, sid);
    return;
  }
  req.me = me;
  req.signInMethod = session.method;
  // Record use of the app, at most once every 5 minutes per person.
  if (!me.lastActiveAt || Date.now() - me.lastActiveAt.getTime() > ACTIVE_EVERY_MS) {
    me.lastActiveAt = new Date();
    await db.update(usersTable).set({ lastActiveAt: me.lastActiveAt }).where(eq(usersTable.id, me.id));
  }
}

const PUBLIC_PATHS = new Set(["/healthz", "/auth/me", "/logout", "/ojt/checklist", "/auth/password-login", "/auth/email-login", "/auth/google", "/auth/google/callback", "/auth/options"]);
// Someone holding a temporary password can only do these until they choose their own.
const CHANGE_FIRST_PATHS = new Set(["/auth/me", "/auth/change-password", "/logout", "/healthz", "/auth/password-login"]);

/** Every API route needs a signed-in person, except the few public ones above. */
export function requireAuth(req: Request, res: Response, next: NextFunction) {
  if (PUBLIC_PATHS.has(req.path) && !req.me) return next();
  if (!req.me) {
    res.status(401).json({ error: "Please sign in" });
    return;
  }
  // QA can only use the rig media review (and sign-in/out). **Why:** the user chose QA to approve rig media.
  if (req.me.role === "qa" && req.path !== "/auth/google/callback" && !CHANGE_FIRST_PATHS.has(req.path) && !req.path.startsWith("/rig-media")) {
    res.status(403).json({ error: "QA can only use Rig media" });
    return;
  }
  // View-only people can read everything staff can, but change nothing. **Why:** the user asked for a view-only role (December 2026).
  if (req.me.role === "viewer" && req.method !== "GET" && req.method !== "HEAD" && !CHANGE_FIRST_PATHS.has(req.path)) {
    res.status(403).json({ error: "You have view-only access, so you can't change anything" });
    return;
  }
  next();
}
