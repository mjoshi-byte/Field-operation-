import type { Request, Response as ExpressResponse } from "express";
import type { RigMediaRow } from "@workspace/db";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionData } from "../lib/auth";
import { HttpError, logActivity } from "../lib/http";
import { connectReviewer, reviewer, reviewerClient, reviewerGrant } from "../lib/reviewer-drive";
import { logger } from "../lib/logger";
import * as rigMedia from "../lib/rig-media";
import { RIG_CITIES, RIG_DRIVE_ROOT, syncSheet } from "../lib/rig-media";
import router, { dayResult } from "./rig-media";

// Keep the Express router, OAuth checks, Drive copy and Sheet sync real.
// Only replace the boundaries; no server, credentials or database required.
const sessions = new Map<string, SessionData>();
vi.mock("../lib/auth", () => ({
  getSessionId: (req: Request) => req.cookies.sid,
  getSession: (sid: string) => sessions.get(sid),
  updateSession: (sid: string, data: SessionData) => sessions.set(sid, data),
}));
vi.mock("../lib/http", async importOriginal => ({
  ...await importOriginal<typeof import("../lib/http")>(),
  logActivity: vi.fn(),
}));
vi.mock("../lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("./storage", () => ({}));
const deleted = vi.fn();
const metadata = vi.fn((): { size: number; contentEncoding?: string }[] => [{ size: 1 }]);
const stream = vi.fn(() => [Buffer.from("x")]);
vi.mock("../lib/objectStorage", () => ({
  ObjectStorageService: class {
    getObjectEntityFile(path: string) {
      return {
        getMetadata: metadata,
        createReadStream: stream,
        delete: () => deleted(path),
      };
    }
  },
}));

// Evaluate the approval claim against individual rows, even when requests overlap.
type Row = Partial<RigMediaRow>;
type Filter = (row: Row) => boolean;
const rows: Row[] = [];
vi.mock("drizzle-orm", () => ({
  sql: String.raw,
  isNotNull: () => true,
  isNull: (key: keyof Row) => (r: Row) => r[key] == null,
  lt: (key: "savingHeartbeatAt" | "reviewedAt", cutoff: Date) => (r: Row) => r[key] != null && r[key]! < cutoff,
  eq: (key: keyof Row, value: unknown) => (r: Row) => r[key] === value,
  inArray: (key: keyof Row, values: unknown[]) => (r: Row) => values.includes(r[key]),
  or: (...filters: Filter[]) => (r: Row) => filters.some(f => f(r)),
  and: (...filters: Filter[]) => (r: Row) => filters.every(f => f(r)),
}));
vi.mock("@workspace/db", () => ({
  usersTable: { name: "name", role: "role", status: "status" },
  libraryItemsTable: new Proxy({}, { get: (_, key) => key }),
  rigMediaTable: new Proxy({}, { get: (_, key) => key }),
  db: {
    transaction<T>(fn: (tx: unknown) => T) { return fn(this); },
    execute: vi.fn(),
    selectDistinct: (fields: {name?: string}) => ({ from: () => ({ where: () => fields.name
      ? [{name: "Supervisor One"}, {name: " SUPERVISOR  ONE "}]
      : [{city:"Pune", icName:"supervisor one"}, {city:"Pune",icName:"Other Name"},
         {city:"Salem",icName:"OTHER NAME"}, {city:"Pune",icName:"other  name"}] }) }),
    // A later update must not erase the original path from a prior SELECT.
    select: () => ({ from: () => ({ where: (match: Filter) => rows.filter(match).map(r => ({ ...r })) }) }),
    update: () => ({
      set: (patch: Row) => ({
        where(match: Filter) {
          const changed = rows.filter(match).map(r => ({ ...Object.assign(r, patch) }));
          return { returning: () => changed };
        },
      }),
    }),
  },
}));

const shared = vi.fn(async (service: string, path: string, init: RequestInit = {}) => {
  if (service === "google-drive") return drive("shared", path, init);
  if (service === "google-sheet" && path.startsWith("/v4/spreadsheets/report"))
    return Response.json({ sheets: [{ properties: { title: "Pune" } }] });
  throw new Error(`Unexpected shared request: ${service} ${path}`);
});
const sharedConnection = vi.fn(() => ({ rigFolders: { sheetId: "report" } }));
const identity = vi.fn(() => Response.json({ user: { emailAddress: "mjoshi@ailabs.instawork.com" } }));
vi.mock("../lib/google", () => ({
  integrationDriveFetch: (path: string, init: RequestInit = {}) => path.startsWith("/drive/v3/about?")
    ? identity() : google(`https://www.googleapis.com${path}`, init),
  googleKeys: () => ({ id: "fixture", secret: "fixture" }),
  getConnection: () => sharedConnection(),
  googleFetch: (...args: Parameters<typeof shared>) => shared(...args),
}));

function folder(overrides: Record<string, unknown> = {}) {
  return Response.json({
    mimeType: "application/vnd.google-apps.folder", trashed: false,
    parents: [RIG_DRIVE_ROOT], capabilities: { canAddChildren: true },
    ...overrides,
  });
}

const findCopy = vi.fn((_query: string) => Response.json({ files: [] }));
const drive = vi.fn((account: string, path: string, init: RequestInit) => {
  const url = new URL(path, "https://www.googleapis.com");
  if (url.pathname === "/upload/drive/v3/files" && init.method === "POST") {
    const { rigMediaId } = JSON.parse(String(init.body)).appProperties;
    return new Response(null, { headers: { location: `https://upload.googleapis.com/${account}-${rigMediaId}` } });
  }
  const query = url.searchParams.get("q");
  if (query?.includes("appProperties")) return findCopy(query);
  if (url.pathname === "/drive/v3/files" && url.searchParams.has("q"))
    return Response.json({ files: [{ id: `${account}-folder` }] });
  if ([RIG_DRIVE_ROOT, RIG_CITIES.Pune].some(id => url.pathname === `/drive/v3/files/${id}`))
    return folder();
  throw new Error(`Unexpected Drive request: ${path}`);
});

const google = vi.fn(async (url: string, init: RequestInit) => {
  const auth = new Headers(init.headers).get("authorization");
  if (url === "https://oauth2.googleapis.com/token") {
    const form = init.body as URLSearchParams;
    const code = form.get("code");
    const name = code ?? form.get("refresh_token")?.replace(/^refresh-/, "");
    if (!name) throw new Error("Missing fixture account");
    return Response.json({
      scope: "https://www.googleapis.com/auth/drive",
      refresh_token: `refresh-${name}`,
      access_token: `${code ? "connect" : "upload"}-${name}`,
    });
  }
  if (url === "https://openidconnect.googleapis.com/v1/userinfo") {
    const name = auth?.match(/^Bearer (?:connect|upload)-(\w+)$/)?.[1];
    return Response.json({ email_verified: true, email: `${name}@example.test` });
  }
  if (url.startsWith("https://upload.googleapis.com/") && init.method === "PUT" && !auth) {
    const id = new URL(url).pathname.slice(1);
    return Response.json({ id, webViewLink: `https://drive.example.test/${id}` });
  }
  if (url.startsWith("https://www.googleapis.com/") && !auth)
    return drive("shared", url.slice("https://www.googleapis.com".length), init);
  if (url.startsWith("https://www.googleapis.com/") && auth?.startsWith("Bearer upload-"))
    return drive(auth.slice("Bearer upload-".length), url.slice("https://www.googleapis.com".length), init);
  throw new Error(`Unexpected Google request: ${url}`);
});

function session(id: number, name: string, sid = name) {
  sessions.set(sid, { userId: id });
  return {
    cookies: { sid },
    me: { id, name, email: `${name}@example.test`, role: id === 1 ? "qa" : "admin", status: "active" },
  } as unknown as Request;
}
function flow(req: Request) {
  const { id, binding } = reviewer(req)!;
  return { userId: id, binding, verifier: "fixture" };
}
async function connect(req: Request) {
  expect(await connectReviewer(req, flow(req), req.me!.name, "https://example.test/callback")).toBe("connected");
}

function seedPending(id: number, mediaType = "pre_check") {
  rows.push({
    id, mediaType, status: "pending", objectPath: `/stored/${id}`, createdAt: new Date(),
    city: "Pune", icNumber: `IC-${id}`, dateFolder: "2026-12-29", shift: "day",
    fileName: mediaType === "armband" ? "photo.jpg" : "clip.mp4",
  });
}

function approve(req: Request, id: number, mediaType = "pre_check") {
  seedPending(id, mediaType);
  return submitApproval(req, id);
}

function submitApproval(req: Request, id: number) {
  return submitReview(req, id, "approve");
}

function submitReview(req: Request, id: number, action: "approve" | "reject", body?: { reason: string }) {
  return new Promise<Row & { hasFile: boolean }>((resolve, reject) => {
    router(Object.assign(req, { method: "POST", url: `/rig-media/${id}/${action}`, body }),
      { json: resolve } as unknown as ExpressResponse,
      err => reject(err ?? new Error("Review route not matched")));
  });
}

beforeEach(() => {
  sessions.clear();
  rows.length = 0;
  vi.clearAllMocks();
  vi.stubGlobal("fetch", google);
});
afterEach(() => vi.unstubAllGlobals());

function checkAccess(req: Request, body: object) {
  return new Promise((resolve, reject) => {
    router(Object.assign(req, { method: "POST", url: "/rig-media/check-access", body }),
      { set: vi.fn(), json: (data: unknown) => resolve(JSON.parse(JSON.stringify(data))) } as unknown as ExpressResponse,
      err => reject(err ?? new Error("Access route not matched")));
  });
}

it("checks every city read-only in bounded batches with one reviewer and one root check", async () => {
  const req = session(1, "alex");
  await connect(req);
  google.mockClear();
  const original = google.getMockImplementation()!;
  const reads: string[] = [];
  let active = 0, peak = 0;
  google.mockImplementation(async (url, init) => {
    if (!url.startsWith("https://www.googleapis.com/")) return original(url, init);
    const id = new URL(url).pathname.split("/").pop()!;
    reads.push(id);
    peak = Math.max(peak, ++active);
    await new Promise(resolve => setImmediate(resolve));
    active--;
    if (id === RIG_CITIES.Pune) return new Response(null, { status: 403 });
    if (id === RIG_CITIES.Indore) return new Response(null, { status: 503 });
    return Response.json({
      mimeType: "application/vnd.google-apps.folder", trashed: false,
      parents: id === RIG_CITIES.Salem ? [] : [RIG_DRIVE_ROOT], capabilities: { canAddChildren: true },
    });
  });
  try {
    expect(await checkAccess(req, { allCities: true })).toEqual({
      city: null,
      results: Object.keys(RIG_CITIES).map(city => ({
        city, status: ["Pune", "Salem"].includes(city) ? "denied" : city === "Indore" ? "unavailable" : "writable",
      })),
    });
    expect(reads).toEqual([RIG_DRIVE_ROOT, ...Object.values(RIG_CITIES)]);
    expect(peak).toBeLessThanOrEqual(3);
    expect(google.mock.calls.filter(([url]) => url.endsWith("/token"))).toHaveLength(0);
    for (const [url, init] of google.mock.calls) {
      if (url.endsWith("/token")) continue;
      expect(init.method ?? "GET").toBe("GET");
      expect(new Headers(init.headers).get("authorization")).toBeNull();
    }
    expect(shared).not.toHaveBeenCalled();
  } finally {
    google.mockImplementation(original);
  }
});

it("keeps root-only and single-city checks separate and stops on root denial", async () => {
  const req = session(2, "blair");
  await connect(req);
  await expect(checkAccess(req, { city: "Pune", allCities: true })).rejects.toMatchObject({ status: 400 });
  expect(drive).not.toHaveBeenCalled();
  expect(await checkAccess(req, {})).toEqual({ city: null });
  expect(drive).toHaveBeenCalledTimes(1);
  expect(await checkAccess(req, { city: "Pune" })).toEqual({ city: "Pune" });
  expect(drive).toHaveBeenCalledTimes(3);
  drive.mockReturnValueOnce(new Response(null, { status: 403 }));
  await expect(checkAccess(req, { allCities: true })).rejects.toMatchObject({ status: 403 });
  expect(drive).toHaveBeenCalledTimes(4);
});

describe("POST /rig-media/check-access", () => {
  function check(req: Request, city?: string) {
    return new Promise<unknown>((resolve, reject) => {
      router(Object.assign(req, { method: "POST", url: "/rig-media/check-access", body: { city } }),
        { set: vi.fn(), json: resolve } as unknown as ExpressResponse,
        err => reject(err ?? new Error("Access route not matched")));
    });
  }

  afterEach(() => {
    expect(sharedConnection).not.toHaveBeenCalled();
    expect(shared).not.toHaveBeenCalled();
    expect(deleted).not.toHaveBeenCalled();
    drive.mockReset();
  });

  function expectMetadataOnly(...ids: string[]) {
    // Account verification is separate. Count even unexpected requests that
    // never reached the Drive mock (e.g. a direct resumable upload PUT).
    const requests = google.mock.calls.filter(([url]) =>
      url !== "https://oauth2.googleapis.com/token" &&
      url !== "https://openidconnect.googleapis.com/v1/userinfo");
    expect(requests).toHaveLength(ids.length);
    requests.forEach(([url, init], i) => {
      const target = new URL(url);
      expect(target.origin + target.pathname).toBe(`https://www.googleapis.com/drive/v3/files/${ids[i]}`);
      expect(init.method ?? "GET").toBe("GET");
      expect(init.body).toBeUndefined();
      expect(new Headers(init.headers).get("authorization")).toBeNull();
      expect([...target.searchParams.keys()].sort()).toEqual(["fields", "supportsAllDrives"]);
      expect(target.searchParams.get("supportsAllDrives")).toBe("true");
      expect(target.searchParams.get("fields")?.split(",").sort()).toEqual([
        "capabilities(canAddChildren)", "mimeType", "parents", "trashed",
      ]);
    });
  }

  it("checks only the company folder when no city is selected", async () => {
    const req = session(1, "alex");
    await connect(req);
    drive.mockReturnValueOnce(folder({ parents: [] }));
    await expect(check(req)).resolves.toEqual({ city: null });
    expectMetadataOnly(RIG_DRIVE_ROOT);
  });

  it("checks the company folder then the selected city using the shared integration", async () => {
    const req = session(2, "blair");
    await connect(req);
    await expect(check(req, "Pune")).resolves.toEqual({ city: "Pune" });
    expectMetadataOnly(RIG_DRIVE_ROOT, RIG_CITIES.Pune);
  });

  it("checks shared access without a reviewer connection", async () => {
    await expect(check(session(1, "alex", "other"), "Pune")).resolves.toEqual({city: "Pune"});
    expectMetadataOnly(RIG_DRIVE_ROOT, RIG_CITIES.Pune);
  });

  it.each([
    ["read-only", { capabilities: { canAddChildren: false } }],
    ["trashed", { trashed: true }],
  ] as const)("stops before checking the city when the company folder is %s", async (_, metadata) => {
    const req = session(1, "alex");
    await connect(req);
    drive.mockReturnValueOnce(folder(metadata));
    await expect(check(req, "Pune")).rejects.toMatchObject({
      status: 403, message: expect.stringMatching(/Cannot add files to the company folder/),
    });
    expectMetadataOnly(RIG_DRIVE_ROOT);
  });

  it.each([
    ["read-only", { capabilities: { canAddChildren: false } }],
    ["moved", { parents: ["another-root"] }],
    ["missing parents", { parents: undefined }],
    ["trashed", { trashed: true }],
    ["missing trash flag", { trashed: undefined }],
    ["missing capabilities", { capabilities: undefined }],
    ["a regular file", { mimeType: "image/jpeg" }],
  ] as const)("rejects the city destination when it is %s", async (_, metadata) => {
    const req = session(1, "alex");
    await connect(req);
    drive.mockReturnValueOnce(folder()).mockReturnValueOnce(folder(metadata));
    await expect(check(req, "Pune")).rejects.toMatchObject({
      status: 403, message: expect.stringMatching(/Pune folder.*inside the company folder.*Editor access/),
    });
    expectMetadataOnly(RIG_DRIVE_ROOT, RIG_CITIES.Pune);
  });

  it.each([
    [401, 403, /reconnect the shared Drive/],
    [403, 403, /Pune folder/],
    [404, 403, /Pune folder/],
    [503, 502, /Try again later/],
  ] as const)("reports Drive %i without retrying with personal credentials", async (status, expected, message) => {
    const req = session(1, "alex");
    await connect(req);
    drive.mockReturnValueOnce(folder()).mockReturnValueOnce(new Response(null, { status }));
    await expect(check(req, "Pune")).rejects.toMatchObject({
      status: expected, message: expect.stringMatching(message),
    });
    expectMetadataOnly(RIG_DRIVE_ROOT, RIG_CITIES.Pune);
  });
});

function expectSheet(label: string, ic: string, expected = "Approved") {
  const writes = shared.mock.calls.filter(([service,, init]) => service === "google-sheet" && init?.method === "PUT");
  expect(writes.some(([,path,init]) => {
    const [header, ...data]: string[][] = JSON.parse(String(init?.body)).values;
    return path.startsWith("/v4/spreadsheets/report/values/") &&
      !new Headers(init?.headers).has("authorization") &&
      data.some(row => row[1] === ic && row[header.indexOf(label)] === expected);
  })).toBe(true);
}

it("keeps overlapping QA and admin video copies on the same shared account and reports through shared Sheets", async () => {
  const a = session(1, "alex"), b = session(2, "blair");
  await Promise.all([connect(a), connect(b)]);
  // Hold the first folder lookup until both approvals are active.
  const original = google.getMockImplementation()!;
  let release!: () => void;
  const both = new Promise<void>(resolve => { release = resolve; });
  let arrivals = 0;
  google.mockImplementation(async (url, init) => {
    if (url.includes(`/files/${RIG_DRIVE_ROOT}?`)) {
      if (++arrivals === 2) release();
      await both;
    }
    return original(url, init);
  });
  try {
    const results = await Promise.all([approve(a, 11), approve(b, 22)]);
    for (const [index, name] of ["alex", "blair"].entries()) {
      const id = index === 0 ? 11 : 22;
      expect(results[index]).toMatchObject({
        status: "approved", reviewedByName: name, hasFile: false,
        driveLink: `https://drive.example.test/shared-${id}`,
      });
      expect(rows[index].reviewedById).toBe(index + 1);
      expect(deleted).toHaveBeenCalledWith(`/stored/${id}`);
      expectSheet("Pre-check", `IC-${id}`);
    }
    expect(shared.mock.calls.every(([service]) => service === "google-sheet")).toBe(true);
  } finally {
    google.mockImplementation(original);
  }
});

it("re-reads the city after a lost write response without duplicating or erasing legacy rows", async () => {
  const date = "2026-12-29";
  rows.push({ city: "Pune", dateFolder: date, icNumber: "IC-1", mediaType: "armband", status: "approved" });
  const legacy = [date, "IC-2", "Legacy"];
  const earlier = ["2026-12-01", "IC-3", "Earlier"];
  let tab = [["Date", "IC Number", "IC Name", "Data Collector"], legacy, [date, "IC-1"], [date, "IC-1", "Duplicate"]];
  const original = shared.getMockImplementation()!;
  let writes = 0;
  shared.mockImplementation(async (service, path, init) => {
    if (!path.includes("/values/")) return original(service, path, init);
    if (!init?.method) return Response.json({ values: tab });
    if (init.method !== "PUT") throw new Error("Unexpected destructive request");
    tab = JSON.parse(String(init.body)).values;
    if (++writes === 1) {
      expect(tab[3]).toEqual(["", "", ""]);
      tab[3] = earlier; // Another writer committed before the retry.
      throw new Error("Response lost");
    }
    return Response.json({});
  });
  try {
    await syncSheet("Pune", date);
    expect(writes).toBe(2);
    expect(tab.slice(1).map(row => row[1])).toEqual(["IC-1", "IC-2", "IC-3"]);
    expect(tab.slice(2)).toEqual([legacy, earlier]);
    expect(shared.mock.calls.some(([, path]) => path.includes(":clear"))).toBe(false);
  } finally {
    shared.mockImplementation(original);
  }
});

it("keeps a saved video approved when the Sheet write fails and reports it on the next city sync", async () => {
  const req = session(1, "alex");
  await connect(req);
  const saved = { status: "approved", driveLink: "https://drive.example.test/shared-7", driveError: null };
  const original = shared.getMockImplementation()!;
  let atFailure: Row | undefined;
  shared.mockImplementation(async (service, path, init) => {
    if (service === "google-sheet" && init?.method === "PUT") {
      atFailure = { ...rows[0] };
      return new Response("Sheet unavailable", { status: 503 });
    }
    return original(service, path, init);
  });
  try {
    expect(await approve(req, 7)).toMatchObject({ ...saved, hasFile: false });
    expect(atFailure).toMatchObject({ ...saved, driveFileId: "shared-7" });
    expect(shared.mock.calls.filter(([, , init]) => init?.method === "PUT")).toHaveLength(3);
    expect(shared.mock.calls.some(([, path]) => path.includes(":clear"))).toBe(false);
    expectSheet("Pre-check", "IC-7");
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ city: "Pune", err: expect.objectContaining({ message: expect.stringContaining("503") }) }),
      "Rig media Sheet update failed",
    );
    expect(rows[0]).toMatchObject({ ...saved, driveFileId: "shared-7", objectPath: null });
    expect(deleted).toHaveBeenCalledWith("/stored/7");
  } finally {
    shared.mockImplementation(original);
  }

  // Only the recovery write can satisfy the assertion below.
  shared.mockClear();
  await syncSheet("Pune", "2026-12-29");
  expectSheet("Pre-check", "IC-7");
  expect(rows[0]).toMatchObject(saved);
  expect(google.mock.calls.filter(([url]) => url.startsWith("https://upload.googleapis.com/"))).toHaveLength(1);
});

it("uploads and logs only the winning review when two reviewers approve the same video simultaneously", async () => {
  const reviewers = [session(1, "alex"), session(2, "blair")];
  await Promise.all(reviewers.map(connect));
  seedPending(33);

  const results = await Promise.allSettled(reviewers.map(req => submitApproval(req, 33)));
  const winner = results.findIndex(result => result.status === "fulfilled");
  expect(winner).not.toBe(-1);
  const { id, name } = reviewers[winner].me!;
  expect(results[winner]).toMatchObject({
    value: { status: "approved", reviewedByName: name, driveLink: `https://drive.example.test/shared-33` },
  });
  expect(results[1 - winner]).toMatchObject({
    status: "rejected", reason: expect.any(HttpError),
  });
  expect(results[1 - winner]).toMatchObject({ reason: { status: 409 } });
  expect(rows).toMatchObject([{ status: "approved", reviewedById: id, reviewedByName: name }]);

  const starts = drive.mock.calls.filter(([, path, init]) => path.startsWith("/upload/drive/v3/files") && init.method === "POST");
  expect(starts).toHaveLength(1);
  const uploads = google.mock.calls.filter(([, init]) => init.method === "PUT");
  expect(uploads.map(([url]) => url)).toEqual([`https://upload.googleapis.com/shared-33`]);
  expect(logActivity).toHaveBeenCalledTimes(1);
  expect(logActivity).toHaveBeenCalledWith(name, "rig_media_approve", expect.stringContaining("IC-33"));
});

it("deletes only the rejected video and leaves another video for the same IC and date approvable", async () => {
  const qa = session(1, "alex");
  await connect(qa);
  seedPending(56);
  seedPending(57, "pre_pack");
  rows[1].icNumber = rows[0].icNumber;
  const pending = structuredClone(rows[0]);

  const cleanup = vi.spyOn(rigMedia, "rejectCleanup");
  try {
    expect(await submitReview(qa, 57, "reject", { reason: "Retake video" })).toMatchObject({
      id: 57, status: "rejected", hasFile: false,
    });
    expect(cleanup).toHaveBeenCalledTimes(1);
    await cleanup.mock.results[0].value;
  } finally {
    cleanup.mockRestore();
  }
  expect(deleted.mock.calls).toEqual([["/stored/57"]]);
  expect(rows[1]).toMatchObject({ id: 57, status: "rejected", objectPath: null });
  expect(rows[0]).toStrictEqual(pending);

  expect(await submitApproval(qa, 56)).toMatchObject({
    id: 56, status: "approved", driveLink: "https://drive.example.test/shared-56",
  });
  expect(rows[0]).toMatchObject({ id: 56, status: "approved" });
  expect(deleted.mock.calls).toEqual([["/stored/57"], ["/stored/56"]]);
});

it("leaves a pending video available for approval after a whitespace-only rejection reason", async () => {
  const qa = session(1, "alex");
  await connect(qa);
  seedPending(55);
  const pending = structuredClone(rows);

  await expect(submitReview(qa, 55, "reject", { reason: " \t\n " })).rejects.toMatchObject({ status: 400 });
  expect(rows).toStrictEqual(pending);
  expect(deleted).not.toHaveBeenCalled();
  expect(shared).not.toHaveBeenCalled();
  expect(logActivity).not.toHaveBeenCalled();

  expect(await submitApproval(qa, 55)).toMatchObject({
    status: "approved", driveLink: "https://drive.example.test/shared-55", hasFile: false,
  });
  expect(rows).toMatchObject([{ id: 55, status: "approved" }]);
});

it("reuses a completed Drive copy after an interrupted approval, without another upload", async () => {
  seedPending(44);
  Object.assign(rows[0], {status: "saving", savingHeartbeatAt: new Date(Date.now() - 31 * 60_000)});
  await rigMedia.resetStuckSaving();
  expect(rows[0]).toMatchObject({status: "pending", objectPath: "/stored/44"});
  const webViewLink = "https://drive.example.test/prior";
  findCopy.mockReturnValueOnce(Response.json({files: [{id: "prior", webViewLink, size: "1"}]}));
  expect(await submitApproval(session(2, "blair"), 44)).toMatchObject({status: "approved", driveLink: webViewLink});
  expect(findCopy).toHaveBeenCalledWith(expect.stringContaining("key='rigMediaId' and value='44'"));
  expect(drive.mock.calls.some(([, path]) => path.startsWith("/upload/"))).toBe(false);
  expect(stream).not.toHaveBeenCalled();
  expect(deleted).toHaveBeenCalledWith("/stored/44");
});

it("blocks approval and rejection while another reviewer uploads for over 30 minutes", async () => {
  const qa = session(1, "alex"), admin = session(2, "blair");
  await connect(qa);
  const original = google.getMockImplementation()!;
  let started!: () => void, release!: () => void;
  const uploading = new Promise<void>(resolve => { started = resolve; });
  const resume = new Promise<void>(resolve => { release = resolve; });
  google.mockImplementation(async (url, init) => {
    if (url === "https://upload.googleapis.com/shared-44" && init.method === "PUT") {
      started();
      await resume;
    }
    return original(url, init);
  });

  vi.useFakeTimers({toFake: ["Date", "setInterval", "clearInterval"]});
  const approval = approve(qa, 44);
  const reviewerFields = { reviewedById: 1, reviewedByName: "alex", reviewNote: null };
  try {
    await Promise.race([uploading, approval.then(() => { throw new Error("Approval finished before upload"); })]);
    await vi.advanceTimersByTimeAsync(31 * 60_000);
    await rigMedia.resetStuckSaving();
    await expect(submitApproval(admin, 44)).rejects.toMatchObject({ status: 409 });
    await expect(submitReview(admin, 44, "reject", { reason: "Retake video" })).rejects.toMatchObject({ status: 409 });
    expect(rows).toMatchObject([{ ...reviewerFields, status: "saving", objectPath: "/stored/44" }]);
    expect(deleted).not.toHaveBeenCalled();
    expect(shared).not.toHaveBeenCalled();
    expect(logActivity).not.toHaveBeenCalled();
  } finally {
    google.mockImplementation(original);
    release();
    try { await approval; } finally { vi.useRealTimers(); }
  }
  expect(await approval).toMatchObject({
    status: "approved", reviewedByName: "alex", driveLink: "https://drive.example.test/shared-44", hasFile: false,
  });
  expect(rows).toMatchObject([{ ...reviewerFields, status: "approved" }]);
  expect(deleted).toHaveBeenCalledTimes(1);
  expect(deleted).toHaveBeenCalledWith("/stored/44");
  expect(logActivity).toHaveBeenCalledTimes(1);
  expect(logActivity).toHaveBeenCalledWith("alex", "rig_media_approve", expect.stringContaining("IC-44"));
});

it("rejects another Google email at connect and again on refresh", async () => {
  const req = session(1, "alex");
  expect(await connectReviewer(req, flow(req), "blair", "redirect")).toBe("email");
  expect(await reviewerGrant(req)).toBeUndefined();
  await connect(req);
  sessions.get("alex")!.reviewerDrive!.refreshToken = "refresh-blair";
  await expect(reviewerClient(req, 1)).rejects.toThrow(/Connect/);
  expect(drive).not.toHaveBeenCalled();
  expect(shared).not.toHaveBeenCalled();
  expect(deleted).not.toHaveBeenCalled();
});

it("rejects a stale callback even for the same reviewer in a new session", async () => {
  const old = session(1, "alex");
  const stale = flow(old);
  const current = session(1, "alex", "new");
  expect(await connectReviewer(current, stale, "alex", "redirect")).toBe("session");
  expect(google).not.toHaveBeenCalled();
  sessions.delete("alex");
  expect(await connectReviewer(old, stale, "alex", "redirect")).toBe("session");
  expect(sessions.has("alex")).toBe(false);
  expect(await reviewerGrant(current)).toBeUndefined();
});

it("never borrows a grant from another session or for another claim", async () => {
  const req = session(1, "alex");
  await connect(req);
  await expect(reviewerClient(req, 2)).rejects.toThrow(/Connect/);
  expect(await approve(session(1, "alex", "other"), 1)).toMatchObject({ status: "approved", reviewedByName: "alex", driveLink: "https://drive.example.test/shared-1" });
  expect(drive.mock.calls.every(([account]) => account === "shared")).toBe(true);
  expect(drive.mock.calls[0][1]).toContain(RIG_DRIVE_ROOT);
  const start = drive.mock.calls.find(([,path]) => path.startsWith("/upload/"));
  expect(JSON.parse(String(start?.[2].body)).description).toContain("approved by alex");
});

it("uses the shared company folder when an admin's personal refresh expires", async () => {
  const req = session(2, "blair");
  await connect(req);
  sessions.get("blair")!.reviewerDrive!.refreshToken = "expired";
  expect(await approve(req, 88)).toMatchObject({status:"approved", reviewedByName:"blair", driveLink:"https://drive.example.test/shared-88"});
  expect(deleted).toHaveBeenCalledTimes(1);
});

it.each(["pre_check", "armband"])("keeps %s pending if the integration changed accounts", async mediaType => {
  const req = session(1, "alex");
  await connect(req);
  identity.mockReturnValueOnce(Response.json({user:{emailAddress:"testinstawork1@gmail.com"}}));
  expect(await approve(req, 90, mediaType)).toMatchObject({status:"pending", hasFile:true});
  expect(drive).not.toHaveBeenCalled();
  expect(deleted).not.toHaveBeenCalled();
});

it("keeps the pending file if the shared account cannot access the company folder", async () => {
  drive.mockReturnValueOnce(new Response(null, {status:403}));
  expect(await approve(session(1, "alex"), 89)).toMatchObject({status:"pending",hasFile:true});
  expect(deleted).not.toHaveBeenCalled();
  expect(drive).toHaveBeenCalledTimes(1);
});

it.each([403, 404])("returns denied folder access (%i) to pending without personal fallback or data loss", async status => {
  const req = session(1, "alex");
  await connect(req);
  drive.mockReturnValueOnce(new Response(null, { status }));
  expect(await approve(req, 1)).toMatchObject({
    status: "pending", hasFile: true, reviewedByName: null, driveError: expect.stringMatching(/Editor access/),
  });
  expect(rows[0]).toMatchObject({ objectPath: "/stored/1", reviewedById: null, reviewedAt: null });
  expect(drive).toHaveBeenCalledTimes(1);
  expect(drive.mock.calls[0][0]).toBe("shared");
  expect(shared).not.toHaveBeenCalled();
  expect(deleted).not.toHaveBeenCalled();
});

it("approves photos and updates the shared Sheet without reviewer OAuth", async () => {
  expect(await approve(session(1, "alex"), 3, "armband")).toMatchObject({
    status: "approved", driveLink: "https://drive.example.test/shared-3", hasFile: false,
  });
  expect(google.mock.calls.filter(([, init]) => init.method === "PUT").map(([url]) => url)).toEqual(["https://upload.googleapis.com/shared-3"]);
  expectSheet("Armband", "IC-3");
});

it("rejects encoded media before reading the object or creating Drive files", async () => {
  metadata.mockReturnValueOnce([{ size: 1, contentEncoding: "gzip" }]);
  expect(await approve(session(1, "alex"), 3, "armband")).toMatchObject({
    status: "pending", hasFile: true, driveError: expect.stringMatching(/Encoded files/),
  });
  expect(stream).not.toHaveBeenCalled();
  expect(drive).not.toHaveBeenCalled();
});

it("requires a raster content type even for a photo filename", () => {
  expect(rigMedia.fileProblem("armband", "photo.jpg", "image/svg+xml", 100)).toMatch(/photo/);
  expect(rigMedia.fileProblem("armband", "photo.jpg", "image/jpeg", 100)).toBeNull();
  expect(rigMedia.fileProblem("armband", "photo.jpg", "image/jpeg", 25 * 1024 ** 2 + 1)).toMatch(/25 MB/);
  expect(rigMedia.fileProblem("pre_check", "video.mp4", "video/mp4", 2 * 1024 ** 3 + 1)).toMatch(/2 GB/);
});

it("stops a raw stream exceeding the recorded size before sending the final chunk", async () => {
  stream.mockReturnValueOnce([Buffer.from("x"), Buffer.from("y")]);
  expect(await approve(session(1, "alex"), 3, "armband")).toMatchObject({
    status: "pending", hasFile: true, driveError: expect.stringMatching(/exceeds/),
  });
  expect(stream).toHaveBeenCalledWith({ decompress: false });
  expect(google.mock.calls.filter(([, init]) => init.method === "PUT")).toHaveLength(0);
  expect(deleted).not.toHaveBeenCalled();
});


it("lists each supervisor once across cities and keeps historical names staff-only", async () => {
  function config(role: string) {
    return new Promise<{icNames: Record<string, string[]>}>((resolve, reject) => {
      router({ method: "GET", url: "/rig-media/config", me: {role, stage: "production"} } as Request,
        { set: vi.fn(), json: resolve } as unknown as ExpressResponse, reject);
    });
  }
  const fo = await config("fo");
  expect(fo.icNames.Pune.map(n => n.toLowerCase())).toEqual(["supervisor one"]);
  const staff = await config("qa");
  expect(staff.icNames.Pune).toEqual(staff.icNames.Salem);
  expect(staff.icNames.Pune.map(n => n.toLowerCase())).toEqual(["supervisor one", "other name"]);
});

it("preserves submission credit and penalty totals when pending media expires, and reports Expired", async () => {
  seedPending(71);
  const day = "2026-12-29";
  const result = (status: string) => dayResult([{ mediaType: "pre_check", status }], day);
  expect(result("expired")).toEqual(result("pending"));
  expect(result("rejected").penalty).toBe(result("expired").penalty + 250);
  Object.assign(rows[0], { status: "expired", objectPath: null });
  await syncSheet("Pune", day);
  expectSheet("Pre-check", "IC-71", "Expired");
});
