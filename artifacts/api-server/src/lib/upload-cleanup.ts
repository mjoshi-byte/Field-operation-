import { ObjectStorageService } from "./objectStorage";
import { logger } from "./logger";
import { syncSheet } from "./rig-media";
import { expireRigMedia } from "./upload-quota";

const storage = new ObjectStorageService();
let sweeping = false;

export async function cleanIncoming() {
  if (sweeping) return;
  sweeping = true;
  try {
    const affected = await expireRigMedia();
    // Bound each pass. The next pass picks up any remaining due rows.
    for (let i = 0; i < 10; i++) {
      if (await storage.sweepIncoming() < 48) break;
    }
    for (const { city, date_folder } of affected) {
      await syncSheet(city, date_folder).catch(err => logger.error({ err, city, date_folder }, "Expired rig Sheet update failed"));
    }
    await storage.sweepUntracked();
  } finally {
    sweeping = false;
  }
}

export function startUploadCleanup() {
  const sweep = () => void cleanIncoming().catch(() => logger.error("Incoming upload cleanup interrupted; will retry"));
  sweep(); // catch up after scale-to-zero
  setInterval(sweep, 15 * 60_000).unref();
}
