import { Router, type IRouter, type Request, type Response } from "express";
import { loginHandler } from "../lib/login-gate";
import { checkLogin } from "../lib/login-limit";
import { setTimeout as delay } from "node:timers/promises";
import { loginMailReady } from "../lib/google";
import { logger } from "../lib/logger";
import { randomInt } from "node:crypto";
import { EmailLoginBody, EmailLoginResponse } from "@workspace/api-zod";
import { sendEmail, validEmail } from "../lib/email";
import { and, desc, gt, isNull, lte, sql, eq } from "drizzle-orm";
import { db, loginCodesTable as codes, usersTable, userPasswordsTable, activityTable, ojtAttendanceTable } from "@workspace/db";
import { clearSession, createSession, getSessionId, SESSION_COOKIE, SESSION_TTL } from "../lib/auth";
import { hashPassword, burnTime, checkNewPassword, endSessions, getPasswordHash, setPassword, verifyPassword } from "../lib/passwords";
import { logActivity } from "../lib/http";

const router: IRouter = Router();


const cookieOpts = (maxAge: number) => ({ httpOnly: true, secure: true, sameSite: "lax" as const, path: "/", maxAge });

function getSafeReturnTo(value: unknown): string {
  if (typeof value !== "string" || !value.startsWith("/") || value.startsWith("//") || /[\\\x00-\x1f\x7f]/.test(value)) return "/";
  return value;
}


router.get("/auth/me", (req: Request, res: Response) => {
  // Someone signed in with Google doesn't need to choose a password.
  const me = req.me ? { ...req.me, mustChangePassword: false } : req.me;
  res.json({ user: me ?? null });
});

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function readEmail(v: unknown) {
  return typeof v === "string" ? v.trim().toLowerCase() : "";
}

const WRONG = "That email or password is wrong. Check both and try again.";

// Only listed mailboxes receive mail. Keep requests open for the same window
// regardless of delivery, without relying on background work after the response.
async function deliverCode(email: string) {
  const pin = randomInt(10000000, 100000000).toString();
  const codeHash = await hashPassword(pin);
  await sendEmail({
    to: [email], subject: "Instawork Learn sign-in code",
    html: `<p>Your sign-in code is <strong>${pin}</strong>. It expires in 10 minutes.</p><p>Never share this code. If you didn't request it, ignore this email.</p>`,
  }, true);
  await db.transaction(async tx => {
    await tx.delete(codes).where(lte(codes.expiresAt, sql`now()`));
    await tx.insert(codes).values({ email, codeHash, expiresAt: sql`now() + interval '10 minutes'` });
  });
}

router.post("/auth/password-login", loginHandler(async (req, res) => {
  const email = readEmail(req.body?.email);
  const password = typeof req.body?.password === "string" ? req.body.password : "";
  if (email.length > 200 || !EMAIL_RE.test(email) || !password || password.length > 200) {
    res.status(400).json({ error: "Enter your email and password" });
    return;
  }
  const result = await checkLogin<typeof usersTable.$inferSelect | null>("password", req.ip ?? "unknown", email, async () => {
    const [person] = await db.select().from(usersTable).where(sql`lower(${usersTable.email}) = ${email}`);
    const [stored] = person ? await db.select().from(userPasswordsTable).where(eq(userPasswordsTable.userId, person.id)) : [];
    const ok = stored ? await verifyPassword(password, stored.hash) : (await burnTime(password), false);
    return { success: !!person && ok, value: ok ? person : null };
  });
  if (result.limited) {
    res.status(429).json({ error: result.minutes ? `Too many sign-in attempts. Wait ${result.minutes} minutes and try again.` : "Sign-in is busy. Please try again shortly." });
    return;
  }
  const person = result.value;
  if (!person) {
    res.status(401).json({ error: WRONG });
    return;
  }
  await startSession(res, person, "password");
  res.json({ user: { ...person } });
}));

router.post("/auth/email-login", loginHandler(async (req, res) => {
  const parsed = EmailLoginBody.safeParse(req.body);
  const email = parsed.success ? readEmail(parsed.data.email) : "";
  if (!parsed.success || email.length > 200 || !validEmail(email) || /[()\\:\x00-\x1f\x7f]/.test(email)) {
    res.status(400).json({ error: "Enter a valid email address" });
    return;
  }
  const ip = req.ip ?? "unknown";
  const { code } = parsed.data;
  if (code === undefined) {
    const quota = await checkLogin("send-code", ip, email, async () => {
      const [person] = await db.select({ id: usersTable.id }).from(usersTable).where(sql`lower(${usersTable.email}) = ${email}`);
      return { success: true, value: !!person };
    });
    if (quota.limited) {
      res.status(429).json({ error: quota.minutes ? "Too many code requests. Wait 10 minutes and try again." : "Sign-in is busy. Please try again shortly." });
      return;
    }
    if (!(await loginMailReady())) {
      res.status(503).json({ error: "Email sign-in is unavailable. Use Google sign-in or ask your admin to connect Gmail." });
      return;
    }
    const window = delay(4000);
    if (quota.value) {
      try {
        await deliverCode(email);
      } catch {
        logger.warn("Sign-in email delivery failed. Check Gmail and database availability.");
      }
    }
    await window;
    res.json(EmailLoginResponse.parse({ status: "code_sent" }));
    return;
  }

  const verificationWindow = delay(250);
  const result = await checkLogin("email", ip, email, async () => {
    const denied = { success: false, value: null };
    const [latest] = await db.select().from(codes).where(eq(codes.email, email))
      .orderBy(desc(codes.id)).limit(1);
    if (!/^\d{8}$/.test(code)) return denied;
    if (!latest || latest.usedAt || latest.attempts >= 5) {
      await burnTime(code);
      return denied;
    }
    const matches = await verifyPassword(code, latest.codeHash);
    const [updated] = await db.transaction(tx => tx.update(codes).set(matches ? { usedAt: sql`statement_timestamp()` } : { attempts: sql`${codes.attempts} + 1` })
      .where(and(eq(codes.id, latest.id), isNull(codes.usedAt), sql`${codes.attempts} < 5`, sql`${codes.id} = (select max(id) from login_codes where email = ${email})`, gt(codes.expiresAt, sql`statement_timestamp()`))).returning({ id: codes.id }));
    if (!updated || !matches) return denied;
    const [person] = await db.select().from(usersTable).where(sql`lower(${usersTable.email}) = ${email}`);
    return person ? { success: true, value: person } : denied;
  });
  if (result.limited) {
    res.status(429).json({ error: result.minutes ? `Too many failed tries. Wait ${result.minutes} minutes and try again.` : "Sign-in is busy. Please try again shortly." });
    return;
  }
  await verificationWindow;
  if (!result.value) {
    res.status(401).json({ error: "Couldn't sign in. Check your latest code and email, or ask your admin for access." });
    return;
  }
  await startSession(res, result.value, "code");
  res.json(EmailLoginResponse.parse({ status: "signed_in" }));
}));

export async function startSession(res: Response, person: typeof usersTable.$inferSelect, method: "password" | "code" | "google") {
  const sid = await db.transaction(async (tx) => {
    const now = new Date();
    const [current] = await tx.update(usersTable).set({ lastSignInAt: now, lastActiveAt: now })
      .where(and(eq(usersTable.id, person.id), sql`${usersTable.email} = ${person.email}`)).returning({ role: usersTable.role, stage: usersTable.stage });
    if (!current) throw new Error("Account no longer available");
    if (current.role === "fo" && current.stage === "ojt") {
      const day = now.toLocaleDateString("sv-SE", { timeZone: "Asia/Kolkata" });
      await tx.insert(ojtAttendanceTable).values({ userId: person.id, day, firstLoginAt: now }).onConflictDoNothing();
    }
    if (!person.lastSignInAt) await tx.insert(activityTable).values({ actorName: person.name, action: "first_sign_in", summary: `${person.name} signed in for the first time` });
    return createSession({ userId: person.id, method }, tx);
  });
  res.cookie(SESSION_COOKIE, sid, cookieOpts(SESSION_TTL));
}

// Choose a new password. Someone on a temporary password doesn't need the old one.
router.post("/auth/change-password", async (req: Request, res: Response) => {
  const me = req.me!;
  const next = checkNewPassword(req.body?.newPassword);
  const hash = await getPasswordHash(me.id);
  if (!me.mustChangePassword && hash) {
    const current = typeof req.body?.currentPassword === "string" ? req.body.currentPassword : "";
    if (!hash || !(await verifyPassword(current, hash))) {
      res.status(400).json({ error: "Your current password is wrong" });
      return;
    }
  }
  if (hash && (await verifyPassword(next, hash))) {
    res.status(400).json({ error: "Choose a password different from the one you were given" });
    return;
  }
  await setPassword(me.id, next, false);
  // Other devices signed in with the old password are signed out.
  await endSessions(me.id, getSessionId(req));
  await logActivity(me.name, "password_changed", `${me.name} set a new password`);
  res.json({ status: "ok" });
});

router.get("/logout", async (req: Request, res: Response) => {
  const returnTo = getSafeReturnTo(req.query.returnTo);
  await clearSession(res, getSessionId(req));
  res.redirect(returnTo);
});

export default router;
