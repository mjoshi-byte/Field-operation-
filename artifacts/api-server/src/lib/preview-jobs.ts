import { db, previewJobsTable, type libraryItemsTable } from "@workspace/db";
import { sql } from "drizzle-orm";
import { HttpError } from "./http";

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Item = Pick<typeof libraryItemsTable.$inferSelect, "id" | "previewStatus">;
export const MAX_ATTEMPTS = 2;
export const MAX_PENDING = 20;

// Run in the same transaction as the new items (including language replacements).
export async function enqueuePreviews(tx: Transaction, uploaderId: number, items: Item[]) {
  const pending = items.filter(item => item.previewStatus === "pending");
  if (!pending.length) return;
  await tx.execute(sql`select pg_advisory_xact_lock(73202, ${uploaderId})`);
  await checkPreviewCapacity(uploaderId, pending.length, tx);
  await tx.insert(previewJobsTable).values(pending.map(i => ({ itemId: i.id, uploaderId })));
}

// A 429 preflight leaves the incoming files intact for retry. A concurrent
// admission race at commit returns 409 because those transfers are consumed.
export async function checkPreviewCapacity(uploaderId: number, count: number, tx?: Transaction) {
  if (!count) return;
  const { rows: [usage] } = await (tx ?? db).execute<{ count: number }>(sql`
    select count(*)::int as count from preview_jobs j join library_items i on i.id = j.item_id
    where j.uploader_id = ${uploaderId} and i.preview_status = 'pending'`);
  if (usage.count + count > MAX_PENDING) {
    throw new HttpError(tx ? 409 : 429, "You can have 20 files awaiting preview. Wait for previews to finish or upload fewer files.");
  }
}

export type Claim = { id: number; attempts: number };

export async function claimPreview(): Promise<Claim | undefined> {
  return db.transaction(async tx => {
    // Only serialize the scheduling decision, never the conversion. Serve the
    // least recently served uploader first, oldest item first within each turn.
    await tx.execute(sql`select pg_advisory_xact_lock(73203, 0)`);
    await tx.execute(sql`update library_items i set preview_status = 'failed' from preview_jobs j
      where i.id = j.item_id and i.preview_status = 'pending' and j.attempts >= ${MAX_ATTEMPTS}
        and j.lease_until <= now()`);
    const { rows } = await tx.execute<Claim>(sql`
      with eligible as (
        select j.item_id, j.uploader_id from preview_jobs j join library_items i on i.id = j.item_id
        where i.preview_status = 'pending' and j.attempts < ${MAX_ATTEMPTS}
          and (j.lease_until is null or j.lease_until <= now())
      ), next_job as (
        select min(e.item_id) as id from eligible e group by e.uploader_id
        having not exists (select 1 from preview_jobs active where active.uploader_id = e.uploader_id
          and active.lease_until > now())
        order by (select max(h.claimed_at) from preview_jobs h where h.uploader_id = e.uploader_id)
          asc nulls first, min(e.item_id) limit 1
      )
      update preview_jobs j set attempts = attempts + 1, claimed_at = clock_timestamp(),
        lease_until = now() + interval '25 minutes' from next_job n where j.item_id = n.id
      returning j.item_id as id, j.attempts`);
    return rows[0];
  });
}

// An expired worker cannot overwrite the result of its successor. Lock the
// Library item first to match deletion's cascading lock order.
export async function finishPreview(job: Claim, result: string | null | undefined) {
  return db.transaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock(73203, 0)`);
    const status = result !== undefined ? "ready" : job.attempts >= MAX_ATTEMPTS ? "failed" : "pending";
    const saved = await tx.execute(sql`update library_items i set preview_status = ${status}, preview_path = ${result ?? null}
      where id = ${job.id} and preview_status = 'pending' and exists
        (select 1 from preview_jobs where item_id = i.id and attempts = ${job.attempts} and lease_until > now())`);
    if (!saved.rowCount) return false;
    await tx.execute(sql`update preview_jobs set lease_until = null where item_id = ${job.id} and attempts = ${job.attempts}`);
    return true;
  });
}
