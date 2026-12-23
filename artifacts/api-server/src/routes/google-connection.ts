import { Router, type IRouter } from "express";
import { eq } from "drizzle-orm";
import { db, googleConnectionTable } from "@workspace/db";
import { getStaff, HttpError } from "../lib/http";
import { canSendEmail, forgetToken, getConnection, googleFetch, googleKeys, integrationEmail, isGoogleOwner, serviceAccount } from "../lib/google";
import { sendEmail } from "../lib/email";
import { setupRigFolders } from "../lib/rig-media";

/** Status, test and disconnect for the Google account the app uses (admins; viewers can look). */
const router: IRouter = Router();

async function status() {
  const c = await getConnection();
  const viaIntegration = c ? null : await integrationEmail();
  return {
    keysSet: !!googleKeys() || !!viaIntegration,
    connected: !!c || !!viaIntegration,
    email: c?.email ?? viaIntegration,
    connectedAt: c?.connectedAt.toISOString() ?? null,
    connectedByName: c?.connectedByName ?? null,
    lastError: c?.lastError ?? null,
    robotEmail: serviceAccount()?.client_email ?? null,
  };
}

/** Admins only, and only the Google owner(s). */
async function owner(req: Parameters<typeof getStaff>[0]) {
  const me = await getStaff(req, ["admin"]);
  if (!isGoogleOwner(me.email)) throw new HttpError(403, "Only the app owner can see the Google connection");
  return me;
}

router.get("/google-connection", async (req, res) => {
  await owner(req);
  res.json(await status());
});

router.delete("/google-connection", async (req, res) => {
  await owner(req);
  await db.delete(googleConnectionTable).where(eq(googleConnectionTable.id, 1));
  forgetToken();
  res.json(await status());
});

const short = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 300);

router.post("/google-connection/test", async (req, res) => {
  const me = await owner(req);
  const check = async (fn: () => Promise<string>) => {
    try {
      return { ok: true, message: await fn() };
    } catch (e) {
      return { ok: false, message: short(e) };
    }
  };
  const gmail = await check(async () => {
    if (!(await canSendEmail())) throw new Error("Emails are off (no Google account connected for Gmail)");
    if (!me.email) throw new Error("Your profile has no email address");
    await sendEmail({ to: [me.email], subject: "Test email from Instawork Learn", html: "<p>Emails from Instawork Learn are working.</p>" });
    return `Test email sent to ${me.email}`;
  });
  // Finds or makes the rig media folders and Sheet in the connected account first.
  let t: Awaited<ReturnType<typeof setupRigFolders>> | null = null;
  const setupErr = await setupRigFolders().then((x) => { t = x; return null; }, (e: unknown) => short(e));
  const drive = await check(async () => {
    if (!t) throw new Error(setupErr ?? "Could not set up the Drive folders");
    const r = await googleFetch("google-drive", `/drive/v3/files/${(t as { rootId: string }).rootId}?fields=name&supportsAllDrives=true`);
    if (!r.ok) throw new Error(`Google Drive said ${r.status}: ${(await r.text().catch(() => "")).slice(0, 200)}`);
    return `Can open "${((await r.json()) as { name: string }).name}"`;
  });
  const sheets = await check(async () => {
    if (!t) throw new Error(setupErr ?? "Could not set up the Sheet");
    const r = await googleFetch("google-sheet", `/v4/spreadsheets/${(t as { sheetId: string }).sheetId}?fields=properties.title`);
    if (!r.ok) throw new Error(`Google Sheets said ${r.status}: ${(await r.text().catch(() => "")).slice(0, 200)}`);
    return `Can open "${((await r.json()) as { properties: { title: string } }).properties.title}"`;
  });
  res.json({ gmail, drive, sheets });
});

export default router;
