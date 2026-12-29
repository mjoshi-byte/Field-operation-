import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { TrainerLine } from "./ojt-trainer";
import type { User } from "@workspace/api-client-react";

vi.mock("@/lib/session", () => ({ useRefreshAll: vi.fn() }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({}) }));
vi.mock("@workspace/api-client-react", () => ({
  useListUsers: () => ({ data: [
    { id: 1, name: "Supervisor", role: "supervisor", status: "active" },
    { id: 2, name: "Trainer A", role: "trainer", status: "active", city: "Pune" },
    { id: 3, name: "Trainer B", role: "trainer", status: "on_hold" },
  ] }),
  useUpdateUser: () => ({}),
}));

it("shows only active trainers, the saved selection and a read-only name for other staff", () => {
  vi.stubGlobal("React", React);
  try {
    const render = (trainerId: number | null, canEdit = true) => renderToStaticMarkup(React.createElement(TrainerLine, { fo: { trainerId, icId: 1 } as User, canEdit }));
    expect(render(2)).toContain('value="2" selected="">Trainer A');
    expect(render(2)).not.toMatch(/Supervisor|Trainer B/);
    expect(render(null)).toContain('selected="">Unassigned');
    expect(render(3)).toContain("Trainer unavailable");
    expect(render(2, false)).toContain("OJT trainer: Trainer A");
    expect(render(2, false)).not.toContain("select");
  } finally { vi.unstubAllGlobals(); }
});
