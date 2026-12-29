import app from "./app";
import { logger } from "./lib/logger";
import { ensureSeed } from "./lib/seed";
import { startOverdueTimer } from "./lib/notify";
import { startUploadCleanup } from "./lib/upload-cleanup";
import { resumePreviews, queuePreviews } from "./lib/preview";
import { resetStuckSaving } from "./lib/rig-media";
import { flagPeopleWithoutPassword } from "./lib/passwords";
import { checkSchemaAtStartup } from "./lib/schema-status";
import { assignFoCodes } from "./lib/fo-codes";
import { mergeCitySpellings } from "./lib/city";

const rawPort = process.env["PORT"];

if (!rawPort) {
  throw new Error(
    "PORT environment variable is required but was not provided.",
  );
}

const port = Number(rawPort);

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

// Read-only; logs missing tables/columns first so a later seed failure has context.
await checkSchemaAtStartup();
await ensureSeed();
await flagPeopleWithoutPassword();
// "Bengaluru" and "Bangalore" are one city (user's request): saved as "Bangalore".
await mergeCitySpellings().then((n) => n && logger.info({ n }, "Merged city spellings")).catch((err) => logger.error({ err }, "Could not merge city spellings"));
// Gives FO IDs (FOBLR001…) to FOs added before IDs existed, or any that missed one.
await assignFoCodes().then((n) => n && logger.info({ n }, "Gave FO IDs")).catch((err) => logger.error({ err }, "Could not give FO IDs"));

app.listen(port, (err) => {
  if (err) {
    logger.error({ err }, "Error listening on port");
    process.exit(1);
  }

  logger.info({ port }, "Server listening");
  startOverdueTimer();
  startUploadCleanup();
  setInterval(queuePreviews, 60_000).unref();
  resumePreviews().catch((err) => logger.error({ err }, "Could not resume file conversions"));
  resetStuckSaving().catch((err) => logger.error({ err }, "Could not reset rig media uploads"));
});
