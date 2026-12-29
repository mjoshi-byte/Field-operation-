// Standalone scheduled entry point for periods when no API instance is awake.
import { pool } from "@workspace/db";
import { cleanIncoming } from "./lib/upload-cleanup";
import { logger } from "./lib/logger";

try {
  await cleanIncoming();
} catch {
  logger.error("Incoming upload cleanup failed");
  process.exitCode = 1;
} finally {
  await pool.end();
}
