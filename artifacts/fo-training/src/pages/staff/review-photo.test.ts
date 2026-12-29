// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { ReviewPhoto } from "./review-photo";

it("opens photos, zooms, resets, expands and closes", async () => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const click = async (label: string) =>
    act(async () => {
      document
        .querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!
        .click();
    });
  try {
    await act(async () =>
      root.render(
        React.createElement(ReviewPhoto, {
          src: "photo.jpg",
          label: "Armband",
        }),
      ),
    );
    await click("Enlarge Armband");
    const img = document.querySelector<HTMLImageElement>(
      '[role="dialog"] img',
    )!;
    expect(img.style.width).toBe("100%");
    await click("Zoom in");
    expect(img.style.width).toBe("150%");
    await click("Zoom out");
    expect(img.style.width).toBe("100%");
    await click("Zoom in");
    await act(async () => {
      document.querySelectorAll("button").forEach((b) => {
        if (b.textContent === "Reset") b.click();
      });
    });
    expect(img.style.width).toBe("100%");
    await click("Full screen");
    expect(img.closest('[role="dialog"]')?.classList.contains("w-screen")).toBe(
      true,
    );
    await click("Exit full screen");
    await click("Close photo");
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
