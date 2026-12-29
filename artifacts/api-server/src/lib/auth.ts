import crypto from "crypto";
import { eq, sql } from "drizzle-orm";
import type { Request, Response } from "express";
import { db, sessionsTable } from "@workspace/db";

export const SESSION_COOKIE = "sid";
export const SESSION_TTL = 7 * 24 * 60 * 60 * 1000;

export interface SessionData {
  reviewerDrive?: { email: string; refreshToken: string };
  userId: number;
  createdAt?: number;
  method?: "password" | "code" | "email" | "google";
}

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
const MAX_SESSIONS = 10;
let nextSweep = 0;

async function sweepExpired(connection: Pick<typeof db, "execute">) {
  await connection.execute(sql`delete from sessions where sid in (
    select sid from sessions where expire <= statement_timestamp()
    order by expire limit 100 for update skip locked
  )`);
}

// startSession updates the user row first, serializing eviction and insertion
// for that user across replicas. Never create a session outside that transaction.
export async function createSession(data: SessionData, connection: Transaction): Promise<string> {
  const sid = crypto.randomBytes(32).toString("hex");
  await sweepExpired(connection);
  // Refreshing a Drive grant extends expiry but must not change creation order.
  // Estimate creation from the original TTL for pre-existing sessions.
  await connection.execute(sql`delete from sessions where sid in (
    select sid from sessions where sess->>'userId' = ${String(data.userId)}
    order by coalesce((sess->>'createdAt')::bigint, extract(epoch from expire) * 1000 - ${SESSION_TTL}) desc,
      sid desc offset ${MAX_SESSIONS - 1}
  )`);
  const createdAt = Date.now();
  await connection.insert(sessionsTable).values({ sid, sess: { ...data, createdAt }, expire: new Date(createdAt + SESSION_TTL) });
  return sid;
}

export async function getSession(sid: string): Promise<SessionData | null> {
  // Also drain the backlog during normal use without depending on a timer
  // surviving scale-to-zero. SKIP LOCKED makes simultaneous sweeps safe.
  if (Date.now() >= nextSweep) {
    nextSweep = Date.now() + 10 * 60_000;
    await sweepExpired(db);
  }
  const [row] = await db.select().from(sessionsTable).where(eq(sessionsTable.sid, sid));
  if (!row || row.expire < new Date()) {
    if (row) await deleteSession(sid);
    return null;
  }
  return row.sess as unknown as SessionData;
}

export async function updateSession(sid: string, data: SessionData): Promise<void> {
  await db
    .update(sessionsTable)
    .set({ sess: data as unknown as Record<string, unknown>, expire: new Date(Date.now() + SESSION_TTL) })
    .where(eq(sessionsTable.sid, sid));
}

export async function deleteSession(sid: string): Promise<void> {
  await db.delete(sessionsTable).where(eq(sessionsTable.sid, sid));
}

export async function clearSession(res: Response, sid?: string): Promise<void> {
  if (sid) await deleteSession(sid);
  res.clearCookie(SESSION_COOKIE, { path: "/" });
}

export function getSessionId(req: Request): string | undefined {
  return req.cookies?.[SESSION_COOKIE];
}
