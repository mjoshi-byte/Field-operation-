import { Router, type IRouter } from "express";
import { asc, eq, sql, and, ne, inArray } from "drizzle-orm";
import { db, usersTable, userPasswordsTable, activityTable, ojtAttemptsTable, ojtDayProgressTable, ojtEventsTable, quizAttemptsTable } from "@workspace/db";
import { CreateUserBody, CreateUsersBulkBody, UpdateUsersBulkBody, UpdateUserBody, SetUserStageBody, SetUserStageResponse, HoldUserBody, ReleaseUserBody, ResetUserPasswordBody } from "@workspace/api-zod";
import { endSessions, generatePassword, setPassword, tryEmailTempPassword } from "../lib/passwords";
import { appOrigin } from "../lib/notify";
import { logger } from "../lib/logger";
import { assignFoCodes } from "../lib/fo-codes";
import { normalizeCity } from "../lib/city";
import { buildDays, getChecklist, getFinalQuiz, currentFinalAttempt, quizUnlocked, scorecardOf, getProgress } from "../lib/ojt";
import { intParam, parseBody, getUserOr404, getStaff, logActivity, HttpError, assertSelfOrStaff } from "../lib/http";

async function assertEmailFree(email: string, exceptId?: number, conn: Tx | typeof db = db) {
  const [taken] = await conn
    .select({ id: usersTable.id, name: usersTable.name })
    .from(usersTable)
    .where(exceptId ? and(sql`lower(${usersTable.email}) = ${email}`, ne(usersTable.id, exceptId)) : sql`lower(${usersTable.email}) = ${email}`);
  if (taken) throw new HttpError(409, `${taken.name} already uses this email`);
}

const IC_ROLES = ["supervisor", "trainer"];
/** An FO's IC must be a supervisor or trainer. */
async function checkIc(icId: number | null | undefined, conn: Tx | typeof db = db) {
  if (icId == null) return null;
  const [ic] = await conn.select().from(usersTable).where(eq(usersTable.id, icId));
  if (!ic || !IC_ROLES.includes(ic.role)) throw new HttpError(400, "The IC must be a supervisor or trainer");
  return ic.id;
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

async function checkTrainer(tx: Tx, id: number | null | undefined, role: string, stage: string | null) {
  if (id === undefined) return;
  if (role !== "fo" || stage !== "ojt") throw new HttpError(400, "Only OJT Field Officers can have a trainer");
  if (id === null) return;
  if (id < 1 || id > 2147483647) throw new HttpError(400, "Invalid trainer ID");
  const [trainer] = await tx.select().from(usersTable).where(eq(usersTable.id, id)).for("share");
  if (trainer?.role !== "trainer" || trainer.status !== "active") throw new HttpError(400, "Choose an active trainer");
  return trainer;
}

// Serialize changes to admin membership before locking any individual target.
// The subsequent READ COMMITTED queries then see the previous writer's commit.
async function lockAdminMembership(tx: Tx) {
  await tx.execute(sql`select pg_advisory_xact_lock(740212)`);
}

async function adminCount(conn: Tx) {
  const [{ n }] = await conn.select({ n: sql<number>`count(*)::int` }).from(usersTable).where(eq(usersTable.role, "admin"));
  return n;
}

const router: IRouter = Router();

router.get("/users", async (req, res): Promise<void> => {
  await getStaff(req);
  const users = await db.select().from(usersTable).orderBy(asc(usersTable.name));
  const withPw = new Set((await db.select({ id: userPasswordsTable.userId }).from(userPasswordsTable)).map((r) => r.id));
  res.json(users.map((u) => ({ ...u, hasPassword: withPw.has(u.id) })));
});

router.post("/users", async (req, res): Promise<void> => {
  const body = parseBody(CreateUserBody, req.body);
  const isFo = body.role === "fo";
  const actor = await getStaff(req, isFo && body.trainerId === undefined ? ["admin", "trainer"] : ["admin"]);
  const email = body.email.trim().toLowerCase();
  await assertEmailFree(email);
  const icId = isFo ? await checkIc(body.icId) : null;
  const stage = isFo ? (body.stage ?? "ojt") : null;
  const added = await db.transaction(async tx => {
    const trainer = await checkTrainer(tx, body.trainerId, body.role, stage);
    const [added] = await tx
      .insert(usersTable)
      .values({
        name: body.name.trim(),
        email,
        mobile: body.mobile?.trim() || null,
        city: normalizeCity(body.city),
        language: body.language,
        role: body.role,
        stage,
        trainerId: body.trainerId,
        shadowingFoName: isFo ? body.shadowingFoName?.trim() || null : null,
        icId,
        productionMovedAt: isFo && body.stage === "production" ? new Date() : null,
        productionMovedByName: isFo && body.stage === "production" ? actor.name : null,
      })
      .returning();
    if (trainer) await tx.insert(activityTable).values({ actorName: actor.name, action: "user_updated",
      summary: `Assigned ${trainer.name} as OJT trainer for ${added.name}` });
    return added;
  });
  if (isFo) await assignFoCodes();
  const [u] = isFo ? await db.select().from(usersTable).where(eq(usersTable.id, added.id)) : [added];
  await logActivity(actor.name, "user_added", `Added ${u.name} (${u.role === "fo" ? `FO, ${u.stage === "production" ? "Production" : "OJT"}` : u.role}) in ${u.city}`);
  // Every new person gets a temporary password, shown to the admin once; they choose their own at first sign-in.
  const tempPassword = generatePassword();
  await setPassword(u.id, tempPassword, true);
  if (actor.role === "trainer") {
    res.status(201).json({ ...u, mustChangePassword: true, hasPassword: true, passwordEmailed: false });
    return;
  }
  const mail = body.sendPasswordEmail ? await tryEmailTempPassword(u, tempPassword, appOrigin(req), false) : { emailed: false, emailError: null };
  res.status(201).json({ ...u, mustChangePassword: true, hasPassword: true, tempPassword, passwordEmailed: mail.emailed, passwordEmailError: mail.emailError });
});

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Add many people at once. Each row is checked on its own; good rows are added, bad rows are reported back.
router.post("/users/bulk", async (req, res): Promise<void> => {
  const body = parseBody(CreateUsersBulkBody, req.body);
  const actor = await getStaff(req, ["admin"]);
  const existing = new Set(
    (await db.select({ email: usersTable.email }).from(usersTable)).map((r) => r.email?.toLowerCase()).filter(Boolean),
  );
  const ics = new Set(
    (await db.select({ id: usersTable.id, role: usersTable.role }).from(usersTable)).filter((u) => IC_ROLES.includes(u.role)).map((u) => u.id),
  );
  const seen = new Set<string>();
  const failed: { row: number; email: string; error: string }[] = [];
  const rows: (typeof usersTable.$inferInsert)[] = [];
  body.people.forEach((p, i) => {
    const row = i + 1;
    const email = p.email.trim().toLowerCase();
    const name = p.name.trim();
    const city = normalizeCity(p.city);
    const error = !name
      ? "Name is missing"
      : !email || !EMAIL_RE.test(email)
        ? "Email is missing or not valid"
        : !city
          ? "City is missing"
          : existing.has(email)
            ? "Someone already uses this email"
            : seen.has(email)
              ? "This email appears twice in the list"
              : p.role === "fo" && p.icId != null && !ics.has(p.icId)
                ? "The IC must be a supervisor or trainer"
                : null;
    if (error) {
      failed.push({ row, email: p.email, error });
      return;
    }
    seen.add(email);
    const isFo = p.role === "fo";
    rows.push({
      name,
      email,
      mobile: p.mobile?.trim() || null,
      city,
      language: p.language,
      role: p.role,
      stage: isFo ? (p.stage ?? "ojt") : null,
      shadowingFoName: isFo ? p.shadowingFoName?.trim() || null : null,
      icId: isFo ? (p.icId ?? null) : null,
      productionMovedAt: isFo && p.stage === "production" ? new Date() : null,
      productionMovedByName: isFo && p.stage === "production" ? actor.name : null,
    });
  });
  let inserted = rows.length ? await db.insert(usersTable).values(rows).returning() : [];
  if (inserted.some((u) => u.role === "fo")) {
    await assignFoCodes();
    const ids = new Set(inserted.map((u) => u.id));
    inserted = (await db.select().from(usersTable).where(inArray(usersTable.id, [...ids]))).sort((a, b) => a.id - b.id);
  }
  const created = [];
  for (const u of inserted) {
    const tempPassword = generatePassword();
    await setPassword(u.id, tempPassword, true);
    created.push({ ...u, mustChangePassword: true, hasPassword: true, tempPassword });
  }
  if (body.sendPasswordEmail && created.length) {
    // Sent one by one in the background so a long list doesn't hold up the page.
    const appUrl = appOrigin(req);
    void (async () => {
      let sent = 0;
      for (const u of created) if ((await tryEmailTempPassword(u, u.tempPassword, appUrl, false)).emailed) sent++;
      logger.info({ sent, total: created.length }, "Bulk temporary password emails done");
    })();
  }
  if (created.length) {
    const cities = [...new Set(created.map((u) => u.city))];
    await logActivity(
      actor.name,
      "user_added",
      `Added ${created.length} ${created.length === 1 ? "person" : "people"} (${created.filter((u) => u.role === "fo").length} FO) in ${cities.slice(0, 5).join(", ")}${cities.length > 5 ? "…" : ""}`,
    );
  }
  res.json({ created, failed });
});

// Change many existing people at once, found by email. Only the fields sent are changed; each row is checked
// and applied on its own with the same rules as editing one person (IC must be a supervisor/trainer, and
// Production only after OJT is finished). Rows that fail are reported back and leave the person unchanged.
router.post("/users/bulk-update", async (req, res): Promise<void> => {
  const body = parseBody(UpdateUsersBulkBody, req.body);
  const actor = await getStaff(req, ["admin"]);
  const all = await db.select().from(usersTable);
  const byEmail = new Map(all.filter((u) => u.email).map((u) => [u.email!.toLowerCase(), u]));
  const ics = new Set(all.filter((u) => IC_ROLES.includes(u.role)).map((u) => u.id));
  const seen = new Set<string>();
  const failed: { row: number; email: string; error: string }[] = [];
  const updated: (typeof usersTable.$inferSelect)[] = [];
  let toProduction = 0;
  for (const [i, p] of body.people.entries()) {
    const row = i + 1;
    const email = p.email.trim().toLowerCase();
    const fail = (error: string) => failed.push({ row, email: p.email, error });
    const user = byEmail.get(email);
    if (!user) { fail("No one on People uses this email"); continue; }
    if (seen.has(email)) { fail("This email appears twice in the list"); continue; }
    seen.add(email);
    const isFo = user.role === "fo";
    const patch: Partial<typeof usersTable.$inferInsert> = {};
    if (p.name !== undefined) {
      if (!p.name.trim()) { fail("Name can't be empty"); continue; }
      patch.name = p.name.trim();
    }
    if (p.city !== undefined) {
      if (!p.city.trim()) { fail("City can't be empty"); continue; }
      patch.city = normalizeCity(p.city);
    }
    if (p.mobile !== undefined) patch.mobile = p.mobile.trim() || null;
    if (p.language !== undefined) patch.language = p.language;
    if (p.icId !== undefined && p.icId !== user.icId) {
      if (!isFo) { fail("Only Field Officers have an IC"); continue; }
      if (p.icId !== null && (!ics.has(p.icId) || p.icId === user.id)) { fail("The IC must be a supervisor or trainer"); continue; }
      patch.icId = p.icId;
    }
    if (p.stage !== undefined && p.stage !== user.stage) {
      if (!isFo) { fail("Only Field Officers have a stage"); continue; }
      if (p.stage === "production") {
        const prog = await getProgress(user.id);
        if (!prog.ojtComplete) { fail(`${user.name} has ${prog.approvedCount} of 5 OJT days approved. All five must be scored with an average of 90% or more, then the final quiz passed, before Production.`); continue; }
        if (!prog.finalQuizUnlocked) { fail(`${user.name}'s OJT average is below 90%.`); continue; }
        if (!prog.finalQuizPassed) { fail(`${user.name} has passed the five OJT days but has not passed the final quiz yet.`); continue; }
        Object.assign(patch, { stage: "production", trainerId: null, productionMovedAt: new Date(), productionMovedByName: actor.name });
        toProduction++;
      } else { fail("Open the FO profile to choose resume or restart before returning to OJT."); continue; }
    }
    if (!Object.keys(patch).length) { fail("Nothing to change"); continue; }
    const [u] = await db.update(usersTable).set(patch).where(eq(usersTable.id, user.id)).returning();
    updated.push(u);
  }
  if (updated.length) {
    const names = updated.slice(0, 5).map((u) => u.name).join(", ");
    await logActivity(
      actor.name,
      "user_updated",
      `Updated ${updated.length} ${updated.length === 1 ? "person" : "people"} from a list (${names}${updated.length > 5 ? "…" : ""})${toProduction ? `; ${toProduction} moved to Production` : ""}`,
    );
  }
  res.json({ updated, failed });
});

router.get("/users/:userId", async (req, res): Promise<void> => {
  const userId = intParam(req, "userId");
  assertSelfOrStaff(req, userId);
  res.json(await getUserOr404(userId));
});

router.patch("/users/:userId", async (req, res): Promise<void> => {
  const userId = intParam(req, "userId");
  const body = parseBody(UpdateUserBody, req.body);
  const actor = await getStaff(req, ["admin"]);
  const saved = await db.transaction(async tx => {
    if (body.role !== undefined) await lockAdminMembership(tx);
    const [user] = await tx.select().from(usersTable).where(eq(usersTable.id, userId)).for("update");
    if (!user) throw new HttpError(404, "Person not found");
    const patch: Partial<typeof usersTable.$inferInsert> = {};
    if (body.name !== undefined) patch.name = body.name.trim();
    if (body.city !== undefined) patch.city = normalizeCity(body.city);
    if (body.mobile !== undefined) patch.mobile = body.mobile.trim() || null;
    if (body.language !== undefined) patch.language = body.language;
    if (body.shadowingFoName !== undefined) patch.shadowingFoName = body.shadowingFoName.trim() || null;
    if (body.icId !== undefined) patch.icId = await checkIc(body.icId, tx);
    if (body.email !== undefined) {
      const email = body.email.trim().toLowerCase();
      await assertEmailFree(email, userId, tx);
      patch.email = email;
    }
    if (body.role !== undefined && body.role !== user.role) {
      if (user.role === "admin" && (await adminCount(tx)) <= 1) throw new HttpError(400, "There must always be at least one admin");
      patch.role = body.role;
      if (body.role === "fo") patch.stage = user.stage ?? "ojt";
      else Object.assign(patch, { stage: null, status: "active", holdReason: null, heldByName: null, heldAt: null, icId: null, trainerId: null });
      if (!IC_ROLES.includes(body.role)) await tx.update(usersTable).set({ icId: null }).where(eq(usersTable.icId, user.id));
      if (user.role === "trainer") await tx.update(usersTable).set({ trainerId: null }).where(eq(usersTable.trainerId, user.id));
    }
    if (body.trainerId === userId) throw new HttpError(400, "Choose another person as trainer");
    const trainer = await checkTrainer(tx, body.trainerId, patch.role ?? user.role, patch.stage === undefined ? user.stage : patch.stage);
    if (body.trainerId !== undefined) patch.trainerId = body.trainerId;
    if (!Object.keys(patch).length) throw new HttpError(400, "Nothing to change");
    const [u] = await tx.update(usersTable).set(patch).where(eq(usersTable.id, userId)).returning();
    let summary = patch.role ? `Changed ${u.name}'s role to ${u.role === "fo" ? "FO" : u.role}` : `Updated ${u.name}'s details`;
    if (user.trainerId !== u.trainerId) {
      const [previous] = user.trainerId ? await tx.select().from(usersTable).where(eq(usersTable.id, user.trainerId)) : [];
      summary += `; OJT trainer: ${previous?.name ?? "Unassigned"} → ${trainer?.name ?? "Unassigned"}`;
    }
    await tx.insert(activityTable).values({ actorName: actor.name, action: "user_updated", summary });
    return u;
  });
  let u = saved;
  if (u.role === "fo" && !u.foCode) { await assignFoCodes(); [u] = await db.select().from(usersTable).where(eq(usersTable.id, userId)); }
  res.json(u);
});

router.delete("/users/:userId", async (req, res): Promise<void> => {
  const userId = intParam(req, "userId");
  const actor = await getStaff(req, ["admin"]);
  if (userId === actor.id) throw new HttpError(400, "You cannot remove yourself");
  await db.transaction(async tx => {
    await lockAdminMembership(tx);
    const [user] = await tx.select().from(usersTable).where(eq(usersTable.id, userId)).for("update");
    if (!user) throw new HttpError(404, "Person not found");
    if (user.role === "admin" && (await adminCount(tx)) <= 1) throw new HttpError(400, "There must always be at least one admin");
    await tx.delete(usersTable).where(eq(usersTable.id, userId));
    await tx.insert(activityTable).values({
      actorName: actor.name, action: "user_removed",
      summary: `Removed ${user.name}${user.email ? ` (${user.email})` : ""}`,
    });
  });
  res.json({ status: "ok" });
});

// Admin: a new temporary password. The person is signed out everywhere and must choose their own at next sign-in.
router.post("/users/:userId/reset-password", async (req, res): Promise<void> => {
  const userId = intParam(req, "userId");
  const body = parseBody(ResetUserPasswordBody, req.body);
  const actor = await getStaff(req, ["admin"]);
  const user = await getUserOr404(userId);
  const password = generatePassword();
  await setPassword(user.id, password, true);
  if (user.id !== actor.id) await endSessions(user.id);
  else await endSessions(user.id, req.cookies?.sid);
  await logActivity(actor.name, "password_reset", `Gave ${user.name} a new temporary password`);
  const mail = body.sendEmail ? await tryEmailTempPassword(user, password, appOrigin(req), true) : { emailed: false, emailError: null };
  res.json({ password, ...mail });
});

router.post("/users/:userId/stage", async (req, res): Promise<void> => {
  const userId = intParam(req, "userId");
  const body = parseBody(SetUserStageBody, req.body);
  const actor = await getStaff(req);
  const returning = body.stage === "ojt";
  if ((returning || body.adminOverride) && actor.role !== "admin") {
    throw new HttpError(403, "Only admins can override Production requirements or return an FO to OJT.");
  }
  if (returning && (!body.returnMode || body.adminOverride)) throw new HttpError(400, "Choose resume or restart for OJT.");
  if (!returning && body.returnMode) throw new HttpError(400, "Return options apply only to OJT.");
  const restart = body.returnMode === "restart";
  const checklist = restart || (!returning && !body.adminOverride) ? await getChecklist() : [];
  const quiz = !returning && !body.adminOverride ? await getFinalQuiz() : null;
  const updated = await db.transaction(async tx => {
    const [user] = await tx.select().from(usersTable).where(eq(usersTable.id, userId)).for("update");
    if (!user) throw new HttpError(404, "Field Officer not found");
    if (user.role !== "fo") throw new HttpError(400, "Only Field Officers have a stage");
    if (user.stage === body.stage) throw new HttpError(409, "This FO is already in that stage. Refresh the profile.");
    if (!returning && !body.adminOverride) {
      const rows = await tx.select().from(ojtDayProgressTable).where(eq(ojtDayProgressTable.userId, userId));
      const passed = quiz && await tx.select({ id: quizAttemptsTable.id }).from(quizAttemptsTable).where(and(
        eq(quizAttemptsTable.userId, userId), eq(quizAttemptsTable.quizId, quiz.id),
        eq(quizAttemptsTable.passed, true), currentFinalAttempt(),
      )).limit(1);
      if (!quizUnlocked(buildDays(rows, checklist)) || !passed?.length) {
        throw new HttpError(400, "Pass OJT and the final quiz first, or ask an admin to confirm an override.");
      }
    }
    if (restart) {
      // Archive the exact rows removed, including partial checklists, in the same transaction.
      const rows = await tx.delete(ojtDayProgressTable).where(eq(ojtDayProgressTable.userId, userId)).returning();
      const days = buildDays(rows, checklist);
      const [prior] = await tx.select({ last: sql<number>`coalesce(max(${ojtAttemptsTable.attemptNumber}), 0)` })
        .from(ojtAttemptsTable).where(eq(ojtAttemptsTable.userId, userId));
      await tx.insert(ojtAttemptsTable).values({
        userId, attemptNumber: prior.last + 1, result: "admin_restart",
        averagePercent: scorecardOf(days).averagePercent ?? 0,
        days: days.map(({ dayNumber, title, percent }) => ({ dayNumber, title, percent, snapshot: rows.find(r => r.dayNumber === dayNumber) })),
      });
      await tx.insert(ojtEventsTable).values({ userId, dayNumber: 1, action: "restarted", actorName: actor.name,
        comment: "Admin returned this FO from Production and restarted OJT from Day 1." });
    }
    const [result] = await tx.update(usersTable).set(returning
      ? { stage: "ojt", productionMovedAt: null, productionMovedByName: null, ...(restart ? { ojtCompletedAt: null } : {}) }
      : { stage: "production", trainerId: null, productionMovedAt: new Date(), productionMovedByName: actor.name }
    ).where(eq(usersTable.id, userId)).returning();
    const destination = returning ? (restart ? "OJT (restarted from Day 1)" : "OJT (resumed progress)")
      : body.adminOverride ? "Production (admin override)" : "Production";
    await tx.insert(activityTable).values({ actorName: actor.name, action: "stage_changed", summary: `Moved ${user.name} to ${destination}` });
    return SetUserStageResponse.parse(result);
  });
  req.log.info({ userId, actorId: actor.id, stage: body.stage, returnMode: body.returnMode, override: !!body.adminOverride }, "FO stage changed");
  res.json(updated);
});

router.post("/users/:userId/hold", async (req, res): Promise<void> => {
  const userId = intParam(req, "userId");
  const body = parseBody(HoldUserBody, req.body);
  const actor = await getStaff(req);
  const user = await getUserOr404(userId);
  if (user.role !== "fo") throw new HttpError(400, "Only Field Officers can be put on hold");
  const [u] = await db
    .update(usersTable)
    .set({ status: "on_hold", holdReason: body.reason.trim(), heldByName: actor.name, heldAt: new Date() })
    .where(eq(usersTable.id, userId))
    .returning();
  await logActivity(actor.name, "hold", `Put ${u.name} on hold: ${body.reason.trim()}`);
  res.json(u);
});

router.post("/users/:userId/release", async (req, res): Promise<void> => {
  const userId = intParam(req, "userId");
  const body = parseBody(ReleaseUserBody, req.body);
  const actor = await getStaff(req);
  await getUserOr404(userId);
  const [u] = await db
    .update(usersTable)
    .set({ status: "active", holdReason: null, heldByName: null, heldAt: null })
    .where(eq(usersTable.id, userId))
    .returning();
  await logActivity(actor.name, "release", `Released ${u.name} back to active`);
  res.json(u);
});

export default router;
