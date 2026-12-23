import { Router, type IRouter } from "express";
import { asc, eq, sql, and, ne, inArray } from "drizzle-orm";
import { db, usersTable, userPasswordsTable } from "@workspace/db";
import { CreateUserBody, CreateUsersBulkBody, UpdateUsersBulkBody, UpdateUserBody, SetUserStageBody, HoldUserBody, ReleaseUserBody, ResetUserPasswordBody } from "@workspace/api-zod";
import { endSessions, generatePassword, setPassword, tryEmailTempPassword } from "../lib/passwords";
import { appOrigin } from "../lib/notify";
import { logger } from "../lib/logger";
import { assignFoCodes } from "../lib/fo-codes";
import { normalizeCity } from "../lib/city";
import { getProgress } from "../lib/ojt";
import { intParam, parseBody, getUserOr404, getStaff, logActivity, HttpError, assertSelfOrStaff } from "../lib/http";

async function assertEmailFree(email: string, exceptId?: number) {
  const [taken] = await db
    .select({ id: usersTable.id, name: usersTable.name })
    .from(usersTable)
    .where(exceptId ? and(sql`lower(${usersTable.email}) = ${email}`, ne(usersTable.id, exceptId)) : sql`lower(${usersTable.email}) = ${email}`);
  if (taken) throw new HttpError(409, `${taken.name} already uses this email`);
}

const IC_ROLES = ["supervisor", "trainer"];
/** An FO's IC must be a supervisor or trainer. */
async function checkIc(icId: number | null | undefined) {
  if (icId == null) return null;
  const [ic] = await db.select().from(usersTable).where(eq(usersTable.id, icId));
  if (!ic || !IC_ROLES.includes(ic.role)) throw new HttpError(400, "The IC must be a supervisor or trainer");
  return ic.id;
}

async function adminCount() {
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(usersTable).where(eq(usersTable.role, "admin"));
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
  const actor = await getStaff(req, ["admin"]);
  const isFo = body.role === "fo";
  const email = body.email.trim().toLowerCase();
  await assertEmailFree(email);
  const icId = isFo ? await checkIc(body.icId) : null;
  const [added] = await db
    .insert(usersTable)
    .values({
      name: body.name.trim(),
      email,
      mobile: body.mobile?.trim() || null,
      city: normalizeCity(body.city),
      language: body.language,
      role: body.role,
      stage: isFo ? (body.stage ?? "ojt") : null,
      shadowingFoName: isFo ? body.shadowingFoName?.trim() || null : null,
      icId,
      productionMovedAt: isFo && body.stage === "production" ? new Date() : null,
      productionMovedByName: isFo && body.stage === "production" ? actor.name : null,
    })
    .returning();
  if (isFo) await assignFoCodes();
  const [u] = isFo ? await db.select().from(usersTable).where(eq(usersTable.id, added.id)) : [added];
  await logActivity(actor.name, "user_added", `Added ${u.name} (${u.role === "fo" ? `FO, ${u.stage === "production" ? "Production" : "OJT"}` : u.role}) in ${u.city}`);
  // Every new person gets a temporary password, shown to the admin once; they choose their own at first sign-in.
  const tempPassword = generatePassword();
  await setPassword(u.id, tempPassword, true);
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
        Object.assign(patch, { stage: "production", productionMovedAt: new Date(), productionMovedByName: actor.name });
        toProduction++;
      } else patch.stage = "ojt";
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
  const user = await getUserOr404(userId);
  const patch: Partial<typeof usersTable.$inferInsert> = {};
  if (body.name !== undefined) patch.name = body.name.trim();
  if (body.city !== undefined) patch.city = normalizeCity(body.city);
  if (body.mobile !== undefined) patch.mobile = body.mobile.trim() || null;
  if (body.language !== undefined) patch.language = body.language;
  if (body.shadowingFoName !== undefined) patch.shadowingFoName = body.shadowingFoName.trim() || null;
  if (body.icId !== undefined) patch.icId = await checkIc(body.icId);
  if (body.email !== undefined) {
    const email = body.email.trim().toLowerCase();
    await assertEmailFree(email, userId);
    patch.email = email;
  }
  if (body.role !== undefined && body.role !== user.role) {
    if (user.role === "admin" && (await adminCount()) <= 1) throw new HttpError(400, "There must always be at least one admin");
    patch.role = body.role;
    if (body.role === "fo") patch.stage = user.stage ?? "ojt";
    else Object.assign(patch, { stage: null, status: "active", holdReason: null, heldByName: null, heldAt: null, icId: null });
    // Someone who is no longer a supervisor or trainer can't stay an IC.
    if (!IC_ROLES.includes(body.role)) await db.update(usersTable).set({ icId: null }).where(eq(usersTable.icId, user.id));
  }
  let [u] = await db.update(usersTable).set(patch).where(eq(usersTable.id, userId)).returning();
  if (u.role === "fo" && !u.foCode) { await assignFoCodes(); [u] = await db.select().from(usersTable).where(eq(usersTable.id, userId)); }
  await logActivity(actor.name, "user_updated", patch.role ? `Changed ${u.name}'s role to ${u.role === "fo" ? "FO" : u.role}` : `Updated ${u.name}'s details`);
  res.json(u);
});

router.delete("/users/:userId", async (req, res): Promise<void> => {
  const userId = intParam(req, "userId");
  const actor = await getStaff(req, ["admin"]);
  const user = await getUserOr404(userId);
  if (user.id === actor.id) throw new HttpError(400, "You cannot remove yourself");
  if (user.role === "admin" && (await adminCount()) <= 1) throw new HttpError(400, "There must always be at least one admin");
  await db.delete(usersTable).where(eq(usersTable.id, userId));
  await logActivity(actor.name, "user_removed", `Removed ${user.name}${user.email ? ` (${user.email})` : ""}`);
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
  const user = await getUserOr404(userId);
  if (user.role !== "fo") throw new HttpError(400, "Only Field Officers have a stage");
  if (body.stage === user.stage) throw new HttpError(400, `${user.name} is already in ${body.stage === "production" ? "Production" : "OJT"}`);
  // Production only after OJT is finished: all five days approved and the final quiz passed. No one can skip this.
  if (body.stage === "production") {
    const p = await getProgress(userId);
    if (!p.ojtComplete) throw new HttpError(400, `${user.name} has ${p.approvedCount} of 5 OJT days approved. All five must be scored with an average of 90% or more, then the final quiz passed, before Production.`);
    if (!p.finalQuizUnlocked) throw new HttpError(400, `${user.name}'s OJT average is below 90%.`);
    if (!p.finalQuizPassed) throw new HttpError(400, `${user.name} has passed the five OJT days but has not passed the final quiz yet.`);
  }
  const [u] = await db
    .update(usersTable)
    .set(
      body.stage === "production"
        ? { stage: "production", productionMovedAt: new Date(), productionMovedByName: actor.name }
        : { stage: "ojt" },
    )
    .where(eq(usersTable.id, userId))
    .returning();
  await logActivity(actor.name, "stage_changed", `Moved ${u.name} to ${body.stage === "production" ? "Production" : "OJT"}`);
  res.json(u);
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
