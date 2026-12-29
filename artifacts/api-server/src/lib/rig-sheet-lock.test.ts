import { db } from "@workspace/db";
import { sql } from "drizzle-orm";
import { expect, it, vi } from "vitest";
import { syncSheet } from "./rig-media";

vi.mock("./google", () => ({
  getConnection: async () => null,
  googleFetch: (...args: unknown[]) => probe(...args),
}));

const city = "Lock test city";
const observations: boolean[][] = [];

// Probe from a separate PostgreSQL session, independent of the local queue.
async function available() {
  const result = await db.execute(sql`
    select pg_try_advisory_xact_lock(-2, hashtext(${city})) as same,
           pg_try_advisory_xact_lock(-2, hashtext('Other test city')) as other
  `);
  return [result.rows[0].same, result.rows[0].other];
}

async function probe(..._args: unknown[]) {
  observations.push(await available() as boolean[]);
  return Response.json({ sheets: [{ properties: { title: city } }] });
}

it("excludes other instances for this city from metadata lookup through the final write", async () => {
  await syncSheet(city, "2026-12-29");
  expect(observations).toEqual([[false, true], [false, true], [false, true]]);
  expect(await available()).toEqual([true, true]);
});
