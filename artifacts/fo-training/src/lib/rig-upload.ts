import { createRigMedia, requestRigMediaUploadUrl, type RigMediaItem, type RigShift } from "@workspace/api-client-react";
import { errMsg, errStatus } from "./fmt";
import { SessionExpired, transferParts } from "./rig-transfer";
import { putWithProgress } from "./put-with-progress";

export type RigJob = {
  city: string; shift: RigShift; icNumber: string; icName: string;
  type: { key: string; label: string; kind: string }; file: File;
  objectPath?: string;
  // Keep the session only in memory on the retry job, never in persisted UI state.
  transfer?: { uploadURL: string; objectPath: string; resumable?: boolean };
};

async function timed<T>(request: (signal: AbortSignal) => Promise<T>) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);
  try { return await request(controller.signal); }
  catch (e) {
    if (controller.signal.aborted) throw new Error("The server took too long to respond.");
    throw e;
  } finally { clearTimeout(timer); }
}

export async function submitRig(job: RigJob, contentType: string, update: (message: string, progress: number) => void, confirmed?: (item: RigMediaItem) => void) {
  const { city, shift, icNumber, icName, type, file } = job;
  const mediaType = type.key;
  if (!job.objectPath) {
    for (let attempt = 0; attempt < 3; attempt++) {
      update(attempt ? `Retrying upload setup (${attempt}/2)…` : "Preparing upload…", 0);
      if (attempt) await new Promise(resolve => setTimeout(resolve, attempt * 1000));
      let target;
      try {
        target = job.transfer ?? await timed(signal => requestRigMediaUploadUrl({ resumable: true, city, icNumber, icName, mediaType, name: file.name, size: file.size, contentType }, { signal }));
      } catch (e) {
        const status = errStatus(e);
        if (attempt === 2 || (status && status < 500 && status !== 408)) throw new Error(`Could not start upload. ${errMsg(e)}`);
        continue;
      }
      update("Uploading…", 0);
      const progress = (p: number) => update(p === 1 ? "Waiting for storage…" : `Uploading ${Math.floor(p * 100)}%`, p);
      if (target.resumable) {
        try {
          await transferParts(target.uploadURL, file, progress, !!job.transfer);
        } catch (err) {
          const transfer = err instanceof SessionExpired ? undefined : target;
          return { job: { ...job, transfer }, error: errMsg(err) };
        }
      } else await putWithProgress(target.uploadURL, file, progress, 90000);
      // Keep the completed transfer for manual submission retries. Never automatically replay a QA submission.
      job = { ...job, transfer: undefined, objectPath: target.objectPath };
      break;
    }
  }
  const objectPath = job.objectPath;
  if (!objectPath) throw new Error("Upload did not finish. Please retry.");
  update("Submitting for QA…", 1);
  let item: RigMediaItem;
  try {
    item = await timed(signal => createRigMedia({ city, shift, icNumber, icName, mediaType, objectPath, fileName: file.name, contentType }, { signal }));
  } catch (e) {
    // A consumed or expired transfer cannot be registered again. Only a manual retry sends fresh bytes.
    if (errStatus(e) === 410) return { job: { ...job, objectPath: undefined }, error: errMsg(e) };
    return { job, error: `File transferred. QA submission not confirmed. ${errMsg(e)}` };
  }
  confirmed?.(item);
  return null;
}
