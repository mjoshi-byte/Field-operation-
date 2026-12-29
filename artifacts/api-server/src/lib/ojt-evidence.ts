import { and, desc, eq } from "drizzle-orm";
import {
  db,
  ojtAttemptsTable as attempts,
  ojtDayProgressTable as days,
  ojtEvidenceTable as files,
  usersTable,
} from "@workspace/db";
import { HttpError } from "./http";
import { buildDays, getChecklist } from "./ojt";

export type EvidenceRow = typeof files.$inferSelect;
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

// Serialize starts, removals and finalization with submission and stage changes,
// including Day 1 before the first tick has created a progress row.
export async function lockRun(tx: Tx, userId: number) {
  const [user] = await tx.select().from(usersTable).where(eq(usersTable.id, userId)).for("update");
  const [last] = await tx
    .select()
    .from(attempts)
    .where(eq(attempts.userId, userId))
    .orderBy(desc(attempts.attemptNumber))
    .limit(1);
  return { user, attemptNumber: (last?.attemptNumber ?? 0) + 1 };
}

export async function editable(
  tx: Tx,
  userId: number,
  input: Pick<EvidenceRow, "dayNumber" | "attemptNumber" | "subcheckId">,
  removing = false,
) {
  const { user, attemptNumber } = await lockRun(tx, userId);
  if (user?.role !== "fo" || user.stage !== "ojt")
    throw new HttpError(403, "Only Field Officers in OJT can change evidence.");
  if (attemptNumber !== input.attemptNumber) throw new HttpError(409, "OJT restarted. Refresh your checklist.");
  const rows = await tx.select().from(days).where(eq(days.userId, userId));
  const day = buildDays(rows, await getChecklist(tx))[input.dayNumber - 1];
  if (!day || !["in_progress", "needs_redo"].includes(day.status))
    throw new HttpError(409, "This day is not editable.");
  const item = day.items.find((i) => i.subcheckIds.includes(input.subcheckId));
  if (!item && !removing) throw new HttpError(409, "This check changed. Refresh the checklist.");
  return item ? `${item.title}: ${item.subchecks[item.subcheckIds.indexOf(input.subcheckId)]}` : "";
}

export async function assertNoPending(tx: Tx, userId: number, dayNumber: number) {
  const { attemptNumber } = await lockRun(tx, userId);
  const [pending] = await tx
    .select()
    .from(files)
    .where(
      and(
        eq(files.userId, userId),
        eq(files.attemptNumber, attemptNumber),
        eq(files.dayNumber, dayNumber),
        eq(files.ready, false),
      ),
    )
    .limit(1);
  if (pending) throw new HttpError(409, "Finish or remove incomplete uploads before submitting.");
}

// Check the private copy itself, not just the browser-supplied MIME metadata.
export function matchesMedia(type: string, bytes: Buffer) {
  if (bytes.length < 16) return false;
  const tag = (offset: number) => bytes.toString("latin1", offset, offset + 4);
  const brand = tag(4) === "ftyp" ? tag(8) : "";
  switch (type) {
    case "image/jpeg":
    case "image/jpg":
      return bytes.subarray(0, 3).toString("hex") === "ffd8ff";
    case "image/png":
      return bytes.subarray(0, 8).toString("hex") === "89504e470d0a1a0a" && tag(12) === "IHDR";
    case "image/webp":
      return tag(0) === "RIFF" && tag(8) === "WEBP" && tag(12).startsWith("VP8");
    case "image/heic":
    case "image/heif":
      return /^(heic|heix|hevc|hevx|mif1|msf1)$/.test(brand);
    case "video/avi":
    case "video/x-msvideo":
      return tag(0) === "RIFF" && tag(8) === "AVI ";
    case "video/webm":
    case "video/x-matroska":
      return bytes.readUInt32BE() === 0x1a45dfa3 && bytes.includes(type === "video/webm" ? "webm" : "matroska");
    case "video/3gp":
    case "video/3gpp":
      return brand.startsWith("3g");
    case "video/quicktime":
      return brand === "qt  ";
    case "video/mp4":
    case "video/x-m4v":
      return /^(iso[m2-9]|mp4[12]|M4V |avc1|dash|MSNV|3gp.)$/.test(brand);
    default:
      return false;
  }
}
