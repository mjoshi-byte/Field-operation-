import { publishedForReader } from "../lib/shared-content";
import { Router, type IRouter, type Request } from "express";
import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import { db, libraryItemsTable, updatesTable, updateReceiptsTable, quizzesTable, quizAttemptsTable, usersTable } from "@workspace/db";
import { CreateUpdateBody, ListUpdatesQueryParams, OpenUpdateBody, AcknowledgeUpdateBody, SetUpdateVersionsBody } from "@workspace/api-zod";
import { checkQuestions, listVersions, toUpdateVersions, VERSION_LANGS } from "../lib/versions";
import { withLibraryDetails } from "../lib/library-items";
import { assertAnswerKeyAccess, assertCanSee, audienceFields, isRecipient, normalizeAudience, resolveRecipients } from "../lib/audience";
import { notifyNewItem, appOrigin } from "../lib/notify";
import { intParam, parseBody, getUserOr404, getStaff, logActivity, HttpError, deadlineFrom, assertSelf, assertSelfOrStaff } from "../lib/http";

const router: IRouter = Router();

type UpdateRow = typeof updatesTable.$inferSelect;

type LibItem = Awaited<ReturnType<typeof withLibraryDetails>>[number];

const shape = (req: Request, u: UpdateRow, lib: Map<number, LibItem>) => ({
  ...u,
  ...audienceFields(req, u),
  deadline: deadlineFrom(u.publishedAt),
  versions: listVersions(u.versions),
  // A Library item removed later shows as "removed" (item: null) under the title it had.
  attachments: u.attachments.map((a) => ({ itemId: a.itemId, title: lib.get(a.itemId)?.title ?? a.title, item: lib.get(a.itemId) ?? null })),
});

/** The attached Library items that still exist, with the signed-in person's acknowledgement. */
async function attachedItems(updates: UpdateRow[], meId: number) {
  const ids = [...new Set(updates.flatMap((u) => u.attachments.map((a) => a.itemId)))];
  if (!ids.length) return new Map<number, LibItem>();
  const rows = await db.select().from(libraryItemsTable).where(inArray(libraryItemsTable.id, ids));
  return new Map((await withLibraryDetails(rows, meId)).map((i) => [i.id, i]));
}

async function withStatus(req: Request, updates: UpdateRow[], userId?: number) {
  const lib = await attachedItems(updates, req.me!.id);
  if (!userId) return updates.map((u) => shape(req, u, lib));
  const receipts = await db.select().from(updateReceiptsTable).where(eq(updateReceiptsTable.userId, userId));
  const attempts = await db.select().from(quizAttemptsTable).where(eq(quizAttemptsTable.userId, userId));
  return updates.map((u) => {
    const r = receipts.find((x) => x.updateId === u.id);
    const mine = attempts.filter((a) => a.quizId === u.quizId).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    let userStatus: "new" | "opened" | "acknowledged" | "passed" | "failed" = "new";
    if (mine.some((a) => a.passed)) userStatus = "passed";
    else if (mine.length > 0) userStatus = "failed";
    else if (r?.acknowledgedAt) userStatus = "acknowledged";
    else if (r?.openedAt) userStatus = "opened";
    return {
      ...shape(req, u, lib),
      userStatus,
      openedAt: r?.openedAt ?? null,
      acknowledgedAt: r?.acknowledgedAt ?? null,
      bestScore: mine.length ? Math.max(...mine.map((a) => a.score)) : null,
    };
  });
}

async function getUpdateOr404(id: number, readerRole?: string) {
  const [u] = await db.select().from(updatesTable).where(eq(updatesTable.id, id));
  if (!u || (readerRole && !publishedForReader(u, readerRole))) throw new HttpError(404, "Update not found");
  return u;
}

router.get("/updates", async (req, res): Promise<void> => {
  const query = parseBody(ListUpdatesQueryParams, req.query);
  const updates = await db.select().from(updatesTable).orderBy(desc(updatesTable.publishedAt));
  if (query.userId) assertSelfOrStaff(req, query.userId);
  // An FO's list (or staff viewing one FO) shows only the updates sent to that FO.
  const forFo = query.userId ?? (req.me!.role === "fo" ? req.me!.id : undefined);
  res.json(await withStatus(req, updates.filter((u) => publishedForReader(u, req.me!.role) && (forFo == null || isRecipient(u, forFo))), query.userId));
});

router.post("/updates", async (req, res): Promise<void> => {
  const body = parseBody(CreateUpdateBody, req.body);
  const actor = await getStaff(req);
  checkQuestions(body.questions);
  const versions = toUpdateVersions(body.versions, body.questions);
  const wanted = [...new Set(body.libraryItemIds ?? [])];
  const found = wanted.length
    ? await db.select({ id: libraryItemsTable.id, title: libraryItemsTable.title }).from(libraryItemsTable).where(and(inArray(libraryItemsTable.id, wanted), isNull(libraryItemsTable.parentId), eq(libraryItemsTable.supervisorOnly, false)))
    : [];
  if (found.length !== wanted.length) throw new HttpError(400, "Some picked Library items no longer exist or are for supervisors only. Pick them again.");
  const attachments = wanted.map((id) => ({ itemId: id, title: found.find((f) => f.id === id)!.title }));
  const audience = normalizeAudience(body.audience);
  assertAnswerKeyAccess(actor.role, audience);
  const recipientIds = await resolveRecipients(audience);
  const [quiz] = await db
    .insert(quizzesTable)
    .values({ title: `${body.title.trim()} - Quiz`, kind: "update", passMark: body.passMark, allowRetake: body.allowRetake, questions: body.questions, versions: versions.quiz, audience, recipientIds })
    .returning();
  const [u] = await db
    .insert(updatesTable)
    .values({ title: body.title.trim(), description: body.description, body: body.body, contentType: body.contentType, contentUrl: body.contentUrl?.trim() || null, quizId: quiz.id, versions: versions.update, attachments, audience, recipientIds, publishedByName: actor.name })
    .returning();
  await logActivity(actor.name, "update_published", `Published update "${u.title}" to ${recipientIds ? `${recipientIds.length} FO${recipientIds.length === 1 ? "" : "s"}` : "all FOs"}`);
  if (!audience.supervisors) await notifyNewItem({ kind: "update", refId: u.id, title: u.title, appUrl: appOrigin(req), detail: u.description, recipientIds });
  res.status(201).json(shape(req, u, await attachedItems([u], actor.id)));
});

// Staff: the language versions with quiz answers, for editing.
router.get("/updates/:updateId/versions", async (req, res): Promise<void> => {
  const actor = await getStaff(req);
  const u = await getUpdateOr404(intParam(req, "updateId"));
  const [quiz] = await db.select().from(quizzesTable).where(eq(quizzesTable.id, u.quizId));
  assertAnswerKeyAccess(actor.role, u.audience, quiz?.audience ?? u.audience);
  res.json({
    questions: quiz?.questions ?? [],
    versions: VERSION_LANGS.filter((l) => u.versions[l] || quiz?.versions[l]).map((l) => ({
      language: l,
      title: u.versions[l]?.title ?? u.title,
      description: u.versions[l]?.description ?? "",
      body: u.versions[l]?.body ?? "",
      questions: quiz?.versions[l]?.questions ?? [],
    })),
  });
});

router.put("/updates/:updateId/versions", async (req, res): Promise<void> => {
  const actor = await getStaff(req);
  const u = await getUpdateOr404(intParam(req, "updateId"));
  const [quiz] = await db.select({ questions: quizzesTable.questions, audience: quizzesTable.audience }).from(quizzesTable).where(eq(quizzesTable.id, u.quizId));
  assertAnswerKeyAccess(actor.role, u.audience, quiz?.audience ?? u.audience);
  const body = parseBody(SetUpdateVersionsBody, req.body);
  const versions = toUpdateVersions(body.versions, quiz?.questions ?? []);
  const [saved] = await db.update(updatesTable).set({ versions: versions.update }).where(eq(updatesTable.id, u.id)).returning();
  await db.update(quizzesTable).set({ versions: versions.quiz }).where(eq(quizzesTable.id, u.quizId));
  await logActivity(actor.name, "update_versions", `Saved ${body.versions.length} language version${body.versions.length === 1 ? "" : "s"} of update "${u.title}"`);
  res.json(shape(req, saved, await attachedItems([saved], actor.id)));
});

router.get("/updates/stats", async (req, res): Promise<void> => {
  await getStaff(req);
  const updates = await db.select().from(updatesTable).orderBy(desc(updatesTable.publishedAt));
  const fos = await db.select().from(usersTable).where(eq(usersTable.role, "fo"));
  const receipts = await db.select().from(updateReceiptsTable);
  const attempts = await db.select().from(quizAttemptsTable);
  const now = Date.now();
  res.json(
    updates.map((u) => {
      const assignedIds = fos.filter((f) => isRecipient(u, f.id)).map((f) => f.id);
      const assigned = new Set(assignedIds);
      const rs = receipts.filter((r) => r.updateId === u.id && assigned.has(r.userId));
      const at = attempts.filter((a) => a.quizId === u.quizId && assigned.has(a.userId));
      const passedIds = new Set(at.filter((a) => a.passed).map((a) => a.userId));
      const failedIds = new Set(at.filter((a) => !a.passed && !passedIds.has(a.userId)).map((a) => a.userId));
      const overdue = deadlineFrom(u.publishedAt).getTime() < now ? assignedIds.filter((id) => !passedIds.has(id)).length : 0;
      return {
        updateId: u.id,
        title: u.title,
        publishedAt: u.publishedAt,
        assigned: assignedIds.length,
        opened: rs.filter((r) => r.openedAt).length,
        acknowledged: rs.filter((r) => r.acknowledgedAt).length,
        passed: passedIds.size,
        failed: failedIds.size,
        overdue,
      };
    }),
  );
});

router.get("/updates/:updateId/recipients", async (req, res): Promise<void> => {
  const actor = await getStaff(req);
  const u = await getUpdateOr404(intParam(req, "updateId"));
  const fos = (await db.select().from(usersTable).where(eq(usersTable.role, "fo"))).filter((f) => isRecipient(u, f.id));
  const receipts = await db.select().from(updateReceiptsTable).where(eq(updateReceiptsTable.updateId, u.id));
  const passed = new Set(
    u.quizId ? (await db.select().from(quizAttemptsTable).where(and(eq(quizAttemptsTable.quizId, u.quizId), eq(quizAttemptsTable.passed, true)))).map((a) => a.userId) : [],
  );
  const rcpt = new Map(receipts.map((r) => [r.userId, r]));
  res.json(
    fos
      .map((f) => {
        const r = rcpt.get(f.id);
        const status = passed.has(f.id) ? "passed" : r?.acknowledgedAt ? "acknowledged" : r?.openedAt ? "opened" : "not_opened";
        return { userId: f.id, name: f.name, city: f.city.trim() || "No city", status, lastActiveAt: f.lastActiveAt ?? f.lastSignInAt };
      })
      .sort((a, b) => a.city.localeCompare(b.city) || a.name.localeCompare(b.name)),
  );
});

router.get("/users/:userId/updates/:updateId", async (req, res): Promise<void> => {
  const userId = intParam(req, "userId");
  assertSelfOrStaff(req, userId);
  const u = await getUpdateOr404(intParam(req, "updateId"), req.me!.role);
  if (!isRecipient(u, userId)) throw new HttpError(404, "Update not found");
  const [r] = await withStatus(req, [u], userId);
  res.json(r);
});

router.post("/updates/:updateId/open", async (req, res): Promise<void> => {
  const u = await getUpdateOr404(intParam(req, "updateId"), req.me!.role);
  const body = parseBody(OpenUpdateBody, req.body);
  assertSelf(req, body.userId);
  assertCanSee(req, u, "Update");
  await getUserOr404(body.userId);
  await db
    .insert(updateReceiptsTable)
    .values({ updateId: u.id, userId: body.userId, openedAt: new Date() })
    .onConflictDoNothing();
  const [r] = await withStatus(req, [u], body.userId);
  res.json(r);
});

router.post("/updates/:updateId/acknowledge", async (req, res): Promise<void> => {
  const u = await getUpdateOr404(intParam(req, "updateId"), req.me!.role);
  const body = parseBody(AcknowledgeUpdateBody, req.body);
  assertSelf(req, body.userId);
  assertCanSee(req, u, "Update");
  const user = await getUserOr404(body.userId);
  const [rcpt] = await db.select().from(updateReceiptsTable).where(and(eq(updateReceiptsTable.updateId, u.id), eq(updateReceiptsTable.userId, user.id)));
  if (!rcpt?.openedAt) throw new HttpError(400, "Open the update before acknowledging it");
  if (!rcpt.acknowledgedAt) {
    await db.update(updateReceiptsTable).set({ acknowledgedAt: new Date() }).where(eq(updateReceiptsTable.id, rcpt.id));
    await logActivity(user.name, "update_acknowledged", `Acknowledged update "${u.title}"`);
  }
  const [r] = await withStatus(req, [u], user.id);
  res.json(r);
});

export default router;
