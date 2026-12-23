import { Router, type IRouter, type Request, type Response } from "express";
import crypto from "crypto";
import { sql, eq, and, gte, isNull, desc } from "drizzle-orm";
import { db, usersTable, loginCodesTable } from "@workspace/db";
import { sendEmail } from "../lib/email";
import { clearSession, createSession, getSessionId, SESSION_COOKIE, SESSION_TTL } from "../lib/auth";
import { burnTime, checkNewPassword, endSessions, getPasswordHash, setPassword, verifyPassword } from "../lib/passwords";
import { logActivity } from "../lib/http";

const router: IRouter = Router();


const cookieOpts = (maxAge: number) => ({ httpOnly: true, secure: true, sameSite: "lax" as const, path: "/", maxAge });

function getSafeReturnTo(value: unknown): string {
  if (typeof value !== "string" || !value.startsWith("/") || value.startsWith("//")) return "/";
  return value;
}


router.get("/auth/me", (req: Request, res: Response) => {
  // Someone signed in with Google doesn't need to choose a password.
  // Nobody is asked to choose a password any more (email-only sign-in, December 2026).
  const me = req.me ? { ...req.me, mustChangePassword: false } : req.me;
  res.json({ user: me ?? null });
});

// ---- Email code sign-in: works for anyone on the People list, no outside account needed ----

const CODE_TTL_MS = 10 * 60 * 1000;
const RESEND_GAP_MS = 60 * 1000;
const MAX_CODES_PER_HOUR = 5;
const MAX_ATTEMPTS = 5;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function hashCode(email: string, code: string) {
  return crypto.createHmac("sha256", process.env.SESSION_SECRET ?? "").update(`${email}:${code}`).digest("hex");
}

function readEmail(v: unknown) {
  return typeof v === "string" ? v.trim().toLowerCase() : "";
}

router.post("/auth/email-code", async (req: Request, res: Response) => {
  const email = readEmail(req.body?.email);
  if (!EMAIL_RE.test(email) || email.length > 200) {
    res.status(400).json({ error: "Enter a valid email address" });
    return;
  }
  const sent = { status: "sent", message: "A 6-digit code is on its way. It works for 10 minutes." };
  const [person] = await db.select({ id: usersTable.id, name: usersTable.name, role: usersTable.role }).from(usersTable).where(sql`lower(${usersTable.email}) = ${email}`);
  if (person?.role === "qa") {
    // QA people never get emails. **Why:** the user asked for this.
    res.status(403).json({ error: "Codes by email aren't available for QA. Sign in with your password, or ask your admin for a new one." });
    return;
  }
  if (!person) {
    req.log.info("Email code requested for an email not on the people list");
    res.status(403).json({ error: "This email isn't on the list. Ask your admin to add you on the People page, then try again." });
    return;
  }
  const recent = await db
    .select()
    .from(loginCodesTable)
    .where(and(eq(loginCodesTable.email, email), gte(loginCodesTable.createdAt, new Date(Date.now() - 60 * 60 * 1000))))
    .orderBy(desc(loginCodesTable.createdAt));
  if (recent[0] && Date.now() - recent[0].createdAt.getTime() < RESEND_GAP_MS) {
    res.status(429).json({ error: "A code was just sent. Wait a minute before asking for another." });
    return;
  }
  if (recent.length >= MAX_CODES_PER_HOUR) {
    res.status(429).json({ error: "Too many codes asked for. Try again in an hour." });
    return;
  }
  const code = crypto.randomInt(0, 1_000_000).toString().padStart(6, "0");
  // Older unused codes stop working once a new one is sent.
  await db.update(loginCodesTable).set({ usedAt: new Date() }).where(and(eq(loginCodesTable.email, email), isNull(loginCodesTable.usedAt)));
  await db.insert(loginCodesTable).values({ email, codeHash: hashCode(email, code), expiresAt: new Date(Date.now() + CODE_TTL_MS) });
  try {
    await sendEmail({
      to: [email],
      subject: `${code} is your FO Training sign-in code`,
      html: `<div style="font-family:Arial,sans-serif;font-size:16px;color:#111">
        <p>Hi ${person.name.replace(/[<>&"]/g, "")},</p>
        <p>Your sign-in code for FO Training &amp; OJT is:</p>
        <p style="font-size:32px;font-weight:bold;letter-spacing:6px;margin:16px 0">${code}</p>
        <p>It works for 10 minutes. If you didn't ask for it, you can ignore this email.</p></div>`,
    });
  } catch {
    res.status(502).json({ error: "We couldn't send the email right now. Please try again in a minute." });
    return;
  }
  res.json(sent);
});

// Email + password sign-in. Limited per device (20 tries / 10 min) and per email (10 wrong passwords / 15 min).
const ipTries = new Map<string, number[]>();
const emailFails = new Map<string, number[]>();
const recent = (m: Map<string, number[]>, k: string, windowMs: number) => (m.get(k) ?? []).filter((t) => Date.now() - t < windowMs);
const WRONG = "That email or password is wrong. Check both and try again.";

router.post("/auth/password-login", async (req: Request, res: Response) => {
  const ip = req.ip ?? "unknown";
  const tries = recent(ipTries, ip, 10 * 60 * 1000);
  if (tries.length >= 20) {
    res.status(429).json({ error: "Too many tries. Wait 10 minutes and try again." });
    return;
  }
  tries.push(Date.now());
  ipTries.set(ip, tries);
  const email = readEmail(req.body?.email);
  const password = typeof req.body?.password === "string" ? req.body.password : "";
  if (!EMAIL_RE.test(email) || email.length > 200 || !password || password.length > 200) {
    res.status(400).json({ error: "Enter your email and password" });
    return;
  }
  const fails = recent(emailFails, email, 15 * 60 * 1000);
  if (fails.length >= 10) {
    res.status(429).json({ error: "Too many wrong passwords for this email. Wait 15 minutes, or ask your admin to reset it." });
    return;
  }
  const [person] = await db.select().from(usersTable).where(sql`lower(${usersTable.email}) = ${email}`);
  const hash = person ? await getPasswordHash(person.id) : null;
  if (person && !hash) {
    res.status(400).json({ error: "You don't have a password yet. Ask your admin for one, or use \"Get a code by email\" below.", code: "no_password" });
    return;
  }
  const ok = hash ? await verifyPassword(password, hash) : (await burnTime(password), false);
  if (!person || !ok) {
    fails.push(Date.now());
    emailFails.set(email, fails);
    res.status(401).json({ error: WRONG });
    return;
  }
  emailFails.delete(email);
  await startSession(res, person, "password");
  res.json({ user: { ...person } });
});

/**
 * Email-only sign-in: anyone on the People list (every role, admins too) gets in by typing their email.
 * No code, no password, no email sent. **Why:** the user chose this (December 2026) after sign-in emails stopped
 * working; they accepted that anyone who knows an email on the list can sign in as that person.
 */
router.post("/auth/email-login", async (req: Request, res: Response) => {
  const ip = req.ip ?? "unknown";
  const tries = recent(ipTries, ip, 10 * 60 * 1000);
  if (tries.length >= 20) {
    res.status(429).json({ error: "Too many tries. Wait 10 minutes and try again." });
    return;
  }
  tries.push(Date.now());
  ipTries.set(ip, tries);
  const email = readEmail(req.body?.email);
  if (!EMAIL_RE.test(email) || email.length > 200) {
    res.status(400).json({ error: "Enter a valid email address" });
    return;
  }
  const [person] = await db.select().from(usersTable).where(sql`lower(${usersTable.email}) = ${email}`);
  if (!person) {
    res.status(403).json({ error: "This email isn't on the list. Ask your admin to add you on the People page, then try again." });
    return;
  }
  await startSession(res, person, "email");
  res.json({ user: { ...person, mustChangePassword: false } });
});

export async function startSession(res: Response, person: typeof usersTable.$inferSelect, method: "password" | "code" | "email" | "google") {
  const first = !person.lastSignInAt;
  await db.update(usersTable).set({ lastSignInAt: new Date(), lastActiveAt: new Date() }).where(eq(usersTable.id, person.id));
  if (first) await logActivity(person.name, "first_sign_in", `${person.name} signed in for the first time`);
  const sid = await createSession({ userId: person.id, method });
  res.cookie(SESSION_COOKIE, sid, cookieOpts(SESSION_TTL));
}

// Choose a new password. Someone on a temporary password (or signed in by email code) doesn't need the old one.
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

router.post("/auth/email-code/verify", async (req: Request, res: Response) => {
  const email = readEmail(req.body?.email);
  const code = typeof req.body?.code === "string" ? req.body.code.replace(/\D/g, "") : "";
  const wrong = () => res.status(400).json({ error: "That code is wrong or has expired. Check the email or ask for a new code." });
  if (!email || code.length !== 6) {
    wrong();
    return;
  }
  const [row] = await db
    .select()
    .from(loginCodesTable)
    .where(and(eq(loginCodesTable.email, email), isNull(loginCodesTable.usedAt)))
    .orderBy(desc(loginCodesTable.createdAt))
    .limit(1);
  if (!row || row.expiresAt < new Date() || row.attempts >= MAX_ATTEMPTS) {
    wrong();
    return;
  }
  const ok = crypto.timingSafeEqual(Buffer.from(row.codeHash), Buffer.from(hashCode(email, code)));
  if (!ok) {
    const attempts = row.attempts + 1;
    await db.update(loginCodesTable).set({ attempts, usedAt: attempts >= MAX_ATTEMPTS ? new Date() : null }).where(eq(loginCodesTable.id, row.id));
    if (attempts >= MAX_ATTEMPTS) res.status(400).json({ error: "Too many wrong tries. Ask for a new code." });
    else wrong();
    return;
  }
  await db.update(loginCodesTable).set({ usedAt: new Date() }).where(eq(loginCodesTable.id, row.id));
  const [person] = await db.select().from(usersTable).where(sql`lower(${usersTable.email}) = ${email}`);
  if (!person) {
    wrong();
    return;
  }
  // A code proves they own the email; they then choose a (new) password before using the app.
  await db.update(usersTable).set({ mustChangePassword: true }).where(eq(usersTable.id, person.id));
  await startSession(res, person, "code");
  res.json({ user: { ...person, mustChangePassword: true } });
});

router.get("/logout", async (req: Request, res: Response) => {
  const returnTo = getSafeReturnTo(req.query.returnTo);
  await clearSession(res, getSessionId(req));
  res.redirect(returnTo);
});

export default router;
