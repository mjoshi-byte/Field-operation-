import { expect, it, vi } from "vitest";
import { sendPending } from "./notify";
import { canSendEmail, googleFetch } from "./google";

vi.mock("@workspace/db", () => ({}));
vi.mock("./google", () => ({ canSendEmail: vi.fn(async () => true), googleFetch: vi.fn(async () => Response.json({})) }));
vi.mock("./logger", () => ({ logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() } }));
const message = { subject: "Test", html: "Test" };
const addresses = Array.from({ length: 91 }, (_, i) => `fo${i}@example.test`);

it("checkpoints each batch before proceeding, so a restart resumes at the next recipient", async () => {
  const checkpoint = vi.fn().mockRejectedValueOnce(new Error("interrupted after save"));
  await expect(sendPending(addresses, message, checkpoint)).rejects.toThrow("interrupted");
  expect(googleFetch).toHaveBeenCalledTimes(1);
  expect(checkpoint).toHaveBeenCalledWith(addresses.slice(90), 90, null);
  await sendPending(checkpoint.mock.calls[0][0], message, checkpoint);
  expect(checkpoint).toHaveBeenLastCalledWith([], 1, null);
});

it("keeps failed batches pending without losing later successes", async () => {
  vi.mocked(canSendEmail).mockResolvedValueOnce(false);
  const checkpoint = vi.fn();
  await sendPending(addresses, message, checkpoint);
  expect(checkpoint).toHaveBeenNthCalledWith(1, addresses, 0, expect.stringMatching(/Gmail/));
  expect(checkpoint).toHaveBeenLastCalledWith(addresses.slice(0, 90), 1, expect.stringMatching(/Gmail/));
});
