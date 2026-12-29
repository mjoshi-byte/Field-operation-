import type { Request } from "express";
import { and, eq, inArray, or, sql, type SQL } from "drizzle-orm";
import { db, usersTable, ALL_FOS, type Audience } from "@workspace/db";
import { HttpError, STAFF_ROLES } from "./http";
import { getProgress } from "./ojt";

/** Cleans what the editor sent. Missing audience = every FO. */
export function normalizeAudience(a?: Audience | null): Audience {
  if (!a || a.all) return ALL_FOS;
  if (a.supervisors) return { all: false, userIds: [], icIds: [], cities: [], supervisors: true };
  if (a.stage) return { all: false, userIds: [], icIds: [], cities: [], stage: a.stage };
  const out: Audience = {
    all: false,
    userIds: [...new Set(a.userIds)],
    icIds: [...new Set(a.icIds)],
    cities: [...new Set(a.cities.map((c) => c.trim()).filter(Boolean))],
  };
  if (!out.userIds.length && !out.icIds.length && !out.cities.length) throw new HttpError(400, "Pick at least one FO, IC or city, or send to all FOs");
  return out;
}

/** The FO ids an audience reaches right now; null means every FO. Fails if nobody matches. */
export async function resolveRecipients(a: Audience): Promise<number[] | null> {
  if (a.all) return null;
  if (a.supervisors) {
    const rows = await db.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.role, "supervisor"));
    if (!rows.length) throw new HttpError(400, "There are no supervisors on People yet.");
    return null; // reaches every supervisor, including ones added later (see quizReaches)
  }
  if (a.stage) {
    const rows = await db.select({ id: usersTable.id }).from(usersTable).where(and(eq(usersTable.role, "fo"), eq(usersTable.stage, a.stage)));
    if (!rows.length) throw new HttpError(400, `No FOs are in ${a.stage === "ojt" ? "OJT" : "Production"} right now.`);
    return rows.map((r) => r.id).sort((x, y) => x - y);
  }
  const parts: SQL[] = [];
  if (a.userIds.length) parts.push(inArray(usersTable.id, a.userIds));
  if (a.icIds.length) parts.push(inArray(usersTable.icId, a.icIds));
  if (a.cities.length) parts.push(inArray(sql`lower(trim(${usersTable.city}))`, a.cities.map((c) => c.toLowerCase())));
  const rows = await db.select({ id: usersTable.id }).from(usersTable).where(and(eq(usersTable.role, "fo"), or(...parts)));
  if (!rows.length) throw new HttpError(400, "No FOs match this choice. Pick other FOs, ICs or cities.");
  return rows.map((r) => r.id).sort((x, y) => x - y);
}

/** Whether an FO is in an item's audience. */
export const isRecipient = (item: { recipientIds: number[] | null }, userId: number) => item.recipientIds === null || item.recipientIds.includes(userId);

/**
 * Whether a quiz reaches this person. Standalone quizzes are for Production: an FO still in OJT only gets one
 * sent to "OJT FOs" or picked for them by name (not "All FOs", ICs or cities). **Why:** the user asked that OJT FOs don't see production quizzes.
 */
export function quizReaches(
  q: { kind: string; audience: Audience; recipientIds: number[] | null },
  person: { id: number; role: string; stage: string | null },
) {
  // Supervisor quizzes reach supervisors only; supervisors get no FO quizzes.
  if (q.audience.supervisors) return person.role === "supervisor";
  if (person.role === "supervisor") return false;
  if (!isRecipient(q, person.id)) return false;
  if (q.kind !== "standalone" || person.role !== "fo" || person.stage !== "ojt") return true;
  return q.audience.stage === "ojt" || (q.audience.userIds ?? []).includes(person.id);
}

/** FOs must not see who else an item went to. */
export function audienceFields(req: Request, item: { audience: Audience; recipientIds: number[] | null }) {
  const staff = STAFF_ROLES.includes(req.me!.role);
  return { audience: staff ? item.audience : ALL_FOS, recipientIds: staff ? item.recipientIds : null };
}

/** Throws 404 when the signed-in FO is not in the item's audience (staff see everything). For quizzes use assertCanSeeQuiz. */
export function assertCanSee(req: Request, item: { recipientIds: number[] | null }, what: string) {
  const me = req.me!;
  if (!STAFF_ROLES.includes(me.role) && !isRecipient(item, me.id)) throw new HttpError(404, `${what} not found`);
}

/** Throws 404 when the signed-in FO may not see this quiz (staff see everything). */
export async function assertCanSeeQuiz(req: Request, q: Parameters<typeof quizReaches>[0]) {
  const me = req.me!;
  if (!STAFF_ROLES.includes(me.role) && !quizReaches(q, me)) throw new HttpError(404, "Quiz not found");
  if (me.role === "fo" && q.kind === "ojt_final" && !(await getProgress(me.id)).finalQuizUnlocked) {
    throw new HttpError(403, "The final quiz unlocks after all five OJT days are scored with an average of 90% or more");
  }
}

/** Editing translations also grants access to the entire answer key. */
export function assertAnswerKeyAccess(role: string, ...audiences: Audience[]) {
  if (audiences.some(a => a.supervisors) && !["admin", "trainer"].includes(role)) {
    throw new HttpError(403, "Only trainers and admins can manage supervisor assessments");
  }
}
