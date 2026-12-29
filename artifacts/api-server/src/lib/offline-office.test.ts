import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { convertOffline } from "./offline-office";

let dir: string;
let launcher: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "office-test-"));
  launcher = path.join(dir, "offline-office");
  await promisify(execFile)("cc", ["src/lib/offline-office.c", "-o", launcher], { timeout: 30000 });
}, 35000);
afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(dir, { recursive: true, force: true });
});

it("denies network sockets in the launched process and excludes application settings", async () => {
  vi.stubEnv("PATH", `${dir}:${process.env.PATH}`);
  vi.stubEnv("OFFICE_TEST_PRIVATE", "not-for-conversion");
  await writeFile(path.join(dir, "soffice"), `#!/usr/bin/env python3
import errno, os, socket
assert 'OFFICE_TEST_PRIVATE' not in os.environ
for family in (socket.AF_INET, socket.AF_INET6):
    for kind in (socket.SOCK_STREAM, socket.SOCK_DGRAM):
        try:
            socket.socket(family, kind)
        except PermissionError as error:
            assert error.errno == errno.EPERM
        else:
            raise AssertionError('network socket allowed')
open('verified', 'w').close()
`, { mode: 0o700 });
  await convertOffline(dir, path.join(dir, "source.odt"), launcher);
  expect(await readFile(path.join(dir, "verified"), "utf8")).toBe("");
}, 30000);

it("converts a self-contained document under the sandbox", async () => {
  const src = path.join(dir, "source.rtf");
  await writeFile(src, String.raw`{\rtf1 Training material}`);
  await convertOffline(dir, src, launcher);
  expect((await readFile(path.join(dir, "source.pdf"))).subarray(0, 5).toString()).toBe("%PDF-");
}, 30000);
