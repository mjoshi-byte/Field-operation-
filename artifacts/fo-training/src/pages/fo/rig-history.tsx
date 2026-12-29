import { useState } from "react";
import {
  getGetMyRigHistoryQueryKey,
  useGetMyRigHistory,
} from "@workspace/api-client-react";
import { ErrorState } from "@/components/bits";
import { fmtDateTime } from "@/lib/fmt";

export function RigHistory() {
  const [open, setOpen] = useState(false);
  return (
    <section className="rounded-2xl border bg-white px-4 shadow-sm">
      <button
        type="button"
        className="flex min-h-12 w-full items-center justify-between gap-2 text-left font-bold text-[#1d5c54]"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        My photo &amp; video history <span>{open ? "Hide" : "Show"}</span>
      </button>
      {open && <HistoryList />}
    </section>
  );
}

const labels = {
  approved: "Approved",
  pending: "Waiting for review",
  saving: "Saving to Drive",
  expired: "Expired after 30 days without review · Counts as sent",
  rejected: "Rejected",
};
export function HistoryList() {
  const [date, setDate] = useState("");
  const [offset, setOffset] = useState(0);
  const [selected, setSelected] = useState<number | null>(null);
  const params = { date: date || undefined, offset };
  const list = useGetMyRigHistory(params, {
    request: { cache: "no-store" },
    query: {
      queryKey: getGetMyRigHistoryQueryKey(params),
      refetchOnMount: "always",
      refetchOnWindowFocus: "always",
      refetchInterval: 30000,
    },
  });
  function changePage(next: number) {
    setOffset(next);
    setSelected(null);
  }
  const action =
    "inline-flex min-h-11 items-center font-bold text-[#1d5c54] underline";
  return (
    <div className="pb-3 text-sm">
      <div className="flex flex-wrap items-end gap-3">
        <label className="font-bold">
          Rig date (9 AM IST start)
          <input
            className="block min-h-11 max-w-full rounded-lg border px-2 text-base"
            type="date"
            value={date}
            onChange={(e) => {
              setDate(e.target.value);
              changePage(0);
            }}
          />
        </label>
        {date && (
          <button
            className={action}
            onClick={() => {
              setDate("");
              changePage(0);
            }}
          >
            All dates
          </button>
        )}
        <button className={action} onClick={() => void list.refetch()}>
          Refresh
        </button>
      </div>
      {list.isLoading && <p role="status">Loading uploads…</p>}
      {list.isError && (
        <ErrorState error={list.error} onRetry={() => list.refetch()} />
      )}
      {list.data?.items.length === 0 && (
        <p className="py-3">No submissions found.</p>
      )}
      {list.data?.items.map((item) => {
        const src = `${import.meta.env.BASE_URL}api/rig-media/${item.id}/file`;
        const show = selected === item.id;
        return (
          <article key={item.id} className="mt-2 break-words border-t pt-3">
            <h3 className="font-bold">
              {item.icNumber} · {item.mediaLabel} · {item.kind}
            </h3>
            <p>
              {item.city} · {item.icName} · {item.dateFolder} · {item.shift}{" "}
              shift
            </p>
            <p className="text-xs">
              Submitted {fmtDateTime(item.createdAt)} · {labels[item.status]}
            </p>
            {item.status === "rejected" ? (
              <p className="text-red-700">
                {item.reviewNote} · Original file not retained
              </p>
            ) : item.status === "approved" &&
              item.driveLink?.startsWith("https://drive.google.com/") ? (
              <a
                className={action}
                href={item.driveLink}
                target="_blank"
                rel="noreferrer"
              >
                Open in Drive (access required)
              </a>
            ) : item.hasFile ? (
              <>
                <button
                  className={action}
                  aria-expanded={show}
                  onClick={() => setSelected(show ? null : item.id)}
                >
                  {show
                    ? "Hide"
                    : item.kind === "video"
                      ? "Play video"
                      : "View photo"}
                </button>
                {show &&
                  (item.kind === "photo" ? (
                    <img
                      className="max-h-96 w-full object-contain"
                      alt={item.mediaLabel}
                      src={src}
                    />
                  ) : (
                    <video
                      className="max-h-96 w-full"
                      controls
                      playsInline
                      src={src}
                    />
                  ))}
              </>
            ) : (
              <p>File unavailable</p>
            )}
          </article>
        );
      })}
      <div className="flex justify-between">
        {offset > 0 && (
          <button className={action} onClick={() => changePage(offset - 30)}>
            Newer uploads
          </button>
        )}
        {list.data?.hasMore && (
          <button className={action} onClick={() => changePage(offset + 30)}>
            Older uploads
          </button>
        )}
      </div>
    </div>
  );
}
