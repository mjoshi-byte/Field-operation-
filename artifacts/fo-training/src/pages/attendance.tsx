import { useState } from "react";
import {
  AttendanceCorrectionStatus,
  useGetAttendance,
  getGetAttendanceQueryKey,
  useCorrectAttendance,
  type Stage,
  type AttendanceRecord,
} from "@workspace/api-client-react";
import {
  Btn,
  PageTitle,
  ErrorState,
  LoadingList,
  inputCls,
} from "@/components/bits";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useRefreshAll, useSession } from "@/lib/session";
import { useToast } from "@/hooks/use-toast";
import { errMsg } from "@/lib/fmt";
import { downloadCsv, sheetSafe } from "@/lib/sheet-file";

const stageDay = (stage: Stage) =>
  new Date(
    Date.now() - (stage === "production" ? 9 : 0) * 3600000,
  ).toLocaleDateString("sv-SE", { timeZone: "Asia/Kolkata" });
const display = (s: string) => (s === "auto" ? "Restore automatic status" : s);
export function useDailyAttendance(day: string, stage: Stage) {
  const { userId, user } = useSession();
  const params = { day, stage };
  return useGetAttendance(params, {
    query: {
      queryKey: [...getGetAttendanceQueryKey(params), userId, user?.role],
      refetchInterval: 60000,
      refetchOnWindowFocus: true,
    },
  });
}

export function Attendance() {
  const { user } = useSession();
  const staff = user?.role !== "fo";
  const [stage, setStage] = useState<Stage>(user?.stage ?? "ojt");
  const [selected, setSelected] = useState("");
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState<number>();
  const latest = stageDay(stage);
  const day = selected || latest;
  const q = useDailyAttendance(day, stage);
  const rows =
    q.data?.records.filter((r) =>
      `${r.name} ${r.city} ${r.foCode}`
        .toLowerCase()
        .includes(search.toLowerCase().trim()),
    ) ?? [];
  const target = rows.find((r) => r.userId === editing);
  return (
    <div className="space-y-4">
      <PageTitle
        kicker={staff ? "Field Officers" : "My records"}
        title={staff ? "Attendance" : "My attendance"}
      />
      <div className="logcard space-y-4 p-4">
        <div className="flex flex-wrap items-end gap-3">
          <div className="flex gap-2">
            {(["ojt", "production"] as const).map((s) => (
              <button
                key={s}
                onClick={() => {
                  setStage(s);
                  setSelected("");
                  setSearch("");
                }}
                aria-pressed={s === stage}
                className="min-h-11 rounded-xl border-2 border-foreground px-4 font-bold aria-pressed:bg-foreground aria-pressed:text-background"
              >
                {s === "ojt" ? "OJT" : "Production"}
              </button>
            ))}
          </div>
          <label className="min-w-0 font-bold">
            {stage === "ojt" ? "Login date" : "Rig day"} (IST)
            <input
              type="date"
              className={inputCls}
              max={latest}
              value={day}
              onChange={(e) =>
                setSelected(e.target.value <= latest ? e.target.value : "")
              }
            />
          </label>
          {staff && (
            <label className="min-w-0 flex-1 basis-52 font-bold">
              Find FO
              <input
                type="search"
                className={inputCls}
                placeholder="Name, city or FO ID"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </label>
          )}
        </div>
        <p className="text-muted-foreground">
          {stage === "ojt"
            ? "Your first sign-in each calendar day marks attendance. Staying signed in overnight does not count."
            : "One video approved by QA or an admin marks the uploader present for the rig day (9 AM to 9 AM IST), even if approved later. Photos do not count."}
        </p>
      </div>
      {q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : !q.data ? (
        <LoadingList />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-3">
            {staff && (
              <strong className="mr-auto">
                {rows.filter((r) => r.status === "Present").length} of{" "}
                {rows.length} present
              </strong>
            )}
            <Btn
              variant="outline"
              onClick={() => q.refetch()}
              disabled={q.isFetching}
            >
              Refresh
            </Btn>
            {staff && (
              <Btn
                disabled={!rows.length}
                onClick={() =>
                  downloadCsv(`attendance-${stage}-${day}.csv`, [
                    [
                      "Date (IST)",
                      "Stage",
                      "FO ID",
                      "Name",
                      "City",
                      "Attendance",
                      "Source",
                      "Automatic record",
                    ],
                    ...rows.map((r) => [
                      day,
                      stage,
                      sheetSafe(r.foCode),
                      sheetSafe(r.name),
                      sheetSafe(r.city),
                      r.status,
                      r.manual ? "Manual" : "Automatic",
                      r.evidence,
                    ]),
                  ])
                }
              >
                Download CSV
              </Btn>
            )}
          </div>
          {!rows.length && <p>No matching records for this stage and date.</p>}
          <div className="divide-y rounded-xl bg-card">
            {rows.map((r) => (
              <section
                key={r.userId}
                className="flex flex-wrap items-center gap-3 p-4"
              >
                <div className="min-w-0 flex-1 basis-44 break-words">
                  <h2 className="font-bold">{r.name}</h2>
                  <p className="text-sm text-muted-foreground">
                    {r.foCode} · {r.city}
                  </p>
                </div>
                <div className="flex-1 basis-48">
                  <strong
                    className={r.status === "Present" ? "text-primary" : ""}
                  >
                    {r.status}
                  </strong>
                  {r.manual && (
                    <span className="ml-2 text-xs font-bold uppercase">
                      Manual
                    </span>
                  )}
                  {r.evidence !== r.status && (
                    <p className="text-sm text-muted-foreground">
                      {r.evidence}
                    </p>
                  )}
                </div>
                {q.data.canEdit && (
                  <Btn variant="outline" onClick={() => setEditing(r.userId)}>
                    Edit
                  </Btn>
                )}
              </section>
            ))}
          </div>
          {target && q.data.canEdit && (
            <EditAttendance
              key={`${day}-${stage}-${editing}`}
              record={target}
              day={day}
              stage={stage}
              close={() => setEditing(undefined)}
            />
          )}
        </>
      )}
    </div>
  );
}
function EditAttendance({
  record,
  day,
  stage,
  close,
}: {
  record: AttendanceRecord;
  day: string;
  stage: Stage;
  close: () => void;
}) {
  const [status, setStatus] = useState<AttendanceCorrectionStatus | "">("");
  const [reason, setReason] = useState("");
  const save = useCorrectAttendance();
  const refresh = useRefreshAll();
  const { toast } = useToast();
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v && !save.isPending) close();
      }}
    >
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Edit attendance · {record.name}</DialogTitle>
        </DialogHeader>
        <p>
          {stage === "ojt" ? "OJT" : "Production"} · {day} · {record.status}
        </p>
        <label className="font-bold">
          Status
          <select
            className={inputCls}
            value={status}
            onChange={(e) =>
              setStatus(e.target.value as AttendanceCorrectionStatus)
            }
          >
            <option disabled value="">
              Choose status
            </option>
            {Object.values(AttendanceCorrectionStatus).map((s) => (
              <option value={s} key={s}>
                {display(s)}
              </option>
            ))}
          </select>
        </label>
        <label className="font-bold">
          Reason
          <textarea
            className={inputCls}
            maxLength={300}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </label>
        {save.isError && (
          <p role="alert" className="text-destructive">
            {errMsg(save.error)}
          </p>
        )}
        <Btn
          disabled={status === "" || !reason.trim() || save.isPending}
          onClick={() => {
            if (status !== "")
              save.mutate(
                { data: { day, stage, userId: record.userId, status, reason } },
                {
                  onSuccess: () => {
                    refresh();
                    close();
                    toast({ title: "Attendance saved" });
                  },
                },
              );
          }}
        >
          {save.isPending ? "Saving…" : "Save attendance"}
        </Btn>
        {!!record.history.length && (
          <h3 className="font-bold">Change history</h3>
        )}
        {record.history.map((h, i) => (
          <div key={i} className="break-words border-t pt-2 text-sm">
            <b>{display(h.status)}</b> · {h.editor} ·{" "}
            {new Date(h.time).toLocaleString("en-IN", {
              timeZone: "Asia/Kolkata",
            })}{" "}
            IST<p>{h.reason}</p>
          </div>
        ))}
      </DialogContent>
    </Dialog>
  );
}
