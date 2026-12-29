// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { expect, it, vi } from "vitest";
import { getGetOjtProgressQueryKey, type OjtProgress } from "@workspace/api-client-react";
import { transferParts } from "@/lib/rig-transfer";
import { useDayEvidence } from "./ojt-evidence";

vi.mock("@/lib/rig-transfer", () => ({ transferParts: vi.fn() }));
vi.mock("@workspace/api-client-react", () => ({
  getGetOjtProgressQueryKey: () => ["test"],
  startOjtEvidence: async () => ({ ready: false, uploadURL: "session" }),
  finishOjtEvidence: vi.fn(),
  removeOjtEvidence: vi.fn(),
  getOpenOjtEvidenceUrl: () => "/private",
}));

function TestDay() {
  const { data } = useQuery<OjtProgress>({ queryKey: getGetOjtProgressQueryKey(1), enabled: false });
  const evidence = useDayEvidence(data, 1, true);
  return React.createElement(
    "div",
    {},
    evidence.render("a"),
    evidence.extra,
    React.createElement("button", { disabled: evidence.incomplete }, "Submit"),
  );
}

it("blocks submission during transfer and failure, retries, previews and removes the saved file", async () => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const client = new QueryClient();
  client.setQueryData(getGetOjtProgressQueryKey(1), {
    userId: 1,
    attemptNumber: 1,
    evidence: [],
    days: [{ dayNumber: 1, items: [{ subcheckIds: ["a"], title: "Group", subchecks: ["Step"] }] }],
  });
  const button = (label: string) =>
    Array.from(host.querySelectorAll("button")).find((b) => b.textContent?.startsWith(label))!;
  let fail!: () => void;
  vi.mocked(transferParts).mockImplementationOnce(async (_, __, progress) => {
    progress(0.4);
    await new Promise((_, reject) => {
      fail = () => reject(new Error("Interrupted"));
    });
  });
  try {
    await act(async () =>
      root.render(React.createElement(QueryClientProvider, { client }, React.createElement(TestDay))),
    );
    expect(host.querySelectorAll("input[capture]")).toHaveLength(2);
    const input = host.querySelector("input[multiple]")!;
    Object.defineProperty(input, "files", { value: [new File(["photo"], "test.jpg", { type: "image/jpeg" })] });
    await act(async () => {
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(host.textContent).toContain("40%");
    expect(button("Submit").disabled).toBe(true);
    await act(async () => fail());
    expect(host.textContent).toContain("Interrupted");
    expect(button("Submit").disabled).toBe(true);
    await act(async () => {
      button("Retry").click();
      await new Promise((r) => setTimeout(r, 10));
    });
    expect(button("Submit").disabled).toBe(false);
    await act(async () => button("Preview").click());
    expect(host.querySelector("img")?.getAttribute("src")).toBe("/private");
    await act(async () => {
      button("Remove").click();
      await new Promise((r) => setTimeout(r, 10));
    });
    expect(host.textContent).not.toContain("test.jpg");
    // A second session started a transfer. A refreshed day must still block submission.
    await act(async () => {
      client.setQueryData<OjtProgress>(
        getGetOjtProgressQueryKey(1),
        (old) =>
          old && {
            ...old,
            evidence: [
              {
                id: "other",
                dayNumber: 1,
                attemptNumber: 1,
                subcheckId: "removed",
                label: "Old check",
                name: "other.mp4",
                contentType: "video/mp4",
                size: 200,
                ready: false,
              },
            ],
          },
      );
      await new Promise((r) => setTimeout(r, 10));
    });
    expect(button("Submit").disabled).toBe(true);
    expect(host.textContent).toContain("Old check");
    expect(host.textContent).toContain("Incomplete");
  } finally {
    await act(async () => root.unmount());
    host.remove();
    client.clear();
    vi.unstubAllGlobals();
  }
});
