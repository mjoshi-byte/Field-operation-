import { expect, it, vi } from "vitest";
import { sql } from "drizzle-orm";
import type * as Workspace from "@workspace/db";
import { checkPreviewCapacity, claimPreview, enqueuePreviews, finishPreview, MAX_PENDING } from "./preview-jobs";
import { MAX_OUTSTANDING_BYTES, MAX_TRANSFERS, reserveUpload, sweepReservations } from "./upload-quota";
import { RequestUploadUrlBody } from "@workspace/api-zod";

// Exercise the real PostgreSQL scheduling and quota statements against isolated
// temporary tables. All worker calls share this test's connection, not app rows.
type Tx = Parameters<Parameters<typeof Workspace.db.transaction>[0]>[0];
let client: Tx;
vi.mock("@workspace/db", async importOriginal => {
  const actual = await importOriginal<typeof Workspace>();
  return { ...actual, get db() { return client; } };
});
async function isolated(test: (tx: Tx) => Promise<void>) {
  const actual = await vi.importActual<typeof Workspace>("@workspace/db");
  await actual.db.transaction(async tx => {
    client = tx;
    await tx.execute(sql`create temporary table library_items(id int primary key, preview_status text default 'pending', preview_path text) on commit drop`);
    await tx.execute(sql`create temporary table preview_jobs (like public.preview_jobs including all) on commit drop`);
    await tx.execute(sql`create temporary table upload_reservations (like public.upload_reservations including all) on commit drop`);
    await test(tx);
  });
}

it("rotates uploaders, excludes active claims and fences interrupted attempts", () => isolated(async tx => {
  await tx.execute(sql`insert into library_items(id) values (1),(2),(3),(4)`);
  const pending = (id: number) => ({ id, previewStatus: "pending" });
  await enqueuePreviews(tx, 12, [pending(1), pending(2)]);
  await enqueuePreviews(tx, 13, [pending(3), pending(4)]);
  await expect(checkPreviewCapacity(12, MAX_PENDING)).rejects.toMatchObject({ status: 429 });
  await expect(enqueuePreviews(tx, 12, Array(MAX_PENDING).fill(pending(5)))).rejects.toMatchObject({ status: 409 });
  const first = (await claimPreview())!;
  expect(first).toEqual({ id: 1, attempts: 1 });
  await finishPreview(first, null);
  const second = (await claimPreview())!;
  expect(second.id).toBe(3);
  const third = (await claimPreview())!;
  expect(third.id).toBe(2);
  expect(await claimPreview()).toBeUndefined();
  await tx.execute(sql`update preview_jobs set lease_until = now() - interval '1 minute' where item_id = 2`);
  expect(await claimPreview()).toEqual({ id: 2, attempts: 2 });
  expect(await finishPreview(third, "stale")).toBe(false);
  await tx.execute(sql`update preview_jobs set lease_until = now() - interval '1 minute' where item_id = 2`);
  expect(await claimPreview()).toBeUndefined();
  expect((await tx.execute(sql`select preview_status from library_items where id = 2`)).rows[0]).toEqual({ preview_status: "failed" });
  await finishPreview(second, undefined);
  const retry = (await claimPreview())!;
  expect(retry).toEqual({ id: 3, attempts: 2 });
  await finishPreview(retry, undefined);
  expect((await claimPreview())?.id).toBe(4);
}));

it("limits both count and bytes and retries storage failures without releasing quota", () => isolated(async tx => {
  await reserveUpload("big", 1, MAX_OUTSTANDING_BYTES);
  await expect(reserveUpload("more", 1, 1)).rejects.toMatchObject({ status: 429 });
  await tx.execute(sql`insert into upload_reservations(path,user_id,bytes,check_after)
    select n::text,2,1,now() + interval '1 hour' from generate_series(1,${MAX_TRANSFERS}::int) n`);
  await expect(reserveUpload("extra", 2, 1)).rejects.toMatchObject({ status: 429 });
  const expire = () => tx.execute(sql`update upload_reservations set check_after = now() where path = 'big'`);
  await expire();
  const remove = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue(undefined);
  await sweepReservations(remove);
  await expect(reserveUpload("more", 1, 1)).rejects.toMatchObject({ status: 429 });
  await expire();
  await sweepReservations(remove);
  expect(remove.mock.calls).toEqual([["big"], ["big"]]);
  await reserveUpload("more", 1, 1);
}));

it("does not issue a length-unbounded zero-byte library session", () => {
  expect(RequestUploadUrlBody.safeParse({ name: "empty", size: 0, contentType: "text/plain" }).success).toBe(false);
});

it("releases abandoned transfers after 24 hours even when no object was finalized", () => isolated(async tx => {
  await reserveUpload("unfinished", 3, MAX_OUTSTANDING_BYTES);
  const missing = vi.fn().mockRejectedValue({ code: 404 });
  await tx.execute(sql`update upload_reservations set check_after = now()`);
  await sweepReservations(missing);
  expect(missing).toHaveBeenCalledWith("unfinished");
  await reserveUpload("extra", 3, 5);
}));

it("bounds retained bytes and counts across OJT attempts and rig reviews", () => isolated(async tx => {
  const { checkRetention, MAX_RETAINED_BYTES, MAX_RETAINED_FILES } = await import("./upload-quota");
  await tx.execute(sql`create temp table ojt_evidence (id text, user_id int, ready boolean, size int, attempt_number int, day_number int, subcheck_id text) on commit drop`);
  await tx.execute(sql`create temp table rig_media (user_id int, object_path text, file_size bigint, city text, ic_number text, date_folder text) on commit drop`);
  const rig = { kind: "rig", dateFolder: "2026-12-01", city: "Pune", icNumber: "IC-1" } as const;
  const check = { kind: "ojt", id: "new", attemptNumber: 2, dayNumber: 1, subcheckId: "a" } as const;
  await tx.execute(sql`insert into ojt_evidence values ('old', 1, true, 5, 1, 1, 'a')`);
  await tx.execute(sql`insert into rig_media values (1, 'saving', ${MAX_RETAINED_BYTES - 6}, 'Pune','IC-1','2026-12-01')`);
  await checkRetention(tx, 1, 1, check);
  for (const target of [rig, check]) await expect(checkRetention(tx, 1, 2, target)).rejects.toMatchObject({ status: 429 });
  await checkRetention(tx, 2, 2, rig);
  await tx.execute(sql`update rig_media set object_path = null`);
  await tx.execute(sql`insert into rig_media select 1,null,1,'Pune','IC-' || n,'2026-12-01' from generate_series(2,8) n`);
  await checkRetention(tx, 1, 2, rig);
  await expect(checkRetention(tx, 1, 2, { ...rig, city: 'Other' })).rejects.toMatchObject({ status: 429 });
  await tx.execute(sql`insert into ojt_evidence select n::text,1,false,1,2,1,'a' from generate_series(1,5) n`);
  await checkRetention(tx, 1, 1, { ...check, id: '1' });
  await expect(checkRetention(tx, 1, 1, check)).rejects.toMatchObject({ status: 429 });
  await tx.execute(sql`insert into ojt_evidence select n::text,1,true,1,1,2,'b' from generate_series(1,${MAX_RETAINED_FILES - 1}::int) n`);
  await expect(checkRetention(tx, 1, 1, rig)).rejects.toMatchObject({ status: 429 });
}));

it("retires only old pending rig copies and queues deletion exactly once", () => isolated(async tx => {
  const { expireRigMedia, publishCopy } = await import("./upload-quota");
  await tx.execute(sql`create temp table rig_media (like public.rig_media including defaults) on commit drop`);
  await tx.execute(sql`insert into rig_media(id,user_id,fo_name,city,shift,ic_number,media_type,date_folder,file_name,content_type,file_size,object_path,status,created_at)
    select n,1,'Test','Test','day','IC-1','pre_check','2026-01-01','test','video/mp4',123,'/objects/accepted/rig/' || gen_random_uuid(),
    state, now() - case when n = 1 then interval '1 day' else interval '31 days' end
    from unnest(array['pending','saving','approved','rejected','pending']) with ordinality t(state,n)`);
  expect(await expireRigMedia()).toEqual([{ city: 'Test', date_folder: '2026-01-01' }]);
  expect(await expireRigMedia()).toEqual([]);
  expect((await tx.execute(sql`select id,status from rig_media where object_path is null`)).rows).toEqual([{ id: 5, status: 'expired' }]);
  const { rows } = await tx.execute<{path: string}>(sql`select path from upload_reservations`);
  expect(rows).toHaveLength(1);
  await expect(publishCopy(tx, rows[0].path, 1)).rejects.toMatchObject({status: 410});
  const remove = vi.fn().mockResolvedValue(undefined);
  await sweepReservations(remove);
  expect(remove).toHaveBeenCalledWith(rows[0].path);
}));
