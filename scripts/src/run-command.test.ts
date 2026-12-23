import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { CommandStalledError, runCommand } from "./run-command";

const cwd = os.tmpdir();

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

describe("runCommand", () => {
  it("returns output and status for a command that finishes", () => {
    const r = runCommand(process.execPath, ["-e", "console.log('out'); console.error('err'); process.exit(3)"], {
      cwd,
      timeoutMs: 30_000,
      label: "demo",
    });
    assert.equal(r.ok, false);
    assert.equal(r.status, 3);
    assert.equal(r.stdout.trim(), "out");
    assert.equal(r.stderr.trim(), "err");
  });

  it("passes arguments that start with dashes through unchanged", () => {
    const r = runCommand(process.execPath, ["-e", "console.log(JSON.stringify(process.argv.slice(1)))", "--", "--flag", "x"], {
      cwd,
      timeoutMs: 30_000,
      label: "demo",
    });
    assert.ok(r.ok);
    assert.deepEqual(JSON.parse(r.stdout), ["--flag", "x"]);
  });

  it("stops a command that never exits and says it stalled", () => {
    const started = Date.now();
    assert.throws(
      () =>
        runCommand(process.execPath, ["-e", "console.log('waiting on input'); setInterval(() => {}, 1000)"], {
          cwd,
          timeoutMs: 500,
          label: "fake tool",
        }),
      (err) => {
        assert.ok(err instanceof CommandStalledError);
        assert.match(err.message, /^fake tool stalled: it did not finish within 0\.5s and was stopped\./);
        assert.match(err.message, /waiting on input/);
        return true;
      },
    );
    assert.ok(Date.now() - started < 10_000);
  });

  it("also kills processes the stalled command started", () => {
    const pidFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "run-command-")), "pid");
    // A shell that starts a never-exiting grandchild and waits for it.
    const script = `${JSON.stringify(process.execPath)} -e "require('fs').writeFileSync(process.argv[1], String(process.pid)); setInterval(() => {}, 1000)" ${JSON.stringify(pidFile)} && echo done`;
    assert.throws(() => runCommand(script, [], { cwd, timeoutMs: 1000, label: "shell script", shell: true }), CommandStalledError);
    const pid = Number(fs.readFileSync(pidFile, "utf8"));
    // Give the kernel a moment to reap it.
    spawnSync("sleep", ["0.2"]);
    assert.equal(isAlive(pid), false, "grandchild should have been killed with the group");
  });

  it("reports a missing command as an error, not a stall", () => {
    const r = runCommand("/nonexistent/tool", [], { cwd, timeoutMs: 30_000, label: "missing" });
    assert.equal(r.ok, false);
    assert.ok(r.error);
    assert.match(r.output, /ENOENT/);
  });
});
