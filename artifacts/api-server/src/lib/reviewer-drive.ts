import { createHash } from "node:crypto";
import type { Request } from "express";
import { getSession, getSessionId, updateSession } from "./auth";
import { googleKeys } from "./google";

export const driveScope = "https://www.googleapis.com/auth/drive";
export class ReviewerReconnectRequired extends Error {
  constructor() {
    super("Connect your Google Drive again on Rig media, then retry approval.");
  }
}

// Do not treat an identity mismatch as an unavailable Google connection.
export class ReviewerIdentityMismatch extends ReviewerReconnectRequired {}

export class ReviewerFolderDenied extends Error {}

export function reviewer(req: Request) {
  const sid = getSessionId(req);
  const me = req.me;
  const email = me?.email?.trim().toLowerCase();
  if (
    !sid ||
    !me ||
    !email ||
    me.status !== "active" ||
    !["qa", "admin"].includes(me.role)
  )
    return;
  const binding = createHash("sha256").update(sid).digest("base64url");
  return { sid, binding, email, id: me.id };
}

// A network failure during Google sign-in happens before any video bytes are sent.
async function identityRequest(url: string, init: RequestInit) {
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(12000) });
  } catch {
    throw new ReviewerReconnectRequired();
  }
}

async function exchange(params: Record<string, string>) {
  const keys = googleKeys();
  if (!keys) throw new ReviewerReconnectRequired();
  const res = await identityRequest("https://oauth2.googleapis.com/token", {
    method: "POST",
    body: new URLSearchParams({
      ...params,
      client_id: keys.id,
      client_secret: keys.secret,
    }),
  });
  if (!res.ok) throw new ReviewerReconnectRequired();
  return (await res.json()) as {
    access_token?: string;
    refresh_token?: string;
    scope?: string;
  };
}

async function verifiedEmail(token: string) {
  const res = await identityRequest("https://openidconnect.googleapis.com/v1/userinfo", {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new ReviewerReconnectRequired();
  const user = (await res.json()) as {
    email?: string;
    email_verified?: boolean;
  };
  return user.email_verified === true
    ? user.email?.trim().toLowerCase()
    : undefined;
}

export async function connectReviewer(
  req: Request,
  flow: { userId?: number; binding?: string; verifier: string },
  code: string,
  redirect: string,
) {
  const who = reviewer(req);
  if (!who || who.id !== flow.userId || who.binding !== flow.binding)
    return "session";
  const token = await exchange({
    grant_type: "authorization_code",
    code,
    redirect_uri: redirect,
    code_verifier: flow.verifier,
  });
  if (
    !token.scope?.split(" ").includes(driveScope) ||
    !token.refresh_token ||
    !token.access_token
  )
    return "permission";
  if ((await verifiedEmail(token.access_token)) !== who.email) return "email";
  const session = await getSession(who.sid);
  if (session?.userId !== who.id) return "session";
  await updateSession(who.sid, {
    ...session,
    reviewerDrive: { email: who.email, refreshToken: token.refresh_token },
  });
  return "connected";
}

export async function reviewerGrant(req: Request) {
  const who = reviewer(req);
  if (!who) return;
  const session = await getSession(who.sid);
  if (session?.userId === who.id && session.reviewerDrive?.email === who.email)
    return session.reviewerDrive;
  return undefined;
}

// This client is always personal. Approval handles missing connections separately.
export async function reviewerClient(req: Request, reviewerId: number | null) {
  const grant = await reviewerGrant(req);
  if (!reviewer(req) || req.me?.id !== reviewerId) throw new ReviewerIdentityMismatch();
  if (!grant) throw new ReviewerReconnectRequired();
  const token = await exchange({
    grant_type: "refresh_token",
    refresh_token: grant.refreshToken,
  });
  if (
    !token.access_token ||
    (token.scope !== undefined &&
      !token.scope.split(" ").includes(driveScope))
  ) throw new ReviewerReconnectRequired();
  if ((await verifiedEmail(token.access_token)) !== grant.email)
    throw new ReviewerIdentityMismatch();
  return async (path: string, init: RequestInit = {}) => {
    const headers = new Headers(init.headers);
    headers.set("Authorization", `Bearer ${token.access_token}`);
    const res = await fetch(`https://www.googleapis.com${path}`, {
      ...init,
      headers,
      redirect: "error",
    });
    if (res.status === 401) throw new ReviewerReconnectRequired();
    if (res.status === 403 || res.status === 404)
      throw new ReviewerFolderDenied(
        "Check your Google account’s Editor access to the company rig folder and its subfolders, then retry.",
      );
    if (!res.ok)
      throw new Error(`Google Drive returned ${res.status}. Retry approval.`);
    return res;
  };
}
