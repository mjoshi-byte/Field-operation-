import { expect, it } from "vitest";
import { currentRigItems, rigDayWindow, rigUploadKey } from "./rig-day";

it("resets the same IC exactly at 9 AM IST across a year boundary", () => {
  const before = rigDayWindow(Date.parse("2027-01-01T08:59:59.999+05:30"));
  const after = rigDayWindow(Date.parse("2027-01-01T09:00:00+05:30"));
  expect(before.day).toBe("2026-12-31");
  expect(after.day).toBe("2027-01-01");
  expect(after.start).toEqual(before.end);
  expect(rigUploadKey(before.day, "Pune", "IC-1")).not.toBe(rigUploadKey(after.day, "Pune", "IC-1"));
});

it("keeps yesterday’s pending file out of today's checklist without deleting it", () => {
  const uploads = ["2026-12-28", "2026-12-29"].map(dateFolder => ({ dateFolder, status: "pending", mediaType: "pre_check" }));
  expect(currentRigItems("2026-12-29", uploads)).toEqual([uploads[1]]);
  expect(currentRigItems("2026-12-30", uploads)).toEqual([]);
  expect(uploads).toHaveLength(2);
});
