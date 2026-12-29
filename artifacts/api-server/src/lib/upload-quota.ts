import { db, uploadReservationsTable as reservations } from "@workspace/db";
import { eq, sql } from "drizzle-orm";
import { HttpError } from "./http";
import { logger } from "./logger";

export const MAX_TRANSFERS = 24;
export const MAX_OUTSTANDING_BYTES = 10 * 1024 ** 3;

export async function reserveUpload(path: string, userId: number, bytes: number) {
  await db.transaction(async tx => {
    // Serialize check + insert for the same account across all API instances.
    await tx.execute(sql`select pg_advisory_xact_lock(73201, ${userId})`);
    const [usage] = await tx.select({ count: sql<number>`count(*)::int`, bytes: sql<string>`coalesce(sum(bytes), 0)` })
      .from(reservations).where(sql`${reservations.userId} = ${userId} and
        (${reservations.path} like '/objects/accepted/%') = ${path.startsWith("/objects/accepted/")}`);
    if (usage.count >= MAX_TRANSFERS || Number(usage.bytes) + bytes > MAX_OUTSTANDING_BYTES) {
      throw new HttpError(429, "Upload limit reached (24 outstanding files or 10 GB). Submit pending files or try again after unused transfers expire.");
    }
    await tx.insert(reservations).values({ path, userId, bytes, checkAfter: sql`now() + interval '24 hours'` });
  });
}

export async function releaseUpload(path: string) {
  await db.delete(reservations).where(eq(reservations.path, path)).catch(() => {
    // A deleted object leaves a conservative reservation until the next sweep.
    logger.warn("Could not release upload quota; cleanup will retry");
  });
}

// Claim small batches without holding a database connection during storage I/O.
// Failed deletes stay charged and are eligible for retry after the lease.
export async function sweepReservations(remove: (path: string) => Promise<void>) {
  const { rows } = await db.execute<{ path: string }>(sql`
    update upload_reservations set check_after = now() + interval '10 minutes'
    where path in (select path from upload_reservations where check_after <= now()
      order by check_after limit 48 for update skip locked) returning path`);
  for (let i = 0; i < rows.length; i += 4) {
    await Promise.all(rows.slice(i, i + 4).map(async ({ path }) => {
      try {
        await remove(path);
        await releaseUpload(path);
      } catch (err) {
        // No finalized object at expiry. A later completion is covered by
        // the prefix sweep without blocking future legitimate uploads.
        if (Number((err as { code?: number }).code) === 404) {
          await releaseUpload(path);
          return;
        }
        logger.warn("Expired incoming upload could not be removed; will retry");
      }
    }));
  }
  return rows.length;
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
export const MAX_RETAINED_FILES = 500;
export const MAX_RETAINED_BYTES = 30 * 1024 ** 3;
export const MAX_RIGS_PER_DAY = 8;
export const MAX_EVIDENCE_PER_CHECK = 5;

type Target =
  | { kind: "ojt"; id: string; dayNumber: number; attemptNumber: number; subcheckId: string }
  | { kind: "rig"; dateFolder: string; city: string; icNumber: string };

// Both writers use the same transaction lock. Count all attempts and every
// rig copy still in App Storage (including an in-progress Drive save).
export async function checkRetention(tx: Tx, userId: number, bytes: number, target?: Target) {
  await tx.execute(sql`select pg_advisory_xact_lock(73204, ${userId})`);
  const { rows: [usage] } = await tx.execute<{ files: number; bytes: string; evidence: number; evidence_bytes: string }>(sql`
    select count(*)::int as files, coalesce(sum(bytes), 0) as bytes,
      count(*) filter (where ojt)::int as evidence, coalesce(sum(bytes) filter (where ojt), 0) as evidence_bytes from (
      select size as bytes, true as ojt from ojt_evidence where user_id = ${userId} and ready
      union all
      select file_size, false from rig_media where user_id = ${userId} and object_path is not null
    ) retained`);
  if (usage.files >= MAX_RETAINED_FILES || Number(usage.bytes) + bytes > MAX_RETAINED_BYTES)
    throw new HttpError(429, "Storage limit reached (500 files or 30 GiB). Wait for rig review or contact an administrator.");
  if (!target) return; // Upload URL preflight; registration also checks the specific rig.
  if (target.kind === "ojt") {
    // Leave capacity for production even when training evidence becomes read-only.
    if (usage.evidence >= 300 || Number(usage.evidence_bytes) + bytes > 15 * 1024 ** 3)
      throw new HttpError(429, "OJT storage limit reached (300 files or 15 GiB). Remove editable evidence or contact an administrator.");
    // Include unfinished evidence so expired sessions cannot flood the checklist.
    const { rows: [day] } = await tx.execute<{ total: number; matching: number }>(sql`
      select count(*)::int as total, count(*) filter (where subcheck_id = ${target.subcheckId})::int as matching
      from ojt_evidence where user_id = ${userId} and attempt_number = ${target.attemptNumber}
        and day_number = ${target.dayNumber} and id <> ${target.id}`);
    if (day.matching >= MAX_EVIDENCE_PER_CHECK || day.total >= 100)
      throw new HttpError(429, "Evidence limit reached (5 files per sub-check or 100 per day). Remove a file before adding another.");
  } else {
    const { rows: [day] } = await tx.execute<{ rigs: number; known: boolean }>(sql`
      select count(distinct (city, ic_number))::int as rigs,
        bool_or(city = ${target.city} and ic_number = ${target.icNumber}) as known
      from rig_media where user_id = ${userId} and date_folder = ${target.dateFolder}`);
    if (!day.known && day.rigs >= MAX_RIGS_PER_DAY)
      throw new HttpError(429, "You can upload for at most 8 rigs per rig day.");
  }
}

// A copy is temporary until its reservation is removed atomically with
// publication. Expired copies cannot be published after a sweep claims them.
export async function publishCopy(tx: Tx, path: string, userId: number) {
  const result = await tx.execute(sql`delete from upload_reservations
    where path = ${path} and user_id = ${userId} and created_at > clock_timestamp() - interval '24 hours'
    and check_after = created_at + interval '24 hours'`);
  if (!result.rowCount) throw new HttpError(410, "Upload expired. Select and upload the file again.");
}

export async function queueRemoval(tx: Tx, path: string, userId: number, bytes: number) {
  await tx.insert(reservations).values({ path, userId, bytes, checkAfter: sql`now()` }).onConflictDoNothing();
}

// Atomically retire pending rows and persist the deletion work. Keep the
// history and never claim a row owned by an approval worker.
export async function expireRigMedia() {
  const { rows } = await db.execute<{city: string; date_folder: string}>(sql`
    with expired as (
      select id, object_path, user_id, file_size from rig_media
      where status = 'pending' and created_at < now() - interval '30 days'
        and object_path ~ '^/objects/accepted/rig/[a-f0-9-]{36}$'
      order by created_at limit 100 for update skip locked
    ), retired as (
      update rig_media r set status = 'expired', object_path = null, reviewed_at = now(),
        review_note = 'Expired after 30 days without approval.', drive_error = null
      from expired e where r.id = e.id returning e.object_path, e.user_id, e.file_size, r.city, r.date_folder
    ), queued as (
      insert into upload_reservations(path, user_id, bytes, check_after)
      select object_path, coalesce(user_id, 0), file_size, now() from retired
      on conflict do nothing
    ) select distinct city, date_folder from retired`);
  return rows;
}
