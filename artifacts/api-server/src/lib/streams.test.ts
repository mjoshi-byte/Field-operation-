import { EventEmitter, once } from "node:events";
import { PassThrough } from "node:stream";
import type { Request, Response } from "express";
import { expect, it, vi } from "vitest";
import { ObjectStorageService } from "./objectStorage";
import { sendObject } from "../routes/storage";
import { watchRigUploads } from "./rig-events";

vi.mock("@workspace/db", () => ({
  rigMediaTable: { id: 1 },
  db: { select: () => ({ from: () => ({ orderBy: () => ({ limit: async () => [] }) }) }) },
}));

it("destroys a storage read when the download disconnects", async () => {
  const source = new PassThrough();
  const res = Object.assign(new PassThrough(), { setHeader: vi.fn() });
  const lookup = vi.spyOn(ObjectStorageService.prototype, "getObjectEntityFile").mockResolvedValue({
    getMetadata: async () => [{ size: 100000000 }], createReadStream: () => source,
  } as never);
  try {
    await sendObject({ headers: {}, method: "GET", log: { error: vi.fn() } } as unknown as Request,
      res as unknown as Response, "file", undefined, false);
    expect(source.destroyed).toBe(false);
    res.destroy();
    await once(res, "close");
    expect(source.destroyed).toBe(true);
  } finally { lookup.mockRestore(); }
});

it("bounds live updates by reviewer and instance, releases slots and drops slow consumers", () => {
  const connections: EventEmitter[] = [];
  function open(id: number, writable = true) {
    const response = Object.assign(new EventEmitter(), {
      status: vi.fn().mockReturnThis(), set: vi.fn().mockReturnThis(), json: vi.fn(),
      write: vi.fn(() => writable), destroy: vi.fn(() => response.emit("close")),
    });
    connections.push(response);
    watchRigUploads(response as unknown as Response, id);
    return response;
  }
  try {
    expect(open(1, false).destroy).toHaveBeenCalled();
    const first = open(1);
    for (let i = 0; i < 3; i++) open(1);
    expect(open(1).status).toHaveBeenCalledWith(429);
    first.emit("close");
    expect(open(1).write).toHaveBeenCalled();
    for (let i = 0; i < 196; i++) open(2 + i);
    expect(open(500).status).toHaveBeenCalledWith(429);
  } finally { connections.forEach(c => c.emit("close")); }
});
