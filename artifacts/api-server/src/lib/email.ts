import { canSendEmail, googleFetch } from "./google";
import { logger } from "./logger";

export type Email = { to: string[]; subject: string; html: string };


/** Encodes a header value so non-English characters (and dashes) survive. */
function encodeHeader(s: string) {
  return /^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s, "utf8").toString("base64")}?=`;
}

// Email header lines must stay under 998 characters, and Gmail caps recipients per message.
const BATCH = 90;
const VALID = /^[^@\s,;<>"]+@[^@\s,;<>"]+\.[A-Za-z]{2,}$/;

export const validEmail = (address: string) => VALID.test(address);

/**
 * Sends an email from the connected Gmail account.
 * Recipients go in Bcc so people don't see each other's addresses; large lists are sent in batches.
 */
export async function sendEmail(email: Email, requireDelivery = false): Promise<void> {
  const to = [...new Set(email.to.map((e) => e.trim()).filter(Boolean))];
  const bad = to.filter((e) => !VALID.test(e));
  if (bad.length) logger.warn({ skipped: bad.length, subject: email.subject }, "Skipped invalid email addresses");
  const good = to.filter((e) => VALID.test(e));
  if (requireDelivery && bad.length) throw new Error("Invalid recipient address");
  if (!good.length) return;
  // Emails are off until a Google account with Gmail is connected (user's choice, December 2026).
  if (!(await canSendEmail())) {
    if (requireDelivery) throw new Error("Connect Gmail to send notification emails");
    logger.info({ subject: email.subject, recipients: good.length }, "Email skipped: emails are off (no Gmail connected)");
    return;
  }
  let firstErr: unknown;
  let failed = 0;
  for (let i = 0; i < good.length; i += BATCH) {
    const chunk = good.slice(i, i + BATCH);
    try {
      await sendOne(chunk, email);
    } catch (err) {
      failed += chunk.length;
      firstErr ??= err;
    }
  }
  if (firstErr) {
    logger.error({ err: firstErr, subject: email.subject, recipients: good.length, failed }, "Gmail send failed");
    throw failed === good.length ? firstErr : new Error(`${failed} of ${good.length} recipients not emailed: ${(firstErr as Error).message}`);
  }
}

async function sendOne(bcc: string[], email: Email): Promise<void> {
  const mime = [
    // No To header: Gmail now rejects "To: undisclosed-recipients:;" with "Invalid To header" (December 2026).
    // Folded: one address per line so no header line gets too long.
    `Bcc: ${bcc.join(",\r\n ")}`,
    `Subject: ${encodeHeader(email.subject)}`,
    "MIME-Version: 1.0",
    'Content-Type: text/html; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
    "",
    Buffer.from(email.html, "utf8").toString("base64").replace(/.{76}/g, "$&\r\n"),
  ].join("\r\n");
  const raw = Buffer.from(mime, "utf8").toString("base64url");

  let lastErr: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await googleFetch("google-mail", "/gmail/v1/users/me/messages/send", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ raw }),
    });
    if (res.ok) return;
    const text = await res.text().catch(() => "");
    lastErr = new Error(`Gmail refused the email (${res.status}): ${text.slice(0, 200)}`);
    // Retry only on rate limits / temporary Google errors.
    if (res.status !== 429 && res.status < 500) break;
    await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
  }
  throw lastErr;
}
