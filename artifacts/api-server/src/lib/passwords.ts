import crypto from "crypto";
import { promisify } from "util";
import { and, eq, ne, sql } from "drizzle-orm";
import { db, sessionsTable, userPasswordsTable, usersTable, type UserRow } from "@workspace/db";
import { sendEmail } from "./email";
import { HttpError } from "./http";
import { logger } from "./logger";

const scrypt = promisify(crypto.scrypt) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>;
const KEY_LEN = 64;
export const MIN_PASSWORD = 8;

/** scrypt with a random salt; stored as "scrypt$<salt b64>$<hash b64>". */
export async function hashPassword(pw: string): Promise<string> {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(pw, salt, KEY_LEN);
  return `scrypt$${salt.toString("base64")}$${key.toString("base64")}`;
}

export async function verifyPassword(pw: string, stored: string): Promise<boolean> {
  const [algo, salt, hash] = stored.split("$");
  if (algo !== "scrypt" || !salt || !hash) return false;
  const want = Buffer.from(hash, "base64");
  const got = await scrypt(pw, Buffer.from(salt, "base64"), want.length);
  return crypto.timingSafeEqual(want, got);
}

/** Dummy hash so a wrong email takes as long as a wrong password. */
let dummy: Promise<string> | null = null;
export async function burnTime(pw: string) {
  dummy ??= hashPassword("not-a-real-password");
  await verifyPassword(pw, await dummy);
}

// No look-alike characters (0/O, 1/l/I) so it can be read out or typed from a phone.
const ALPHA = "abcdefghjkmnpqrstuvwxyz";
const DIGITS = "23456789";
/** A temporary password like "kmrt-4829-vbha": easy to type, about 50 bits of randomness. */
export function generatePassword(): string {
  const pick = (set: string, n: number) => Array.from({ length: n }, () => set[crypto.randomInt(set.length)]).join("");
  return `${pick(ALPHA, 4)}-${pick(DIGITS, 4)}-${pick(ALPHA, 4)}`;
}

export function checkNewPassword(pw: unknown): string {
  if (typeof pw !== "string" || pw.length < MIN_PASSWORD) throw new HttpError(400, `Use at least ${MIN_PASSWORD} characters`);
  if (pw.length > 200) throw new HttpError(400, "That password is too long");
  return pw;
}

export async function getPasswordHash(userId: number): Promise<string | null> {
  const [row] = await db.select().from(userPasswordsTable).where(eq(userPasswordsTable.userId, userId));
  return row?.hash ?? null;
}

/** Saves a password. mustChange=true for admin-given temporary passwords. */
export async function setPassword(userId: number, pw: string, mustChange: boolean) {
  const hash = await hashPassword(pw);
  await db
    .insert(userPasswordsTable)
    .values({ userId, hash })
    .onConflictDoUpdate({ target: userPasswordsTable.userId, set: { hash, updatedAt: new Date() } });
  await db.update(usersTable).set({ mustChangePassword: mustChange }).where(eq(usersTable.id, userId));
}

/** Signs the person out everywhere (except, optionally, the current session). */
export async function endSessions(userId: number, keepSid?: string) {
  const mine = sql`(${sessionsTable.sess}->>'userId')::int = ${userId}`;
  await db.delete(sessionsTable).where(keepSid ? and(mine, ne(sessionsTable.sid, keepSid)) : mine);
}

function esc(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

/** Emails a person their temporary password. Throws if sending fails. */
export async function emailTempPassword(person: Pick<UserRow, "name" | "email">, password: string, appUrl: string, isReset: boolean) {
  if (!person.email) throw new Error("This person has no email");
  await sendEmail({
    to: [person.email],
    subject: isReset ? "Your new FO Training password" : "Your FO Training sign-in details",
    html: `<div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;color:#1c2135">
  <div style="background:#294eb2;color:#ffffff;padding:16px 20px;border-radius:10px 10px 0 0;font-weight:bold;font-size:18px">FO Training &amp; OJT</div>
  <div style="border:2px solid #294eb2;border-top:0;padding:20px;border-radius:0 0 10px 10px">
    <p style="font-size:16px">Hi ${esc(person.name)},</p>
    <p>${isReset ? "Your admin has given you a new temporary password." : "You have been added to FO Training &amp; OJT."} Sign in with:</p>
    <p style="margin:4px 0">Email: <b>${esc(person.email)}</b></p>
    <p style="margin:4px 0">Temporary password: <b style="font-family:monospace;font-size:20px;letter-spacing:1px">${esc(password)}</b></p>
    <p>You will be asked to choose your own password when you sign in.</p>
    <p style="margin:24px 0"><a href="${esc(appUrl)}" style="background:#294eb2;color:#ffffff;padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:bold">Sign in</a></p>
  </div></div>`,
  });
}

/** Tries to email the temporary password; reports the result instead of failing the request. */
export async function tryEmailTempPassword(person: Pick<UserRow, "name" | "email" | "role">, password: string, appUrl: string, isReset: boolean) {
  // QA people never get emails. **Why:** the user asked for this.
  if (person.role === "qa") return { emailed: false, emailError: null };
  try {
    await emailTempPassword(person, password, appUrl, isReset);
    return { emailed: true, emailError: null };
  } catch (err) {
    logger.warn({ err }, "Temporary password email failed");
    return { emailed: false, emailError: "The email could not be sent. Share the password with them another way." };
  }
}

/**
 * People added before passwords existed (or without one for any reason) must choose one.
 * Run at startup: anyone still signed in is asked to choose a password; others sign in with an email code first.
 */
export async function flagPeopleWithoutPassword() {
  const rows = await db.execute(
    sql`UPDATE users SET must_change_password = true WHERE must_change_password = false AND id NOT IN (SELECT user_id FROM user_passwords) RETURNING id`,
  );
  if (rows.rowCount) logger.info({ count: rows.rowCount }, "People without a password will be asked to choose one");
}
