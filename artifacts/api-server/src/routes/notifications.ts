import { Router, type IRouter } from "express";
import { desc, ne } from "drizzle-orm";
import { db, notificationsTable } from "@workspace/db";
import { DEADLINE_MS, getStaff } from "../lib/http";
import { listOverdue } from "../lib/notify";

const router: IRouter = Router();

router.get("/overdue", async (req, res): Promise<void> => {
  await getStaff(req);
  res.json(await listOverdue());
});

router.get("/notifications", async (req, res): Promise<void> => {
  await getStaff(req);
  const rows = await db.select().from(notificationsTable).where(ne(notificationsTable.stage, "restart")).orderBy(desc(notificationsTable.sentAt)).limit(50);
  // A "new" email's error is shown only while the app is still retrying it. Old failures (before retries existed,
  // or past the 72 hours, when retries stop) are closed: the user chose not to resend them, so they no longer raise the dashboard warning.
  res.json(rows.map(({ appUrl: _appUrl, unsentEmails, ...r }) => (r.stage === "new" && (!unsentEmails?.length || Date.now() - r.sentAt.getTime() > DEADLINE_MS) ? { ...r, error: null } : r)));
});

export default router;
