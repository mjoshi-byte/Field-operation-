import type { Request, Response } from "express";
import { eq } from "drizzle-orm";
import { db, usersTable, activityTable, type UserRow } from "@workspace/db";

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export function intParam(req: Request, name: string): number {
  const raw = req.params[name];
  const v = parseInt(Array.isArray(raw) ? raw[0] : (raw ?? ""), 10);
  if (Number.isNaN(v)) throw new HttpError(400, `Invalid ${name}`);
  return v;
}

export function parseBody<T>(schema: { safeParse: (v: unknown) => { success: true; data: T } | { success: false; error: { message: string } } }, body: unknown): T {
  const r = schema.safeParse(body);
  if (!r.success) throw new HttpError(400, r.error.message);
  return r.data;
}

export async function getUserOr404(id: number): Promise<UserRow> {
  const [u] = await db.select().from(usersTable).where(eq(usersTable.id, id));
  if (!u) throw new HttpError(404, "Person not found");
  return u;
}

export const STAFF_ROLES = ["admin", "supervisor", "trainer", "viewer"];

/** The signed-in person. requireAuth guarantees this on protected routes. */
export function getMe(req: Request): UserRow {
  if (!req.me) throw new HttpError(401, "Please sign in");
  return req.me;
}

/** The signed-in person, who must hold one of the allowed roles. Any actorId sent by the client is ignored. */
export async function getStaff(req: Request, allowed: string[] = STAFF_ROLES): Promise<UserRow> {
  const u = getMe(req);
  // Viewers can open every staff page (GET) but never change anything (the auth middleware blocks their other requests).
  if (u.role === "viewer" && req.method === "GET") return u;
  if (!allowed.includes(u.role)) throw new HttpError(403, "You do not have permission to do this");
  return u;
}

/** Staff can see anyone; an FO can only see their own records. */
export function assertSelfOrStaff(req: Request, userId: number): UserRow {
  const u = getMe(req);
  if (u.id !== userId && !STAFF_ROLES.includes(u.role)) throw new HttpError(403, "You can only view your own records");
  return u;
}

/** Only the person themselves may do this (tick checks, submit, take quizzes). */
export function assertSelf(req: Request, userId: number): UserRow {
  const u = getMe(req);
  if (u.id !== userId) throw new HttpError(403, "You can only do this for yourself");
  return u;
}

export async function logActivity(actorName: string, action: string, summary: string): Promise<void> {
  await db.insert(activityTable).values({ actorName, action, summary });
}

export function sendError(res: Response, err: unknown): boolean {
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: err.message });
    return true;
  }
  return false;
}

export const DEADLINE_MS = 72 * 60 * 60 * 1000;
export function deadlineFrom(d: Date): Date {
  return new Date(d.getTime() + DEADLINE_MS);
}
