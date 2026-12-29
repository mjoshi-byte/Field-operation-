import { vi, it, expect } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { FoRigMedia } from "./rig-media";
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({}) }));
vi.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({}) }));
vi.mock("@/components/bits", () => ({}));
vi.mock("@/components/library-browser", () => ({}));
vi.mock("@workspace/api-client-react", () => ({
  getGetMyRigsQueryKey: () => [],
  getGetRigMediaConfigQueryKey: () => [],
  getGetRigMediaStatusQueryKey: () => [],
  useGetRigMediaConfig: () => ({
    data: {
      cities: [],
      icNames: { Nagpur: ["Supervisor One"] },
      mediaTypes: [
        { key: "pre_check", label: "Pre-check", kind: "video" },
        { key: "pre_pack", label: "Pre-pack", kind: "video" },
      ],
    },
  }),
  useGetMyRigs: () => ({
    isSuccess: true,
    data: { rigDay: "2026-12-29", rigs: [] },
  }),
  useGetRigMediaStatus: (_p: unknown, o: { query: { enabled: boolean } }) => ({
    data: o.query.enabled
      ? {
          rigDay: "2026-12-29",
          items: [
            {
              id: 10,
              mediaType: "pre_check",
              kind: "video",
              hasFile: true,
              status: "pending",
              dateFolder: "2026-12-29",
              createdAt: "2026-12-29T05:00:00Z",
            },
          ],
          closesAt: "2026-12-30T03:30:00Z",
        }
      : undefined,
  }),
}));
it("shows existing videos under old names but requires a supervisor to add another", () => {
  vi.stubGlobal("React", React);
  try {
    for (const icName of ["Old name", "Supervisor One", "SUPERVISOR  ONE"]) {
      vi.stubGlobal("localStorage", {
        getItem: () => JSON.stringify({ city: "Nagpur", ic: "1", icName }),
      });
      const html = renderToStaticMarkup(React.createElement(FoRigMedia));
      expect(html).toContain("button-open-pre_check");
      expect(html).not.toContain("button-upload-pre_check");
      expect(html.includes("button-upload-pre_pack")).toBe(
        icName !== "Old name",
      );
    }
  } finally {
    vi.unstubAllGlobals();
  }
});
