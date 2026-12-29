import { createHash } from "node:crypto";
import { and, count, gt, inArray, sql } from "drizzle-orm";
import { db, loginFailuresTable as failures } from "@workspace/db";

function key(...parts: string[]) {
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex");
}

export async function checkLogin<T>(
  method: "password" | "email" | "send-code", ip: string, email: string,
  check: () => Promise<{ success: boolean; value: T }>,
) {
  const network = key(method, ip);
  const pair = key(method, ip, email);
  const account = key("password-account", email);
  const successIp = key("success-ip", method, ip);
  const successEmail = key("success-email", method, email);
  const failureKeys = method === "password" ? [network, pair, account] : [network, pair];
  const buckets = [...failureKeys, successIp, successEmail];
  const now = sql`statement_timestamp()`;

  const reservation = await db.transaction(async tx => {
    async function limit() {
      const rows = await tx.select({ bucket: failures.bucket, total: count() }).from(failures)
        .where(and(inArray(failures.bucket, buckets), gt(failures.expiresAt, now))).groupBy(failures.bucket);
      const totals = new Map(rows.map(row => [row.bucket, row.total]));
      if (method === "send-code" && (totals.get(successEmail) ?? 0) >= 3) return 10;
      if ((totals.get(account) ?? 0) >= 10) return 15;
      if ((totals.get(network) ?? 0) >= 200 || (totals.get(pair) ?? 0) >= 10 ||
          (totals.get(successIp) ?? 0) >= 200 || (totals.get(successEmail) ?? 0) >= 30) return 10;
      return null;
    }
    const before = await limit();
    if (before) return { limited: true, minutes: before } as const;
    // Never queue on another replica. Recheck under both locks to close the race.
    for (const bucket of [network, successEmail]) {
      const lock = await tx.execute(sql`select pg_try_advisory_xact_lock(hashtextextended(${bucket}, 0)) as acquired`);
      if (!lock.rows[0]?.acquired) return { limited: true, minutes: 0 } as const;
    }
    const after = await limit();
    if (after) return { limited: true, minutes: after } as const;
    await tx.execute(sql`delete from login_failures where id in (
      select id from login_failures where expires_at <= ${now} order by expires_at limit 100 for update skip locked
    )`);
    // Charge both possible outcomes until verification completes. Abandoned
    // reservations expire normally, even if this instance stops mid-check.
    const rows = await tx.insert(failures).values(buckets.map(bucket => ({
      bucket, expiresAt: sql`${now} + ${bucket === account ? 15 : 10} * interval '1 minute'`,
    }))).returning({ id: failures.id, bucket: failures.bucket });
    return { limited: false, rows } as const;
  });
  if (reservation.limited) return reservation;

  // No checked-out client during scrypt. Undo only this attempt's unused
  // reservations; never erase a concurrent failure or an in-flight check.
  const result = await check();
  const unused = reservation.rows.filter(row => failureKeys.includes(row.bucket) === result.success);
  await db.delete(failures).where(inArray(failures.id, unused.map(row => row.id)));
  return { limited: false, value: result.value } as const;
}
