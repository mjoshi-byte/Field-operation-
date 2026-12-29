import type { QueryClient } from "@tanstack/react-query";
import {
  getGetMyRigHistoryQueryKey,
  getGetMyRigsQueryKey,
  getGetRigMediaStatusQueryKey,
  type MyRigs,
  type RigMediaItem,
  type RigMediaStatus,
} from "@workspace/api-client-react";

// Use the confirmed server row immediately. Slow refreshes must not block the next upload.
export function showSubmittedRig(client: QueryClient, item: RigMediaItem) {
  const { city, icNumber, dateFolder, shift, icName, createdAt } = item;
  const prepend = (rows: RigMediaItem[]) => [
    item,
    ...rows.filter((r) => r.id !== item.id),
  ];
  const mine = { queryKey: getGetMyRigsQueryKey() };
  void client.cancelQueries(mine);
  client.setQueriesData<MyRigs>(mine, (data) => {
    if (!data || data.rigDay !== dateFolder) return data;
    const rig = data.rigs.find(
      (r) => r.city === city && r.icNumber === icNumber,
    );
    const updated = {
      city,
      icNumber,
      shift,
      icName,
      lastAt: createdAt,
      items: prepend(rig?.items ?? []),
    };
    return { ...data, rigs: [updated, ...data.rigs.filter((r) => r !== rig)] };
  });
  for (const s of ["day", "night"] as const) {
    const checklist = {
      queryKey: getGetRigMediaStatusQueryKey({ city, shift: s, icNumber }),
    };
    void client.cancelQueries(checklist);
    client.setQueriesData<RigMediaStatus>(checklist, (data) =>
      data?.rigDay === dateFolder
        ? { ...data, items: prepend(data.items) }
        : data,
    );
    void client.invalidateQueries(checklist);
  }
  void client.invalidateQueries(mine);
  void client.invalidateQueries({ queryKey: getGetMyRigHistoryQueryKey() });
}
