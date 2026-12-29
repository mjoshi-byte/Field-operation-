import { useListUsers, useUpdateUser, type User } from "@workspace/api-client-react";
import { useRefreshAll } from "@/lib/session";
import { useToast } from "@/hooks/use-toast";
import { errMsg } from "@/lib/fmt";
import { Field, inputCls } from "./bits";

export const activeTrainer = (u: User) => u.role === "trainer" && u.status === "active";

export function trainerLabel(id: User["trainerId"], trainer?: User) {
  return !id ? "Unassigned" : trainer && activeTrainer(trainer) ? trainer.name : "Trainer unavailable";
}

export function TrainerSelect({ value, onChange, testId, disabled, exclude, label = "OJT trainer" }: {
  label?: string;
  value: string; onChange: (v: string) => void; testId: string; disabled?: boolean; exclude?: number;
}) {
  const users = useListUsers();
  const trainers = (users.data ?? []).filter(u => activeTrainer(u) && u.id !== exclude);
  const unavailable = value && !trainers.some(t => String(t.id) === value);
  return (
    <Field label={label} hint={users.isError ? "Could not load trainers" : users.data && !trainers.length ? "No active trainers" : undefined}>
      <select aria-label={label} className={inputCls} data-testid={testId} disabled={disabled || !users.data}
        value={value} onChange={e => onChange(e.target.value)}>
        <option value="">Unassigned</option>
        {unavailable && <option disabled value={value}>{users.isLoading ? "Loading…" : "Trainer unavailable"}</option>}
        {trainers.map(t => <option key={t.id} value={t.id}>{t.name} · {t.email || t.city}</option>)}
      </select>
    </Field>
  );
}

export function TrainerLine({ fo, canEdit }: { fo: User; canEdit: boolean }) {
  const users = useListUsers();
  const update = useUpdateUser();
  const refresh = useRefreshAll();
  const { toast } = useToast();
  if (!canEdit) return <p className="mt-2 text-sm">OJT trainer: {users.isLoading ? "Loading…" : trainerLabel(fo.trainerId, users.data?.find(u => u.id === fo.trainerId))}</p>;
  return (
    <div className="mt-3 max-w-xs">
      <TrainerSelect testId="select-fo-trainer" disabled={update.isPending} value={String(fo.trainerId ?? "")}
        onChange={v => update.mutate({ userId: fo.id, data: { trainerId: v ? Number(v) : null } }, {
          onSuccess: async () => { await refresh(); toast({ title: v ? "Trainer saved" : "Trainer removed" }); },
          onError: e => toast({ title: "Could not save trainer", description: errMsg(e), variant: "destructive" }),
        })} />
    </div>
  );
}
