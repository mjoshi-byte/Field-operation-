import { Router, type IRouter } from "express";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import {
  attendanceEdits as edits,
  db,
  ojtAttendanceTable as logins,
  rigMediaTable as media,
  usersTable as users,
  type AttendanceEditRow,
} from "@workspace/db";
import {
  CorrectAttendanceBody,
  GetAttendanceQueryParams,
  GetAttendanceResponse,
} from "@workspace/api-zod";
import { getMe, getStaff, HttpError, parseBody } from "../lib/http";
import { indiaDate, MEDIA_TYPES, rigDayFor } from "../lib/rig-media";

const router: IRouter = Router();
const editors = ["admin", "trainer"];
const videoKeys = MEDIA_TYPES.filter((m) => m.kind === "video").map(
  (m) => m.key,
);

function validateDay(day: string, stage: string) {
  const now = new Date();
  const end = stage === "production" ? rigDayFor(now) : indiaDate(now);
  const date = new Date(day + "T00:00:00Z");
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(day) ||
    day < "2000-01-01" ||
    day > end ||
    !Number.isFinite(+date) ||
    date.toISOString().slice(0, 10) !== day
  ) {
    throw new HttpError(
      400,
      "Choose a valid attendance day that has already started.",
    );
  }
}

// Only QA/admin review can set approved. Use the stored rig day, never the
// review timestamp or the reviewer's current role (which can later change).
async function evidence(day: string, stage: string, self?: number) {
  const result = new Map<number, { status: string; evidence: string }>();
  if (stage === "ojt") {
    const rows = await db
      .select()
      .from(logins)
      .where(
        and(eq(logins.day, day), self ? eq(logins.userId, self) : undefined),
      );
    for (const row of rows)
      result.set(row.userId, {
        status: "Present",
        evidence:
          "First login · " +
          row.firstLoginAt.toLocaleTimeString("en-GB", {
            timeZone: "Asia/Kolkata",
          }) +
          " IST",
      });
  } else {
    const rows = await db
      .select({ id: media.userId, status: media.status })
      .from(media)
      .where(
        and(
          eq(media.dateFolder, day),
          inArray(media.mediaType, videoKeys),
          self ? eq(media.userId, self) : undefined,
        ),
      );
    for (const { id, status } of rows) {
      if (!id || result.get(id)?.status === "Present") continue;
      if (status === "approved")
        result.set(id, { status: "Present", evidence: "Video approved" });
      else if (status === "pending" || status === "saving")
        result.set(id, {
          status: "Pending QA",
          evidence: "Waiting for video approval",
        });
      else if (!result.has(id))
        result.set(id, {
          status: "Correction needed",
          evidence: "Video rejected",
        });
    }
  }
  return result;
}

router.get("/attendance", async (req, res) => {
  const actor = getMe(req);
  const self = actor.role === "fo" ? actor.id : undefined;
  if (!self) await getStaff(req);
  const { day, stage } = parseBody(GetAttendanceQueryParams, req.query);
  validateDay(day, stage);
  const canEdit = editors.includes(actor.role);
  const [fos, signals, changes] = await Promise.all([
    db
      .select({
        userId: users.id,
        name: users.name,
        foCode: users.foCode,
        city: users.city,
        stage: users.stage,
      })
      .from(users)
      .where(and(eq(users.role, "fo"), self ? eq(users.id, self) : undefined))
      .orderBy(asc(users.name)),
    evidence(day, stage, self),
    db
      .select()
      .from(edits)
      .where(
        and(
          eq(edits.day, day),
          eq(edits.stage, stage),
          self ? eq(edits.userId, self) : undefined,
        ),
      )
      .orderBy(desc(edits.id)),
  ]);
  const byFo = new Map<number, AttendanceEditRow[]>();
  for (const change of changes) {
    const list = byFo.get(change.userId) ?? [];
    list.push(change);
    byFo.set(change.userId, list);
  }
  const records = fos
    .filter(
      (f) => f.stage === stage || signals.has(f.userId) || byFo.has(f.userId),
    )
    .map((f) => {
      const history = byFo.get(f.userId) ?? [];
      const last = history[0];
      const manual = !!last && last.status !== "auto";
      const signal = signals.get(f.userId);
      const fallback =
        stage === "ojt" ? "No login recorded" : "No video submitted";
      return {
        userId: f.userId,
        name: f.name,
        foCode: f.foCode ?? "",
        city: f.city,
        manual,
        status: manual ? last.status : (signal?.status ?? fallback),
        evidence: signal?.evidence ?? fallback,
        history: canEdit
          ? history.map((h) => ({
              editor: h.editor,
              time: h.createdAt.toISOString(),
              status: h.status,
              reason: h.reason,
            }))
          : [],
      };
    });
  res.json(GetAttendanceResponse.parse({ canEdit, records }));
});

router.post("/attendance", async (req, res) => {
  const actor = await getStaff(req, editors);
  const input = parseBody(CorrectAttendanceBody, req.body);
  const { userId, stage, day } = input;
  validateDay(day, stage);
  if (!input.reason.trim())
    throw new HttpError(400, "Enter a reason for this change.");
  const [fo] = await db
    .select({ stage: users.stage })
    .from(users)
    .where(and(eq(users.id, userId), eq(users.role, "fo")));
  if (!fo) throw new HttpError(404, "Field Officer not found.");
  if (fo.stage !== stage && !(await evidence(day, stage, userId)).has(userId)) {
    const [prior] = await db
      .select({ id: edits.id })
      .from(edits)
      .where(
        and(
          eq(edits.userId, userId),
          eq(edits.stage, stage),
          eq(edits.day, day),
        ),
      )
      .limit(1);
    if (!prior) throw new HttpError(400, "No attendance for this stage.");
  }
  await db
    .insert(edits)
    .values({
      ...input,
      reason: input.reason.trim(),
      editorId: actor.id,
      editor: actor.name,
    });
  req.log.info(
    { userId, editorId: actor.id, stage, day },
    "Attendance correction recorded",
  );
  res.sendStatus(204);
});
export default router;
