/**
 * Read-only runtime check: does the connected database have every table and
 * column the Drizzle schema expects?
 *
 * Used by the API server at startup so a publish that skipped the schema step
 * shows up as one clear log line (and on /healthz) instead of scattered
 * "column does not exist" errors. Only reads information_schema — never runs
 * DDL and never tries to fix anything. For a full diff (types, defaults,
 * indexes) use `pnpm --filter @workspace/db run check-drift[:prod]`.
 */
import { getTableConfig, PgTable } from "drizzle-orm/pg-core";
import type pg from "pg";
import * as schema from "./schema";

export type SchemaCheckResult = {
  /** Tables in the Drizzle schema that the database does not have. */
  missingTables: string[];
  /** Columns ("table.column") missing from tables that do exist. */
  missingColumns: string[];
};

/** Every table → column names the Drizzle schema declares (schema-qualified when not public). */
export function expectedSchema(): Map<string, { schema: string; table: string; columns: string[] }> {
  const out = new Map<string, { schema: string; table: string; columns: string[] }>();
  for (const value of Object.values(schema)) {
    if (!(value instanceof PgTable)) continue;
    const cfg = getTableConfig(value);
    const s = cfg.schema ?? "public";
    const key = s === "public" ? cfg.name : `${s}.${cfg.name}`;
    out.set(key, { schema: s, table: cfg.name, columns: cfg.columns.map((c) => c.name) });
  }
  return out;
}

/** Pure comparison, separated for testing. `actual` maps table key → its column names. */
export function compareSchema(
  expected: ReturnType<typeof expectedSchema>,
  actual: Map<string, Set<string>>,
): SchemaCheckResult {
  const missingTables: string[] = [];
  const missingColumns: string[] = [];
  for (const [key, { columns }] of [...expected].sort(([a], [b]) => a.localeCompare(b))) {
    const have = actual.get(key);
    if (!have) {
      missingTables.push(key);
      continue;
    }
    for (const col of columns) if (!have.has(col)) missingColumns.push(`${key}.${col}`);
  }
  return { missingTables, missingColumns };
}

/** Query information_schema (read-only) and report what the database is missing. */
export async function checkDatabaseSchema(pool: pg.Pool): Promise<SchemaCheckResult> {
  const expected = expectedSchema();
  const schemas = [...new Set([...expected.values()].map((t) => t.schema))];
  const { rows } = await pool.query<{ table_schema: string; table_name: string; column_name: string }>(
    `SELECT table_schema, table_name, column_name
       FROM information_schema.columns
      WHERE table_schema = ANY($1::text[])`,
    [schemas],
  );
  const actual = new Map<string, Set<string>>();
  for (const r of rows) {
    const key = r.table_schema === "public" ? r.table_name : `${r.table_schema}.${r.table_name}`;
    let set = actual.get(key);
    if (!set) actual.set(key, (set = new Set()));
    set.add(r.column_name);
  }
  return compareSchema(expected, actual);
}
