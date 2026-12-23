import { checkDatabaseSchema, pool } from "@workspace/db";
import { logger } from "./logger";

export type SchemaStatus =
  | { state: "pending" }
  | { state: "ok" }
  | { state: "out_of_date"; missingTables: string[]; missingColumns: string[] }
  | { state: "check_failed" };

let status: SchemaStatus = { state: "pending" };

export function getSchemaStatus(): SchemaStatus {
  return status;
}

/**
 * Compare the live database to the Drizzle schema (read-only) and log the
 * result. Never throws and never changes the database: an out-of-date schema
 * must be fixed by publishing (production) or `push` (development).
 */
export async function checkSchemaAtStartup(): Promise<SchemaStatus> {
  try {
    const { missingTables, missingColumns } = await checkDatabaseSchema(pool);
    if (missingTables.length === 0 && missingColumns.length === 0) {
      status = { state: "ok" };
    } else {
      status = { state: "out_of_date", missingTables, missingColumns };
      logger.error(
        { missingTables, missingColumns },
        "DATABASE SCHEMA IS OUT OF DATE: the database is missing tables/columns the code needs. " +
          "Requests touching them will fail with 'does not exist' errors. " +
          "Fix: re-publish so the schema changes are applied (production), or run " +
          "`pnpm --filter @workspace/db run push` (development).",
      );
    }
  } catch (err) {
    // Details stay in the server log; /healthz is public.
    status = { state: "check_failed" };
    logger.error({ err }, "Could not check the database schema against the code");
  }
  return status;
}
