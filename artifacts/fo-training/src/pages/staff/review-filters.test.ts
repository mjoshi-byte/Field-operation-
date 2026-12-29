// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { StaffReviews } from "./main";

const queue = vi.hoisted(() => vi.fn());
vi.mock("@workspace/api-client-react", async (original) => ({
  ...await original<typeof import("@workspace/api-client-react")>(),
  useGetReviewQueue: queue,
}));

it("filters submitted days in queue order and distinguishes no matches from an empty queue", () => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  const root = createRoot(host);
  const days = [[4, 2, 1], [2, 0, 0], [3, 0, 2], [1, 1, 0]].map(([dayNumber, photoCount, videoCount]) => ({
    userId: 1, userName: "Test FO", dayNumber, photoCount, videoCount, submittedAt: new Date().toISOString(),
  }));
  function render(data: typeof days) {
    queue.mockReturnValue({ data });
    act(() => root.render(React.createElement(StaffReviews)));
  }
  function choose(label: string) {
    const button = Array.from(host.querySelectorAll("button")).find(b => b.textContent === label)!;
    act(() => button.click());
    expect(button.getAttribute("aria-pressed")).toBe("true");
  }
  const rows = () => Array.from(host.querySelectorAll<HTMLElement>('[data-testid^="button-review-"]'),
    row => Number(row.dataset.testid?.split("-").pop()));
  try {
    render(days);
    expect(rows()).toEqual([4, 2, 3, 1]);
    choose("With videos");
    expect(rows()).toEqual([4, 3]);
    choose("With photos");
    expect(rows()).toEqual([4, 1]);
    choose("No attachments");
    expect(rows()).toEqual([2]);
    render(days.slice(2));
    expect(host.textContent).toContain("No matching days");
    expect(host.textContent).not.toContain("Nothing to review");
    choose("All days");
    expect(rows()).toEqual([3, 1]);
    render([]);
    expect(host.textContent).toContain("Nothing to review");
    expect(host.textContent).not.toContain("No matching days");
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
