import { and, asc, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { db, usersTable } from "@workspace/db";

// City codes chosen by the user (December 2026). **Why:** each FO needs an ID like FOBLR001, numbered per city.
const CITY_CODES: Record<string, string> = {
  bangalore: "BLR", bengaluru: "BLR", mangalore: "MLR", manglore: "MLR", kolhapur: "KLH", pune: "PUN", bhopal: "BPL",
  indore: "IDR", nagpur: "NGP", rajampat: "RJP", rajampet: "RJP", salem: "SLM", hyderabad: "HYD", hospet: "HSP",
  sathyamangalam: "STY", mumbai: "MUM",
};

/** "Bangalore" → "BLR"; a city not in the list → its first 3 letters ("Mysore" → "MYS"). */
export function cityCode(city: string): string {
  const key = city.trim().toLowerCase().replace(/[^a-z]/g, "");
  return CITY_CODES[key] ?? (key.toUpperCase() + "XXX").slice(0, 3);
}

/**
 * Gives an FO ID to every FO that doesn't have one yet, oldest first, continuing each city's numbers.
 * IDs are never changed or reused. Safe to call any time (runs one at a time across server instances).
 */
export async function assignFoCodes(): Promise<number> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(740211)`);
    const missing = await tx
      .select({ id: usersTable.id, city: usersTable.city })
      .from(usersTable)
      .where(and(eq(usersTable.role, "fo"), isNull(usersTable.foCode)))
      .orderBy(asc(usersTable.createdAt), asc(usersTable.id));
    if (!missing.length) return 0;
    const last = new Map<string, number>();
    for (const { foCode } of await tx.select({ foCode: usersTable.foCode }).from(usersTable).where(isNotNull(usersTable.foCode))) {
      const m = /^FO([A-Z]{3})(\d+)$/.exec(foCode ?? "");
      if (m) last.set(m[1], Math.max(last.get(m[1]) ?? 0, Number(m[2])));
    }
    for (const u of missing) {
      const c = cityCode(u.city);
      const n = (last.get(c) ?? 0) + 1;
      last.set(c, n);
      await tx.update(usersTable).set({ foCode: `FO${c}${String(n).padStart(3, "0")}` }).where(eq(usersTable.id, u.id));
    }
    return missing.length;
  });
}
