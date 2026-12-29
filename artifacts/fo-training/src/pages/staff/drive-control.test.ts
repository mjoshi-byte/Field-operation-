import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { vi, expect, it } from "vitest";
import { StaffRigMedia } from "./rig-media";
const state = vi.hoisted(() => ({
  role: "qa",
  connected: false,
  email: "qa@example.org",
}));
vi.mock("@/lib/session", () => ({ useSession: () => ({ user: state }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({}) }));
vi.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({}) }));
vi.mock("@/components/bits", () => ({ SkeletonBlock: () => null }));
vi.mock("@/components/library-browser", () => ({ fmtBytes: () => "" }));
vi.mock("@/lib/fmt", () => ({ fmtDateTime: () => "" }));
vi.mock("@/pages/fo/rig-media", () => ({ Kicker: "div", RIG: {} }));
vi.mock("@workspace/api-client-react", () => ({
  useGetRigMediaConfig: () => ({
    data: {
      cities: [],
      icNames: {},
      reviewerDriveEmail: state.connected ? state.email : undefined,
    },
  }),
  getGetRigMediaConfigQueryKey: () => [],
  useListRigMedia: () => ({
    data: {
      items: ["video", "photo"].map((kind, id) => ({
        id,
        kind,
        status: "pending",
        hasFile: true,
      })),
    },
  }),
  getListRigMediaQueryKey: () => [],
  useCheckRigDriveAccess: () => ({}),
  useApproveRigMedia: () => ({}),
  useRejectRigMedia: () => ({}),
}));
it("uses only shared Drive for video and photo approval and hides controls for watchers", () => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("window", { location: { search: "?drive=email" } });
  const render = () => renderToStaticMarkup(React.createElement(StaffRigMedia));
  try {
    for (const connected of [false, true]) {
      state.connected = connected;
      const shared = render();
      expect(shared).toContain("Shared Drive ·");
      expect(shared).not.toMatch(/Connect my Drive|Reconnect Drive|verified Google email/);
      expect(shared).toContain("Check company folder");
      expect(shared).toContain("Check all city folders");
      expect(shared.match(/Approve &amp; send to Drive/g)).toHaveLength(2);
    }
    state.role = "admin";
    expect(render()).toContain("Shared Drive ·");
    expect(render()).not.toContain("Reconnect Drive");
    for (const role of ["supervisor", "viewer"]) {
      state.role = role;
      expect(render()).toContain("View only:");
      expect(render()).toContain("link-rig-drive-all");
      expect(render()).not.toMatch(/Shared Drive ·|button-check-drive-access|button-check-all-city-folders|button-rig-approve|button-rig-reject|Reconnect Drive/);
    }
  } finally {
    state.role = "qa";
    state.connected = false;
    vi.unstubAllGlobals();
  }
});
