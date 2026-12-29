import crypto from "crypto";
import { eq } from "drizzle-orm";
import { ReplitConnectors } from "@replit/connectors-sdk";
import { db, googleConnectionTable } from "@workspace/db";
import { logger } from "./logger";

/**
 * Calls Gmail, Drive and Sheets. When an admin has connected a Google work account in the app (Settings card on
 * the staff Overview), calls go straight to Google with that account's token; otherwise through the Replit
 * connections. **Why:** the Replit Google connections failed to reconnect (December 2026), so the user asked for a
 * direct connection using the app's own Google keys.
 */
export type GoogleService = "google-mail" | "google-drive" | "google-sheet";

const BASE: Record<GoogleService, string> = {
  "google-mail": "https://gmail.googleapis.com",
  "google-drive": "https://www.googleapis.com",
  "google-sheet": "https://sheets.googleapis.com",
};

export const GOOGLE_SCOPES = [
  "openid",
  "email",
  "https://www.googleapis.com/auth/gmail.send",
  "https://www.googleapis.com/auth/drive",
  "https://www.googleapis.com/auth/spreadsheets",
];

const TOKEN_URL = "https://oauth2.googleapis.com/token";
let cached: { token: string; until: number; refresh: string } | null = null;

/**
 * Keys for the Gmail/Drive/Sheets connection. Uses its own Google API client (GOOGLE_API_CLIENT_ID/SECRET) when set,
 * otherwise the sign-in keys. **Why:** the user made a separate Google API client (December 2026) after the company's
 * Google admin blocked the sign-in client from Gmail/Drive/Sheets ("Account Restricted").
 */
export const googleKeys = () => {
  const apiId = process.env.GOOGLE_API_CLIENT_ID?.trim();
  const apiSecret = process.env.GOOGLE_API_CLIENT_SECRET?.trim();
  if (apiId && apiSecret) return { id: apiId, secret: apiSecret };
  const id = process.env.GOOGLE_CLIENT_ID?.trim();
  const secret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  return id && secret ? { id, secret } : null;
};

/**
 * Only these people see and manage the Google connection card (connect, test, disconnect).
 * **Why:** the user didn't want the card visible to every admin (December 2026).
 */
export const GOOGLE_OWNER_EMAILS = ["mjoshi@ailabs.instawork.com"];
export const isGoogleOwner = (email: string | null | undefined) => !!email && GOOGLE_OWNER_EMAILS.includes(email.trim().toLowerCase());

export async function getConnection() {
  const [row] = await db.select().from(googleConnectionTable).where(eq(googleConnectionTable.id, 1));
  return row ?? null;
}

export function forgetToken() {
  cached = null;
}

async function accessToken(): Promise<string | null> {
  const conn = await getConnection();
  const keys = googleKeys();
  if (!conn || !keys) return null;
  if (cached && cached.refresh === conn.refreshToken && cached.until > Date.now() + 60_000) return cached.token;
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: conn.refreshToken, client_id: keys.id, client_secret: keys.secret }),
  });
  if (!res.ok) {
    const text = (await res.text().catch(() => "")).slice(0, 300);
    const msg = `Google refused the connected account (${res.status}). An admin needs to connect Google again. ${text}`;
    await db.update(googleConnectionTable).set({ lastError: msg.slice(0, 400) }).where(eq(googleConnectionTable.id, 1));
    logger.error({ status: res.status }, "Google token refresh failed");
    throw new Error(msg);
  }
  const body = (await res.json()) as { access_token: string; expires_in?: number };
  cached = { token: body.access_token, until: Date.now() + (body.expires_in ?? 3600) * 1000, refresh: conn.refreshToken };
  if (conn.lastError) await db.update(googleConnectionTable).set({ lastError: null }).where(eq(googleConnectionTable.id, 1));
  return cached.token;
}

// ---------- Service account ("robot account") for Drive and Sheets ----------
// **Why:** the company's Google Workspace blocks every outside app from Gmail/Drive on company accounts
// ("Account Restricted", December 2026), so the user chose a service account for Drive + Sheets with emails off.
// The Drive folder lives in a Shared drive (service accounts cannot store files in someone's My Drive).

type ServiceAccount = { client_email: string; private_key: string; token_uri?: string };
let saCached: { token: string; until: number } | null = null;

export function serviceAccount(): ServiceAccount | null {
  const raw = process.env.GOOGLE_SERVICE_ACCOUNT_JSON?.trim();
  if (!raw) return null;
  try {
    const j = JSON.parse(raw) as Partial<ServiceAccount>;
    return j.client_email && j.private_key ? { client_email: j.client_email, private_key: j.private_key, token_uri: j.token_uri } : null;
  } catch {
    logger.error("GOOGLE_SERVICE_ACCOUNT_JSON is not valid JSON");
    return null;
  }
}

async function serviceToken(sa: ServiceAccount): Promise<string> {
  if (saCached && saCached.until > Date.now() + 60_000) return saCached.token;
  const now = Math.floor(Date.now() / 1000);
  const enc = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const unsigned = `${enc({ alg: "RS256", typ: "JWT" })}.${enc({
    iss: sa.client_email,
    scope: "https://www.googleapis.com/auth/drive https://www.googleapis.com/auth/spreadsheets",
    aud: sa.token_uri ?? TOKEN_URL,
    iat: now,
    exp: now + 3600,
  })}`;
  const sig = crypto.createSign("RSA-SHA256").update(unsigned).sign(sa.private_key).toString("base64url");
  const res = await fetch(sa.token_uri ?? TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${unsigned}.${sig}` }),
  });
  if (!res.ok) {
    const text = (await res.text().catch(() => "")).slice(0, 300);
    logger.error({ status: res.status }, "Service account token failed");
    throw new Error(`Google refused the robot account (${res.status}): ${text}`);
  }
  const body = (await res.json()) as { access_token: string; expires_in?: number };
  saCached = { token: body.access_token, until: Date.now() + (body.expires_in ?? 3600) * 1000 };
  return saCached.token;
}

// ---------- Replit Google integrations (fallback when no account is connected in the app) ----------
// **Why:** the user connected testinstawork1@gmail.com through the Replit Gmail/Drive/Sheets integrations
// (December 2026) after the in-app connect kept picking the blocked company account.
const connectors = new ReplitConnectors();
// Rig media must never inherit a service account or an admin's OAuth connection.
export function integrationDriveFetch(path: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}) {
  return connectors.proxy("google-drive", path, { ...init, method: init.method ?? "GET" });
}

let integrationCache: { email: string | null; until: number } | null = null;

/** Email of the Google account behind the Replit Drive integration, or null when none is attached. Cached 10 minutes. */
export async function integrationEmail(): Promise<string | null> {
  if (integrationCache && integrationCache.until > Date.now()) return integrationCache.email;
  let email: string | null = null;
  try {
    const r = await connectors.proxy("google-drive", "/drive/v3/about?fields=user(emailAddress)", { method: "GET" });
    if (r.ok) email = ((await r.json()) as { user?: { emailAddress?: string } }).user?.emailAddress ?? null;
  } catch (err) {
    logger.warn({ err }, "Google integration check failed");
  }
  integrationCache = { email, until: Date.now() + (email ? 10 : 1) * 60_000 };
  return email;
}

/** True when emails can be sent: a Google account connected in the app, or the Replit Gmail integration. */
export async function canSendEmail() {
  if ((await getConnection()) && googleKeys()) return true;
  return !!(await integrationEmail());
}

// Drive and Gmail integrations can be connected independently. A successful
// Drive lookup alone is not sufficient to advertise email sign-in.
export async function loginMailReady(): Promise<boolean> {
  try {
    if ((await getConnection()) && googleKeys()) return !!(await accessToken());
    if (!(await integrationEmail())) return false;
    const profile = await connectors.proxy("google-mail", "/gmail/v1/users/me/profile", { method: "GET" });
    return profile.ok;
  } catch {
    return false;
  }
}

/**
 * Calls Google. Drive and Sheets use the service account when it is set; otherwise (and always for Gmail) the
 * admin-connected Google account.
 */
export async function googleFetch(service: GoogleService, path: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}): Promise<Response> {
  const sa = service === "google-mail" ? null : serviceAccount();
  const token = sa ? await serviceToken(sa) : await accessToken();
  if (!token && (await integrationEmail())) return connectors.proxy(service, path, { method: init.method ?? "GET", headers: init.headers, body: init.body });
  if (!token) throw new Error(service === "google-mail" ? "Emails are off: no Google account is connected for Gmail" : "Google Drive/Sheets is not set up: no robot account key and no connected Google account");
  return fetch(`${BASE[service]}${path}`, { method: init.method ?? "GET", headers: { ...init.headers, authorization: `Bearer ${token}` }, body: init.body });
}
