import { useState } from "react";
import { Camera, Paperclip, Video } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import {
  startOjtEvidence,
  finishOjtEvidence,
  removeOjtEvidence,
  getOpenOjtEvidenceUrl,
  getGetOjtProgressQueryKey,
  type OjtEvidence,
  type OjtProgress,
} from "@workspace/api-client-react";
import { transferParts } from "@/lib/rig-transfer";
import { errMsg } from "@/lib/fmt";
import { useToast } from "@/hooks/use-toast";

export function EvidencePreview({ userId, file }: { userId: number; file: OjtEvidence }) {
  const [open, setOpen] = useState(false);
  const url = getOpenOjtEvidenceUrl(userId, file.id);
  const video = file.contentType.startsWith("video/");
  return (
    <div className="min-w-0 flex-1">
      <button
        type="button"
        aria-expanded={open}
        className="flex min-h-11 w-full items-center gap-2 text-left font-bold underline"
        onClick={() => setOpen(!open)}
      >
        {video ? <Video size={18} className="shrink-0" /> : <Camera size={18} className="shrink-0" />}
        <span className="break-all">
          {open ? "Hide" : "Preview"} {file.name}
        </span>
      </button>
      {open && (
        <>
          {video ? (
            <video controls playsInline className="max-h-80 w-full bg-black" src={url} />
          ) : (
            <img loading="lazy" alt={file.name} className="max-h-80 w-full object-contain" src={url} />
          )}
          <a className="inline-block py-2 underline" href={url + "?download=1"}>
            Download original
          </a>
        </>
      )}
    </div>
  );
}

type Job = { userId: number; info: OjtEvidence; file: File; status: string; failed?: boolean };
const choices = [
  { title: "Photo", icon: Camera, accept: "image/*", capture: true },
  { title: "Video", icon: Video, accept: "video/*", capture: true },
  { title: "Choose files", icon: Paperclip, accept: "image/*,video/*", capture: false },
];

export function useDayEvidence(
  progress: OjtProgress | undefined,
  dayNumber: number,
  editable = false,
  sending = false,
) {
  const [jobs, setJobs] = useState<Job[]>([]);
  const [removing, setRemoving] = useState<string[]>([]);
  const qc = useQueryClient();
  const { toast } = useToast();
  const userId = progress?.userId ?? 0;
  const attemptNumber = progress?.attemptNumber ?? 0;
  const key = getGetOjtProgressQueryKey(userId);
  const day = progress?.days.find((d) => d.dayNumber === dayNumber);
  const labels = new Map(
    day?.items.flatMap((item) =>
      item.subcheckIds.map((id, i) => [id, `${item.title}: ${item.subchecks[i]}`] as const),
    ),
  );
  const here = (f: OjtEvidence) => f.attemptNumber === attemptNumber && f.dayNumber === dayNumber;
  const local = jobs.filter(
    (j) => j.userId === userId && here(j.info) && !progress?.evidence.some((f) => f.id === j.info.id && f.ready),
  );
  const files = [
    ...(progress?.evidence ?? []).filter((f) => here(f) && !local.some((j) => j.info.id === f.id)),
    ...local.map((j) => j.info),
  ];
  const incomplete = files.some((f) => !f.ready) || removing.length > 0;

  async function refresh(id: string, saved?: OjtEvidence) {
    await qc.cancelQueries({ queryKey: key });
    qc.setQueryData<OjtProgress>(
      key,
      (old) =>
        old && { ...old, evidence: [...old.evidence.filter((f) => f.id !== id), ...(saved ? [saved] : [])] },
    );
    setJobs((list) => list.filter((j) => j.info.id !== id));
    void qc.invalidateQueries({ queryKey: key });
  }

  async function upload(file: File, info: OjtEvidence) {
    const status = (status: string, failed = false) =>
      setJobs((list) => [...list.filter((j) => j.info.id !== info.id), { userId, file, info, status, failed }]);
    status("Preparing…");
    try {
      if (!file.size || file.size > 500 * 1024 ** 2) throw new Error("Choose a non-empty file up to 500 MB.");
      const transfer = await startOjtEvidence(userId, info, { signal: AbortSignal.timeout(45000) });
      if (!transfer.ready) {
        if (!transfer.uploadURL) throw new Error("Could not start upload.");
        status("Uploading 0%");
        await transferParts(transfer.uploadURL, file, (p) => status(`Uploading ${Math.floor(p * 100)}%`));
        status("Saving…");
        await finishOjtEvidence(userId, info.id, { signal: AbortSignal.timeout(120000) });
      }
      await refresh(info.id, { ...info, ready: true });
    } catch (error) {
      status(errMsg(error), true);
    }
  }

  async function remove(id: string) {
    setRemoving((list) => [...list, id]);
    try {
      await removeOjtEvidence(userId, id);
      await refresh(id);
    } catch (error) {
      toast({ title: "Could not remove file", description: errMsg(error), variant: "destructive" });
    } finally {
      setRemoving((list) => list.filter((value) => value !== id));
    }
  }

  function render(subcheckId: string) {
    const attached = files.filter((f) => f.subcheckId === subcheckId);
    const canAdd = editable && labels.has(subcheckId);
    if (!canAdd && !attached.length) return null;
    return (
      <div className="space-y-1 px-4 pb-3 text-sm">
        {attached.map((f) => {
          const job = local.find((j) => j.info.id === f.id);
          return (
            <div key={f.id} className="flex items-start gap-2 rounded-lg bg-secondary px-3 py-1">
              {f.ready ? (
                <EvidencePreview userId={userId} file={f} />
              ) : (
                <div className="min-w-0 flex-1 break-all py-2" role="status">
                  <b>{f.name}</b> · {job?.status ?? "Incomplete. Remove and choose the file again."}
                  {job?.failed && canAdd && (
                    <button
                      type="button"
                      disabled={removing.includes(f.id)}
                      className="block min-h-11 font-bold underline"
                      onClick={() => upload(job.file, f)}
                    >
                      Retry
                    </button>
                  )}
                </div>
              )}
              {editable && (!job || job.failed) && (
                <button
                  type="button"
                  disabled={sending || removing.includes(f.id)}
                  className="min-h-11 font-bold text-destructive"
                  onClick={() => remove(f.id)}
                >
                  Remove
                </button>
              )}
            </div>
          );
        })}
        {canAdd && (
          <div className="flex flex-wrap gap-2">
            {choices.map(({ title, icon: Icon, accept, capture }) => (
              <label
                key={title}
                className="flex min-h-11 cursor-pointer items-center gap-1 rounded-lg border px-2 font-semibold hover:bg-secondary focus-within:ring-2"
              >
                <Icon size={16} />
                {title}
                <input
                  className="sr-only"
                  type="file"
                  disabled={sending}
                  accept={accept}
                  capture={capture ? "environment" : undefined}
                  multiple={!capture}
                  onChange={(event) => {
                    const selected = Array.from(event.target.files ?? []);
                    event.target.value = "";
                    for (const file of selected)
                      void upload(file, {
                        id: crypto.randomUUID(),
                        attemptNumber,
                        dayNumber,
                        subcheckId,
                        label: labels.get(subcheckId) ?? subcheckId,
                        name: file.name,
                        size: file.size,
                        contentType: file.type,
                        ready: false,
                      });
                  }}
                />
              </label>
            ))}
          </div>
        )}
      </div>
    );
  }
  const retired = Array.from(new Set(files.map((f) => f.subcheckId).filter((id) => !labels.has(id))));
  return {
    render,
    incomplete,
    extra: retired.map((id) => (
      <div key={id} className="logcard mt-3">
        <h4 className="p-4 font-bold">Previous checklist · {files.find((f) => f.subcheckId === id)?.label}</h4>
        {render(id)}
      </div>
    )),
  };
}
