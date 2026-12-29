import { QueryClient } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import {
  getGetMyRigsQueryKey,
  getGetRigMediaStatusQueryKey,
  type RigMediaItem,
} from "@workspace/api-client-react";
import { transferParts } from "./rig-transfer";
import { showSubmittedRig } from "./rig-confirmation";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
it("queries storage and continues from the last confirmed byte after disconnect", async () => {
  vi.useFakeTimers();
  const ranges: string[] = [];
  vi.stubGlobal(
    "XMLHttpRequest",
    class {
      upload = {};
      status = 308;
      onload = vi.fn();
      onerror = vi.fn();
      onloadend = vi.fn();
      open() {}
      setRequestHeader(_key: string, value: string) {
        ranges.push(value);
      }
      getResponseHeader() {
        return "bytes=0-4194303";
      }
      send() {
        if (ranges.length === 1) this.onerror();
        else {
          if (ranges.length === 3) this.status = 200;
          this.onload();
        }
        this.onloadend();
      }
    },
  );
  const progress = vi.fn();
  const run = transferParts(
    "test",
    new File([new Uint8Array(9 * 1024 ** 2)], "test.mp4"),
    progress,
  );
  await vi.advanceTimersByTimeAsync(1100);
  await run;
  expect(ranges).toEqual([
    "bytes 0-8388607/9437184",
    "bytes */9437184",
    "bytes 4194304-9437183/9437184",
  ]);
  expect(progress).toHaveBeenLastCalledWith(1);
});
it("updates the correct rig and both shifts immediately without changing prior days", () => {
  const client = new QueryClient();
  const day = "2026-12-29";
  const city = "Nagpur",
    icNumber = "IC-2";
  const item = {
    id: 22,
    city,
    icNumber,
    shift: "day",
    dateFolder: day,
    status: "pending",
  } as RigMediaItem;
  const mine = [...getGetMyRigsQueryKey(), day];
  client.setQueryData(mine, { rigDay: day, rigs: [] });
  const keys = (["day", "night"] as const).map((shift) =>
    getGetRigMediaStatusQueryKey({ city, icNumber, shift }),
  );
  for (const key of keys) {
    client.setQueryData([...key, day], { rigDay: day, items: [] });
    client.setQueryData([...key, "old"], { rigDay: "old", items: [] });
  }
  showSubmittedRig(client, item);
  showSubmittedRig(client, item);
  expect(client.getQueryData(mine)).toMatchObject({
    rigs: [{ icNumber, items: [item] }],
  });
  for (const key of keys) {
    expect(client.getQueryData([...key, day])).toMatchObject({ items: [item] });
    expect(client.getQueryData([...key, "old"])).toMatchObject({ items: [] });
  }
  client.clear();
});
