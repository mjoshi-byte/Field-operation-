import { readerPath } from "../lib/shared-content";

import { Router, type IRouter, type Request, type Response } from "express";
import crypto from "crypto";
import { sql } from "drizzle-orm";
import { db, googleConnectionTable, usersTable } from "@workspace/db";
import { appOrigin } from "../lib/notify";
import { GOOGLE_SCOPES, forgetToken, googleKeys, isGoogleOwner } from "../lib/google";
import { startSession } from "./auth";
import { setupRigFolders } from "../lib/rig-media";

/**
 * "Continue with Google": standard Google sign-in (authorization code + PKCE).
 * Only people already on the People list get in; Google only proves which email they own.
 */
const router: IRouter = Router();

const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const USERINFO_URL = "https://openidconnect.googleapis.com/v1/userinfo";
const FLOW_COOKIE = "g_flow";
const FLOW_TTL_MS = 10 * 60 * 1000;

// Sign-in uses the same Google API client as Gmail/Drive/Sheets (user's request, December 2026); old keys only as fallback.
const clientId = () => googleKeys()?.id;
const clientSecret = () => googleKeys()?.secret;
const enabled = () => !!clientId() && !!clientSecret();
const redirectUri = (req: Request) => `${appOrigin(req)}/api/auth/google/callback`;
const b64url = (b: Buffer) => b.toString("base64url");

// The in-progress sign-in (state + PKCE verifier) rides in a short-lived signed cookie.
function sign(value: string) {
  const mac = crypto.createHmac("sha256", process.env.SESSION_SECRET ?? "").update(value).digest("base64url");
  return `${value}.${mac}`;
}
function unsign(signed: string | undefined): string | null {
  if (!signed) return null;
  const at = signed.lastIndexOf(".");
  if (at < 0) return null;
  const value = signed.slice(0, at);
  const a = Buffer.from(sign(value));
  const b = Buffer.from(signed);
  return a.length === b.length && crypto.timingSafeEqual(a, b) ? value : null;
}

function backToSignIn(res: Response, reason: string, email?: string, destination?: string) {
  const q = new URLSearchParams({ signin: reason });
  if (email) q.set("email", email);
  res.redirect(`${readerPath(destination) ?? "/"}?${q}`);
}

router.get("/auth/options", (_req: Request, res: Response) => {
  res.json({ google: enabled() });
});

router.get("/auth/google", (req: Request, res: Response) => {
  const destination = readerPath(req.query.returnTo);
  if (!enabled()) {
    backToSignIn(res, "google_off", undefined, destination);
    return;
  }
  const state = b64url(crypto.randomBytes(24));
  const verifier = b64url(crypto.randomBytes(32));
  const challenge = b64url(crypto.createHash("sha256").update(verifier).digest());
  res.cookie(FLOW_COOKIE, sign(JSON.stringify({ state, verifier, destination, exp: Date.now() + FLOW_TTL_MS })), {
    httpOnly: true, secure: true, sameSite: "lax", path: "/api/auth/google", maxAge: FLOW_TTL_MS,
  });
  const q = new URLSearchParams({
    client_id: clientId()!,
    redirect_uri: redirectUri(req),
    response_type: "code",
    scope: "openid email profile",
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
    prompt: "select_account",
  });
  res.redirect(`${AUTH_URL}?${q}`);
});

/**
 * Admin connects the Google work account the app uses for Gmail, Drive and Sheets. Same Google keys and callback as
 * sign-in, with extra permissions and a refresh token. **Why:** the Replit Google connections failed to reconnect (December 2026).
 */
// Old tabs may still have the personal Drive button.
router.get("/rig-media/connect-drive", (_req, res) => { res.redirect("/staff/rig-media"); });
router.get("/auth/google/connect", (req: Request, res: Response) => {
  if (!req.me || req.me.role !== "admin" || !isGoogleOwner(req.me.email)) {
    res.redirect("/staff?google=not_admin");
    return;
  }
  const keys = googleKeys();
  if (!keys) {
    res.redirect("/staff?google=no_keys");
    return;
  }
  const state = b64url(crypto.randomBytes(24));
  const verifier = b64url(crypto.randomBytes(32));
  const challenge = b64url(crypto.createHash("sha256").update(verifier).digest());
  res.cookie(FLOW_COOKIE, sign(JSON.stringify({ state, verifier, exp: Date.now() + FLOW_TTL_MS, mode: "connect", userId: req.me.id })), {
    httpOnly: true, secure: true, sameSite: "lax", path: "/api/auth/google", maxAge: FLOW_TTL_MS,
  });
  const q = new URLSearchParams({
    client_id: keys.id,
    redirect_uri: redirectUri(req),
    response_type: "code",
    scope: GOOGLE_SCOPES.join(" "),
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
    access_type: "offline",
    prompt: "consent select_account",
    include_granted_scopes: "true",
  });
  res.redirect(`${AUTH_URL}?${q}`);
});

/** Finishes the admin's "Connect Google" flow: saves the refresh token if every permission was given. */
async function finishConnect(req: Request, res: Response, code: string, verifier: string, userId: number) {
  const back = (r: string) => res.redirect(`/staff?google=${r}`);
  if (!req.me || req.me.id !== userId || req.me.role !== "admin" || !isGoogleOwner(req.me.email)) return back("not_admin");
  const keys = googleKeys();
  if (!keys) return back("no_keys");
  const tokenRes = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "authorization_code", code, code_verifier: verifier, client_id: keys.id, client_secret: keys.secret, redirect_uri: redirectUri(req) }),
  });
  if (!tokenRes.ok) {
    const body = (await tokenRes.text().catch(() => "")).slice(0, 300);
    req.log.warn({ status: tokenRes.status, body }, "Google connect token exchange failed");
    // The company's Google Workspace admin has not allowed this app to use Gmail/Drive/Sheets.
    return back(body.includes("access_not_configured") || body.includes("Account Restricted") ? "workspace_blocked" : "failed");
  }
  const tok = (await tokenRes.json()) as { access_token?: string; refresh_token?: string; scope?: string };
  const granted = new Set((tok.scope ?? "").split(" "));
  const missing = GOOGLE_SCOPES.filter((s) => s.startsWith("https://") && !granted.has(s));
  if (missing.length) {
    req.log.warn({ missing }, "Google connect: permissions not given");
    return back("missing_permissions");
  }
  if (!tok.refresh_token || !tok.access_token) return back("no_refresh");
  const info = (await (await fetch(USERINFO_URL, { headers: { authorization: `Bearer ${tok.access_token}` } })).json().catch(() => ({}))) as { email?: string };
  const email = info.email?.trim().toLowerCase() ?? "unknown";
  const row = { email, refreshToken: tok.refresh_token, scopes: tok.scope ?? "", connectedById: req.me.id, connectedByName: req.me.name, lastError: null, rigFolders: null, connectedAt: new Date() };
  await db.insert(googleConnectionTable).values({ id: 1, ...row }).onConflictDoUpdate({ target: googleConnectionTable.id, set: row });
  forgetToken();
  req.log.info({ by: req.me.id }, "Google account connected for Gmail, Drive and Sheets");
  // Find or make the rig media folders and Sheet in this account (the Test button retries if this fails).
  await setupRigFolders().catch((e: unknown) => req.log.error({ err: (e as Error).message }, "Rig media folder setup failed"));
  back("connected");
}

router.get("/auth/google/callback", async (req: Request, res: Response) => {
  const raw = unsign(req.cookies?.[FLOW_COOKIE]);
  res.clearCookie(FLOW_COOKIE, { path: "/api/auth/google" });
  let flow: { destination?: string; state: string; verifier: string; exp: number; mode?: string; binding?: string; userId?: number } | null = null;
  try {
    flow = raw ? JSON.parse(raw) : null;
  } catch {
    flow = null;
  }
  const destination = flow && flow.exp >= Date.now() && req.query.state === flow.state ? readerPath(flow.destination) : undefined;
  if (!enabled() && !raw?.includes('"mode":"connect"')) {
    backToSignIn(res, "google_off", undefined, destination);
    return;
  }
  if (typeof req.query.error === "string") {
    // e.g. they pressed Cancel on Google's page.
    if (raw?.includes('"mode":"reviewer"')) res.redirect("/staff/rig-media?drive=permission");
    else if (raw?.includes('"mode":"connect"')) res.redirect("/staff?google=cancelled");
    else backToSignIn(res, "failed", undefined, destination);
    return;
  }
  const code = typeof req.query.code === "string" ? req.query.code : "";
  if (!flow || flow.exp < Date.now() || req.query.state !== flow.state || !code) {
    req.log.warn("Google sign-in callback with a missing or mismatched state");
    backToSignIn(res, "failed");
    return;
  }
  if (req.me?.role === "qa" || flow.mode === "reviewer") {
    res.redirect("/staff/rig-media");
    return;
  }
  if (flow.mode === "connect") {
    try {
      await finishConnect(req, res, code, flow.verifier, flow.userId ?? 0);
    } catch (er) {
      req.log.error({ err: (er as Error).message }, "Google connect failed");
      res.redirect("/staff?google=failed");
    }
    return;
  }

  try {
    const tokenRes = await fetch(TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        code_verifier: flow.verifier,
        client_id: clientId()!,
        client_secret: clientSecret()!,
        redirect_uri: redirectUri(req),
      }),
    });
    if (!tokenRes.ok) {
      req.log.warn({ status: tokenRes.status }, "Google token exchange failed");
      backToSignIn(res, "failed", undefined, destination);
      return;
    }
    const { access_token } = (await tokenRes.json()) as { access_token?: string };
    const infoRes = access_token ? await fetch(USERINFO_URL, { headers: { authorization: `Bearer ${access_token}` } }) : null;
    if (!infoRes?.ok) {
      req.log.warn({ status: infoRes?.status }, "Google profile fetch failed");
      backToSignIn(res, "failed", undefined, destination);
      return;
    }
    const info = (await infoRes.json()) as { email?: string; email_verified?: boolean };
    const email = info.email?.trim().toLowerCase();
    if (!email || info.email_verified !== true) {
      backToSignIn(res, "no_email", undefined, destination);
      return;
    }
    const [person] = await db.select().from(usersTable).where(sql`lower(${usersTable.email}) = ${email}`);
    if (!person) {
      req.log.info("Google sign-in for an email not on the people list");
      backToSignIn(res, "not_invited", email, destination);
      return;
    }
    await startSession(res, person, "google");
    res.redirect(destination ?? (person.role === "fo" ? "/fo" : "/staff"));
  } catch (er) {
    req.log.error({ err: (er as Error).message }, "Google sign-in failed");
    backToSignIn(res, "failed", undefined, destination);
  }
});

export default router;
