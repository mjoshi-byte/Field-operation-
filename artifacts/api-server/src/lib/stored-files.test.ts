import { afterEach, expect, it, vi } from "vitest";
import { ObjectStorageService, objectStorageClient } from "./objectStorage";
import { canRead, deleteStored, removeFiles } from "./stored-files";
import { fileHeaders } from "./media-types";

const items: { filePath: string; previewPath?: string }[] = [];
const media: { objectPath: string }[] = [];
vi.mock("./upload-quota", () => ({ reserveUpload: vi.fn(), releaseUpload: vi.fn() }));
vi.mock("@workspace/db", () => ({
  libraryItemsTable: { filePath: "filePath", previewPath: "previewPath" },
  rigMediaTable: { objectPath: "objectPath" },
  db: { select: () => ({ from: (table: { objectPath?: string }) => ({
    where: (match: () => boolean) => (table.objectPath ? media : items).filter(match),
  }) }) },
}));
vi.mock("drizzle-orm", () => ({
  eq: (key: string, path: string) => (row: Record<string, string>) => row[key] === path,
  or: (...filters: ((row: unknown) => boolean)[]) => (row: unknown) => filters.some(f => f(row)),
}));
vi.mock("./logger", () => ({ logger: { warn: vi.fn() } }));

afterEach(() => {
  vi.restoreAllMocks();
  items.length = media.length = 0;
});

const service = new ObjectStorageService();
const path = "/objects/incoming/rig/17/14176338-e74d-4df4-b45a-ea164917f961";
const type = "image/jpeg";
function mockBucket() {
  vi.spyOn(service, "getPrivateObjectDir").mockReturnValue("/bucket/private");
  const meta = { size: "5", contentType: type, generation: "123", metadata: { expectedType: type, expectedSize: "5" } };
  const source = {
    createResumableUpload: vi.fn(async () => ["session"]),
    getMetadata: vi.fn(async () => [meta]), copy: vi.fn(async () => {}),
    delete: vi.fn(async () => {}),
  };
  const target = { delete: vi.fn(async () => {}) };
  const file = vi.fn((name: string) => name.startsWith("private/incoming/") ? source : target);
  vi.spyOn(objectStorageClient, "bucket").mockReturnValue({ file } as never);
  return { source, target, file, meta };
}

it("issues create-only sessions with purpose, owner, type and size", async () => {
  const { source, file } = mockBucket();
  const session = await service.startTransfer("library", 4, type, 5);
  expect(session.objectPath).toMatch(/^\/objects\/incoming\/library\/4\//);
  expect(file).toHaveBeenCalledWith(session.objectPath.replace("/objects/", "private/"));
  expect(source.createResumableUpload).toHaveBeenCalledWith(expect.objectContaining({
    metadata: { contentType: type, contentLength: 5, metadata: { expectedType: type, expectedSize: "5" } },
    preconditionOpts: { ifGenerationMatch: 0 },
  }));
});

it("rejects wrong owner, wrong feature, legacy and noncanonical paths before storage", async () => {
  const { file } = mockBucket();
  for (const value of [path.replace("17/", "18/"), path.replace("rig", "library"), path.replace("incoming/rig/17", "uploads"), path + "/..", path.replace("incoming", "accepted")]) {
    await expect(service.consumeUpload(value, "rig", 17, type, 8)).rejects.toMatchObject({ status: 400 });
  }
  await expect(service.consumeUpload(path, "library", 17, type, 8)).rejects.toMatchObject({ status: 400 });
  expect(file).not.toHaveBeenCalled();
});

it("rejects mismatched storage metadata before publishing a copy", async () => {
  const { meta, source } = mockBucket();
  meta.contentType = "text/plain";
  await expect(service.consumeUpload(path, "rig", 17, type, 8)).rejects.toThrow(/type or size/);
  meta.contentType = type;
  meta.size = "6";
  await expect(service.consumeUpload(path, "rig", 17, type, 8)).rejects.toThrow(/type or size/);
  expect(source.copy).not.toHaveBeenCalled();
  expect(source.delete).toHaveBeenCalledTimes(2);
  expect(source.delete).toHaveBeenCalledWith({ ifGenerationMatch: "123" });
});

it("publishes only the copy that consumed the generation, discarding the racing copy", async () => {
  const { source, target } = mockBucket();
  source.delete.mockResolvedValueOnce(undefined).mockRejectedValueOnce({ code: 404 });
  const consume = () => service.consumeUpload(path, "rig", 17, type, 8);
  const result = await Promise.allSettled([consume(), consume()]);
  expect(result.filter(r => r.status === "fulfilled")).toEqual([{ status: "fulfilled", value: { size: 5, objectPath: expect.stringMatching(/^\/objects\/accepted\/rig\//) } }]);
  expect(source.delete).toHaveBeenCalledWith({ ifGenerationMatch: "123" });
  expect(target.delete).toHaveBeenCalledTimes(1);
});

it("keeps originals, previews and other rig references until the last record is gone", async () => {
  const deleted = vi.fn();
  const lookup = vi.spyOn(ObjectStorageService.prototype, "getObjectEntityFile").mockResolvedValue({ delete: deleted } as never);
  items.push({ filePath: "original", previewPath: "preview" });
  media.push({ objectPath: "other" });
  await removeFiles([{ filePath: "original", previewPath: "preview" }]);
  await deleteStored("other");
  expect(lookup).not.toHaveBeenCalled();
  items.length = 0;
  await removeFiles([{ filePath: "original", previewPath: "preview" }]);
  expect(deleted).toHaveBeenCalledTimes(2);
});

it("requires current Library visibility or rig access and denies orphaned paths", () => {
  const fo = { id: 17, role: "fo" } as const;
  const restricted = { items: [{ supervisorOnly: true }], media: [] };
  const rig = { items: [], media: [{ id: 2, userId: 17 }] };
  expect(canRead(fo, { items: [], media: [] })).toBe(false);
  expect(canRead(fo, restricted)).toBe(false);
  expect(canRead(fo, { ...rig, items: restricted.items })).toBe(false);
  expect(canRead({ ...fo, role: "trainer" }, restricted)).toBe(true);
  expect(canRead(fo, rig)).toBe(true);
  expect(canRead({ ...fo, id: 18 }, rig)).toBe(false);
  expect(canRead({ id: 18, role: "supervisor" }, rig)).toBe(true);
});

it("only renders known media inline and sandboxes even unnamed responses", () => {
  for (const type of [undefined, "image/svg+xml", "text/html", "image/png; other", "application/octet-stream"]) {
    expect(fileHeaders(type, undefined, false)).toMatchObject({
      "Content-Type": "application/octet-stream", "Content-Disposition": "attachment",
      "Content-Security-Policy": "sandbox; default-src 'none'", "X-Content-Type-Options": "nosniff",
    });
  }
  expect(fileHeaders("video/mp4", "movie.mp4", false)["Content-Disposition"]).toMatch(/^inline/);
  expect(fileHeaders(type, "photo.jpg", true)["Content-Disposition"]).toMatch(/^attachment/);
});

it("sweeps only old incoming UUID objects and pins the generation", async () => {
  vi.spyOn(service, "getPrivateObjectDir").mockReturnValue("/bucket/private");
  const remove = vi.fn();
  const incoming = path.replace("/objects/", "private/");
  const old = { timeCreated: new Date(0).toISOString(), generation: "5" };
  const getFilesStream = vi.fn(() => [
    { name: incoming, metadata: old, delete: remove },
    { name: incoming.replace("incoming", "accepted"), metadata: old, delete: remove },
    { name: incoming + "/bad", metadata: old, delete: remove },
    { name: incoming, metadata: { ...old, timeCreated: new Date().toISOString() }, delete: remove },
  ]);
  vi.spyOn(objectStorageClient, "bucket").mockReturnValue({ getFilesStream } as never);
  await service.sweepUntracked();
  expect(getFilesStream).toHaveBeenCalledWith({ prefix: "private/incoming/" });
  expect(remove.mock.calls).toEqual([[{ ifGenerationMatch: "5" }]]);
});
