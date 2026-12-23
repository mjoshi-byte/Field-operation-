import { and, inArray, ne, sql } from "drizzle-orm";
import { db, usersTable } from "@workspace/db";

// The user asked (December 2026) that "Bengaluru" and "Bangalore" be one city, saved as "Bangalore".
const SAME_CITY: Record<string, string> = { bengaluru: "Bangalore", bangalore: "Bangalore" };

/** Trims a typed city and saves known spellings under one name ("Bengaluru" → "Bangalore"). */
export function normalizeCity(city: string): string {
  const t = city.trim();
  return SAME_CITY[t.toLowerCase()] ?? t;
}

/** Renames people saved under another spelling of a merged city. Safe to run any time. */
export async function mergeCitySpellings(): Promise<number> {
  const rows = await db
    .update(usersTable)
    .set({ city: "Bangalore" })
    .where(and(inArray(sql`lower(trim(${usersTable.city}))`, Object.keys(SAME_CITY)), ne(usersTable.city, "Bangalore")))
    .returning({ id: usersTable.id });
  return rows.length;
}
