import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { after, describe, it } from "node:test";
import {
  CodegenCheckError,
  CodegenInterruptedError,
  attributeToOrval,
  checkApiCodegen,
  compareGenerated,
  diffSnapshots,
  listFiles,
  removeSkippedStrays,
  snapshotWorkspace,
  type Generator,
  diffSkippedSources,
  isApiSourceFile,
  runGeneratorCommand,
  snapshotSkippedSources,
  GENERATOR_KILL_GRACE_MS,
  ORVAL_TIMEOUT_MS,
  TIMEOUT_ENV_VAR,
  orvalTimeoutFromEnv,
  stillRestoringMessage,
  KILL_GRACE_ENV_VAR,
  killGraceFromEnv,
  killGraceSecondsWarning,
  killGraceWarning,
  MIN_SENSIBLE_KILL_GRACE_MS,
  MIN_SENSIBLE_TIMEOUT_MS,
  orvalTimeoutWarning,
  INTERRUPT_EXIT_CODES,
  runApiCodegenCheckFromEnv,
  startupWarnings,
} from "./api-codegen";

// ---- Fixture helpers --------------------------------------------------------


// ---- Fixture helpers --------------------------------------------------------


// ---- Fixture helpers --------------------------------------------------------
// ---- Fixture helpers --------------------------------------------------------


// ---- Fixture helpers --------------------------------------------------------
// ---- Fixture helpers --------------------------------------------------------
// ---- Fixture helpers --------------------------------------------------------
// ---- Fixture helpers --------------------------------------------------------

const tmpRoots: string[] = [];
after(() => tmpRoots.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));

const DIRS = ["lib/client/gen", "lib/zod/gen"];
const SUPPORT = ["lib/client/custom-fetch.ts"];

type Files = Record<string, string>; // relative path -> content

function writeTree(root: string, files: Files) {
  for (const [rel, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), content);
  }
}

function makeDir(files: Files = {}): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "api-codegen-test-"));
  tmpRoots.push(root);
  writeTree(root, files);
  return root;
}

const COMMITTED: Files = {
  "lib/client/custom-fetch.ts": "export const customFetch = 1;\n",
  "lib/client/gen/api.ts": "export const getHealth = 1;\n",
  "lib/client/gen/schemas/user.ts": "export type User = {};\n",
  "lib/zod/gen/api.ts": "export const HealthCheckResponse = 1;\n",
};

/** Asserts the workspace holds exactly `files` (ignoring nothing). */
function assertWorkspaceIs(root: string, files: Files) {
  const actual = Object.fromEntries([...listFiles(root)].map(([f, c]) => [f, c.toString("utf8")]));
  assert.deepEqual(actual, files);
}

const generatedOnly = (files: Files): Files =>
  Object.fromEntries(Object.entries(files).filter(([f]) => DIRS.some((d) => f.startsWith(`${d}/`))));

/** A fake orval that writes `files` into the output root. */
const fakeGenerator =
  (files: Files, seen?: { outputRoot?: string; supportCopied?: boolean }): Generator =>
  (_root, outputRoot) => {
    if (seen) {
      seen.outputRoot = outputRoot;
      seen.supportCopied = fs.existsSync(path.join(outputRoot, SUPPORT[0]));
    }
    writeTree(outputRoot, files);
  };

const run = (root: string, generate: Generator, signal?: AbortSignal) =>
  checkApiCodegen(root, { generate, generatedDirs: DIRS, supportFiles: SUPPORT, signal });

// ---- Tests ------------------------------------------------------------------

describe("checkApiCodegen", () => {
  it("reports in sync when generation matches the committed code", async () => {
    const root = makeDir(COMMITTED);
    const seen: { outputRoot?: string; supportCopied?: boolean } = {};
    const report = await run(root, fakeGenerator(generatedOnly(COMMITTED), seen));
    assert.deepEqual(report.problems, []);
    // Generated into a scratch dir (not the workspace), with support files present, then cleaned up.
    assert.ok(seen.outputRoot && !seen.outputRoot.startsWith(root));
    assert.equal(seen.supportCopied, true);
    assert.equal(fs.existsSync(seen.outputRoot!), false);
  });

  it("reports a committed file whose content is out of date", async () => {
    const root = makeDir(COMMITTED);
    const fresh = { ...generatedOnly(COMMITTED), "lib/zod/gen/api.ts": "export const HealthCheckResponse = 2;\n" };
    assert.deepEqual((await run(root, fakeGenerator(fresh))).problems, ["out of date: lib/zod/gen/api.ts"]);
  });

  it("reports a file the spec would add but is not committed", async () => {
    const root = makeDir(COMMITTED);
    const fresh = { ...generatedOnly(COMMITTED), "lib/client/gen/schemas/order.ts": "export type Order = {};\n" };
    assert.deepEqual((await run(root, fakeGenerator(fresh))).problems, [
      "missing (spec would add it): lib/client/gen/schemas/order.ts",
    ]);
  });

  it("reports a committed file the spec no longer produces", async () => {
    const root = makeDir(COMMITTED);
    const fresh = generatedOnly(COMMITTED);
    delete fresh["lib/client/gen/schemas/user.ts"];
    assert.deepEqual((await run(root, fakeGenerator(fresh))).problems, [
      "stale (spec no longer produces it): lib/client/gen/schemas/user.ts",
    ]);
  });

  it("reports every generated file when nothing was committed yet", async () => {
    const root = makeDir({ "lib/client/custom-fetch.ts": COMMITTED["lib/client/custom-fetch.ts"] });
    const problems = (await run(root, fakeGenerator(generatedOnly(COMMITTED)))).problems;
    assert.equal(problems.length, 3);
    assert.ok(problems.every((p) => p.startsWith("missing (spec would add it): ")));
  });

  it("refuses to pass when the generator produced nothing for a dir", async () => {
    const root = makeDir(COMMITTED);
    const fresh = Object.fromEntries(Object.entries(generatedOnly(COMMITTED)).filter(([f]) => !f.startsWith("lib/zod/")));
    await assert.rejects(() => run(root, fakeGenerator(fresh)), (err) => {
      assert.ok(err instanceof CodegenCheckError);
      assert.match(err.message, /produced no files for lib\/zod\/gen/);
      return true;
    });
  });

  it("refuses to pass when the generator produced nothing at all", async () => {
    const root = makeDir(COMMITTED);
    await assert.rejects(() => run(root, fakeGenerator({})), CodegenCheckError);
  });

  it("propagates a generator failure and still cleans up the scratch dir", async () => {
    const root = makeDir(COMMITTED);
    let outputRoot = "";
    const failing: Generator = (_r, out) => {
      outputRoot = out;
      throw new CodegenCheckError("orval failed to generate the API client");
    };
    await assert.rejects(() => run(root, failing), /orval failed/);
    assert.equal(fs.existsSync(outputRoot), false);
  });

  it("restores the workspace when the generator writes into it and then crashes", async () => {
    const root = makeDir(COMMITTED);
    let outputRoot = "";
    const crashing: Generator = (realRoot, out) => {
      outputRoot = out;
      writeTree(realRoot, {
        "lib/zod/gen/api.ts": "half-written\n",
        "lib/other/gen/api.ts": "export const x = 1;\n",
      });
      fs.rmSync(path.join(realRoot, "lib/client/gen/schemas/user.ts"));
      throw new CodegenCheckError("orval failed to generate the API client: boom");
    };
    await assert.rejects(() => run(root, crashing), (err) => {
      assert.ok(err instanceof CodegenCheckError);
      // Both the orval failure and the restored files are reported.
      assert.match(err.message, /orval failed to generate the API client: boom/);
      assert.match(err.message, /wrote into the real workspace/);
      assert.match(err.message, /put back to how they were/);
      assert.match(err.message, /changed: lib\/zod\/gen\/api\.ts/);
      assert.match(err.message, /added: lib\/other\/gen\/api\.ts/);
      assert.match(err.message, /removed: lib\/client\/gen\/schemas\/user\.ts/);
      return true;
    });
    assertWorkspaceIs(root, COMMITTED);
    assert.equal(fs.existsSync(path.join(root, "lib/other")), false);
    assert.equal(fs.existsSync(outputRoot), false);
  });

  // A real child process that never exits, stopped by runGeneratorCommand's timeout.
  let stallCalls = 0;
  function stallingGenerator(script: string, timeoutMs = 3000): Generator {
    stallCalls = 0;
    return (realRoot) => {
      stallCalls++;
      return runGeneratorCommand(process.execPath, ["-e", `${script}; setInterval(() => {}, 1000);`], {
        cwd: realRoot,
        timeoutMs,
      });
    };
  }

  it("stops a generator that stalls and says it stalled", async () => {
    const root = makeDir(COMMITTED);
    const started = Date.now();
    // A longer limit than the other stall tests: under load, starting node can
    // take more than 0.5s, and the stall would hit before anything was printed.
    await assert.rejects(() => run(root, stallingGenerator("console.log('fetching spec')", 3000)), (err) => {
      assert.ok(err instanceof CodegenCheckError);
      assert.match(err.message, /orval stalled: it did not finish within 3s/);
      assert.match(err.message, /fetching spec/);
      return true;
    });
    assert.ok(Date.now() - started < 10_000);
    assertWorkspaceIs(root, COMMITTED);
  });

  it("restores the workspace when a generator writes into it and then stalls", async () => {
    const root = makeDir(COMMITTED);
    const script =
      "const fs = require('node:fs');" +
      "fs.writeFileSync('lib/zod/gen/api.ts', 'half-written\\n');" +
      "fs.writeFileSync('lib/stray.ts', 'x\\n')";
    // Allow the child to start and write the fixture under parallel validation load.
    await assert.rejects(() => run(root, stallingGenerator(script, 3000)), (err) => {
      assert.ok(err instanceof CodegenCheckError);
      assert.match(err.message, /orval stalled/);
      assert.match(err.message, /put back to how they were/);
      assert.match(err.message, /changed: lib\/zod\/gen\/api\.ts/);
      assert.match(err.message, /added: lib\/stray\.ts/);
      assert.doesNotMatch(err.message, /two separate orval runs/);
      return true;
    });
    // A stalled run is not retried, so the check waits for one timeout, not two.
    assert.equal(stallCalls, 1);
    assertWorkspaceIs(root, COMMITTED);
    assert.equal(fs.existsSync(path.join(root, "lib/stray.ts")), false);
  });

  it("surfaces a failure on the re-run after the first run touched the workspace", async () => {
    const root = makeDir(COMMITTED);
    let calls = 0;
    const gen: Generator = (realRoot, out) => {
      calls++;
      if (calls === 1) {
        // Simulates another tool editing an unrelated file during the first run.
        writeTree(realRoot, { "notes.txt": "edited by someone else\n" });
        writeTree(out, generatedOnly(COMMITTED));
        return;
      }
      throw new CodegenCheckError("orval stalled: second run");
    };
    await assert.rejects(() => run(root, gen), /orval stalled: second run/);
    assert.equal(calls, 2);
    // The unrelated edit is kept, not blamed on orval.
    assert.equal(fs.readFileSync(path.join(root, "notes.txt"), "utf8"), "edited by someone else\n");
  });

  it("reports a generator command that exits with an error as a failure, not a stall", async () => {
    const root = makeDir(COMMITTED);
    const failing: Generator = (realRoot) =>
      runGeneratorCommand(process.execPath, ["-e", "console.error('bad spec'); process.exit(2)"], {
        cwd: realRoot,
        timeoutMs: 30_000,
      });
    await assert.rejects(() => run(root, failing), (err) => {
      assert.ok(err instanceof CodegenCheckError);
      assert.match(err.message, /orval failed to generate the API client/);
      assert.match(err.message, /bad spec/);
      assert.doesNotMatch(err.message, /stalled/);
      return true;
    });
  });

  it("rethrows a non-check generator error unchanged when the workspace was untouched", async () => {
    const root = makeDir(COMMITTED);
    const boom = new TypeError("unexpected crash");
    await assert.rejects(() => run(root, () => { throw boom; }), (err) => err === boom);
    assertWorkspaceIs(root, COMMITTED);
  });

  it("fails when orval has an output target the check does not know about", async () => {
    const root = makeDir(COMMITTED);
    // A new orval.config.ts output (e.g. lib/new-client/gen) plus its workspace barrel.
    const fresh = {
      ...generatedOnly(COMMITTED),
      "lib/new-client/gen/api.ts": "export const getHealth = 1;\n",
      "lib/new-client/index.ts": "export * from './gen/api';\n",
    };
    await assert.rejects(() => run(root, fakeGenerator(fresh)), (err) => {
      assert.ok(err instanceof CodegenCheckError);
      assert.match(err.message, /lib\/new-client\/gen\/api\.ts/);
      assert.match(err.message, /lib\/new-client\/index\.ts/);
      assert.match(err.message, /GENERATED_DIRS/);
      return true;
    });
  });

  it("accepts orval's workspace barrel next to a known generated dir", async () => {
    const root = makeDir({ ...COMMITTED, "lib/zod/index.ts": 'export * from "./gen/api";\n' });
    const fresh = { ...generatedOnly(COMMITTED), "lib/zod/index.ts": "export * from './gen/api';\n" };
    assert.deepEqual((await run(root, fakeGenerator(fresh))).problems, []);
  });

  it("allows extra hand-written exports in a committed barrel", async () => {
    const root = makeDir({
      ...COMMITTED,
      "lib/client/index.ts": [
        'export * from "./gen/api";',
        'export * from "./gen/schemas/user";',
        'export { customFetch } from "./custom-fetch";',
        'export type { Thing } from "./custom-fetch";',
        "",
      ].join("\n"),
    });
    const fresh = {
      ...generatedOnly(COMMITTED),
      "lib/client/index.ts": "export * from './gen/api';\nexport * from './gen/schemas/user';\n",
    };
    assert.deepEqual((await run(root, fakeGenerator(fresh))).problems, []);
  });

  it("reports a module orval's barrel re-exports that the committed barrel misses", async () => {
    const root = makeDir({ ...COMMITTED, "lib/client/index.ts": 'export * from "./gen/api";\n' });
    const fresh = {
      ...generatedOnly(COMMITTED),
      "lib/client/index.ts": "export * from './gen/api';\nexport * from './gen/schemas/user';\n",
    };
    assert.deepEqual((await run(root, fakeGenerator(fresh))).problems, [
      'barrel missing re-export: lib/client/index.ts needs export * from "./gen/schemas/user"',
    ]);
  });

  it("does not accept a commented-out or partial re-export in place of export *", async () => {
    const root = makeDir({
      ...COMMITTED,
      "lib/client/index.ts": '// export * from "./gen/api";\nexport { getHealth } from "./gen/api";\n',
    });
    const fresh = { ...generatedOnly(COMMITTED), "lib/client/index.ts": "export * from './gen/api';\n" };
    assert.deepEqual((await run(root, fakeGenerator(fresh))).problems, [
      'barrel missing re-export: lib/client/index.ts needs export * from "./gen/api"',
    ]);
  });

  it("reports a barrel orval writes that is not committed at all", async () => {
    const root = makeDir(COMMITTED);
    const fresh = { ...generatedOnly(COMMITTED), "lib/zod/index.ts": "export * from './gen/api';\n" };
    assert.deepEqual((await run(root, fakeGenerator(fresh))).problems, ["missing barrel (orval writes it): lib/zod/index.ts"]);
  });

  it("fails when a generator overwrites committed code in the workspace instead of the scratch dir", async () => {
    const root = makeDir(COMMITTED);
    // Like an orval output whose workspace is built from __dirname, not ORVAL_OUTPUT_ROOT.
    const strayWriter: Generator = (realRoot, outputRoot) => {
      writeTree(outputRoot, generatedOnly(COMMITTED));
      writeTree(realRoot, {
        "lib/zod/gen/api.ts": "overwritten\n",
        "lib/other/gen/api.ts": "export const x = 1;\n",
      });
    };
    await assert.rejects(() => run(root, strayWriter), (err) => {
      assert.ok(err instanceof CodegenCheckError);
      assert.match(err.message, /wrote into the real workspace/);
      assert.match(err.message, /ORVAL_OUTPUT_ROOT/);
      assert.match(err.message, /changed: lib\/zod\/gen\/api\.ts/);
      assert.match(err.message, /added: lib\/other\/gen\/api\.ts/);
      assert.match(err.message, /put back to how they were/);
      return true;
    });
    // The overwritten file is restored and the added file (and its new folders) removed.
    assertWorkspaceIs(root, COMMITTED);
    assert.equal(fs.existsSync(path.join(root, "lib/other")), false);
  });

  it("restores a committed file rewritten with identical content, keeping its modification time", async () => {
    const root = makeDir(COMMITTED);
    const file = path.join(root, "lib/zod/gen/api.ts");
    const originalMtime = fs.statSync(file).mtimeMs;
    const rewriter: Generator = (realRoot, outputRoot) => {
      writeTree(outputRoot, generatedOnly(COMMITTED));
      const later = new Date(Date.now() + 5000);
      fs.writeFileSync(path.join(realRoot, "lib/zod/gen/api.ts"), COMMITTED["lib/zod/gen/api.ts"]);
      fs.utimesSync(path.join(realRoot, "lib/zod/gen/api.ts"), later, later);
    };
    await assert.rejects(() => run(root, rewriter), /rewritten \(same content\): lib\/zod\/gen\/api\.ts/);
    assertWorkspaceIs(root, COMMITTED);
    assert.ok(Math.abs(fs.statSync(file).mtimeMs - originalMtime) < 1, "modification time restored");
  });

  it("fails when a generator deletes a committed file in the workspace", async () => {
    const root = makeDir(COMMITTED);
    const cleaner: Generator = (realRoot, outputRoot) => {
      writeTree(outputRoot, generatedOnly(COMMITTED));
      fs.rmSync(path.join(realRoot, "lib/client/gen/schemas/user.ts"), { force: true });
    };
    await assert.rejects(() => run(root, cleaner), /removed: lib\/client\/gen\/schemas\/user\.ts/);
    assertWorkspaceIs(root, COMMITTED);
  });

  it("restores a committed file whose folder the generator deleted", async () => {
    const root = makeDir(COMMITTED);
    const wiper: Generator = (realRoot, outputRoot) => {
      writeTree(outputRoot, generatedOnly(COMMITTED));
      fs.rmSync(path.join(realRoot, "lib/client/gen"), { recursive: true, force: true });
    };
    await assert.rejects(() => run(root, wiper), /removed: lib\/client\/gen\/api\.ts/);
    assertWorkspaceIs(root, COMMITTED);
  });

  it("does not blame orval for an unrelated edit made by another tool during generation", async () => {
    const root = makeDir({ ...COMMITTED, "README.md": "old\n", "lib/app/src/page.tsx": "a\n" });
    let calls = 0;
    // A formatter / dev server / editor touches unrelated files while orval runs once.
    const gen: Generator = (realRoot, outputRoot) => {
      calls++;
      if (calls === 1) {
        writeTree(realRoot, { "README.md": "new\n", "lib/app/src/page.tsx": "b\n", "lib/app/src/new.ts": "1\n" });
        fs.rmSync(path.join(realRoot, "lib/app/src/page.tsx"));
      }
      writeTree(outputRoot, generatedOnly(COMMITTED));
    };
    assert.deepEqual((await run(root, gen)).problems, []);
    assert.equal(calls, 2);
  });

  it("compares the second run's output after an unrelated concurrent edit", async () => {
    const root = makeDir({ ...COMMITTED, "README.md": "old\n" });
    let calls = 0;
    const gen: Generator = (realRoot, outputRoot) => {
      calls++;
      if (calls === 1) {
        writeTree(realRoot, { "README.md": "new\n" });
        writeTree(outputRoot, generatedOnly(COMMITTED));
      } else {
        writeTree(outputRoot, { ...generatedOnly(COMMITTED), "lib/zod/gen/api.ts": "changed\n" });
      }
    };
    assert.deepEqual((await run(root, gen)).problems, ["out of date: lib/zod/gen/api.ts"]);
  });

  it("runs the generator once when the workspace is untouched", async () => {
    const root = makeDir(COMMITTED);
    let calls = 0;
    const gen: Generator = (_r, out) => {
      calls++;
      writeTree(out, generatedOnly(COMMITTED));
    };
    await run(root, gen);
    assert.equal(calls, 1);
  });

  it("still fails on a stray orval write when an unrelated edit happens at the same time", async () => {
    const root = makeDir({ ...COMMITTED, "README.md": "old\n" });
    let calls = 0;
    const gen: Generator = (realRoot, outputRoot) => {
      calls++;
      if (calls === 1) writeTree(realRoot, { "README.md": "new\n" });
      writeTree(outputRoot, generatedOnly(COMMITTED));
      writeTree(realRoot, { "lib/other/gen/api.ts": "export const x = 1;\n" });
    };
    await assert.rejects(() => run(root, gen), (err) => {
      assert.ok(err instanceof CodegenCheckError);
      assert.match(err.message, /wrote into the real workspace/);
      assert.match(err.message, /added: lib\/other\/gen\/api\.ts/);
      assert.doesNotMatch(err.message, /README\.md/);
      return true;
    });
    // orval's stray file is removed, but the other tool's edit is kept.
    assert.equal(fs.existsSync(path.join(root, "lib/other/gen/api.ts")), false);
    assert.equal(fs.readFileSync(path.join(root, "README.md"), "utf8"), "new\n");
  });

  it("blames orval for a one-off change inside its own output folders", async () => {
    const root = makeDir(COMMITTED);
    let calls = 0;
    const gen: Generator = (realRoot, outputRoot) => {
      calls++;
      if (calls === 1) writeTree(realRoot, { "lib/zod/gen/api.ts": "overwritten\n" });
      writeTree(outputRoot, generatedOnly(COMMITTED));
    };
    await assert.rejects(() => run(root, gen), /changed: lib\/zod\/gen\/api\.ts/);
  });

  it("cleans up both scratch dirs when generation runs twice", async () => {
    const root = makeDir({ ...COMMITTED, "README.md": "old\n" });
    const outs: string[] = [];
    const gen: Generator = (realRoot, outputRoot) => {
      outs.push(outputRoot);
      if (outs.length === 1) writeTree(realRoot, { "README.md": "new\n" });
      writeTree(outputRoot, generatedOnly(COMMITTED));
    };
    await run(root, gen);
    assert.equal(outs.length, 2);
    assert.notEqual(outs[0], outs[1]);
    for (const o of outs) assert.equal(fs.existsSync(o), false);
  });

  it("ignores writes into build and dependency folders during generation", async () => {
    const root = makeDir(COMMITTED);
    const gen: Generator = (realRoot, outputRoot) => {
      writeTree(outputRoot, generatedOnly(COMMITTED));
      writeTree(realRoot, {
        "node_modules/.cache/x.json": "{}",
        "lib/zod/dist/index.js": "1",
        "lib/zod/tsconfig.tsbuildinfo": "{}",
        "lib/zod/dist/index.d.ts": "export {};",
        "node_modules/pkg/gen/api.ts": "export const x = 1;\n",
      });
    };
    assert.deepEqual((await run(root, gen)).problems, []);
  });

  it("fails and cleans up when a generator writes API code into a skipped build folder", async () => {
    const root = makeDir({ ...COMMITTED, "lib/zod/dist/index.js": "1" });
    const strayWriter: Generator = (realRoot, outputRoot) => {
      writeTree(outputRoot, generatedOnly(COMMITTED));
      writeTree(realRoot, {
        "lib/zod/dist/gen/api.ts": "export const HealthCheckResponse = 1;\n",
        "tmp/lib/client/gen/api.ts": "export const getHealth = 1;\n",
        ".cache/orval/schemas/user.tsx": "export type User = {};\n",
      });
    };
    await assert.rejects(() => run(root, strayWriter), (err) => {
      assert.ok(err instanceof CodegenCheckError);
      assert.match(err.message, /wrote into the real workspace/);
      assert.match(err.message, /added \(in a skipped build folder\): lib\/zod\/dist\/gen\/api\.ts/);
      assert.match(err.message, /added \(in a skipped build folder\): tmp\/lib\/client\/gen\/api\.ts/);
      assert.match(err.message, /added \(in a skipped build folder\): \.cache\/orval\/schemas\/user\.tsx/);
      assert.match(err.message, /put back to how they were/);
      return true;
    });
    // Stray files and the folders created for them are gone; the existing dist and its build output stay.
    assertWorkspaceIs(root, { ...COMMITTED, "lib/zod/dist/index.js": "1" });
    assert.equal(fs.existsSync(path.join(root, "lib/zod/dist/gen")), false);
    assert.equal(fs.existsSync(path.join(root, "tmp")), false);
    assert.equal(fs.existsSync(path.join(root, ".cache")), false);
  });

  it("reports API code rewritten in a skipped build folder as not restorable", async () => {
    const root = makeDir({ ...COMMITTED, "dist/keep.ts": "2" });
    let calls = 0;
    // Rewrites the same file on every run, so it is blamed on orval.
    const gen: Generator = (realRoot, outputRoot) => {
      writeTree(outputRoot, generatedOnly(COMMITTED));
      const later = new Date(Date.now() + 5000 * ++calls);
      fs.utimesSync(path.join(realRoot, "dist/keep.ts"), later, later);
    };
    await assert.rejects(() => run(root, gen), (err) => {
      assert.ok(err instanceof CodegenCheckError);
      assert.match(err.message, /rewritten \(in a skipped build folder\): dist\/keep\.ts/);
      assert.match(err.message, /could not be put back automatically/);
      assert.match(err.message, /could not restore dist\/keep\.ts/);
      return true;
    });
  });

  it("never writes into the committed generated dirs", async () => {
    const root = makeDir(COMMITTED);
    const fresh = { ...generatedOnly(COMMITTED), "lib/zod/gen/api.ts": "changed\n" };
    await run(root, fakeGenerator(fresh));
    assert.equal(fs.readFileSync(path.join(root, "lib/zod/gen/api.ts"), "utf8"), COMMITTED["lib/zod/gen/api.ts"]);
  });
});

// ---- Signal scenarios ---------------------------------------------------------
//
// Every signal the check handles (INTERRUPT_EXIT_CODES) must go through every
// real-signal scenario below, both as the signal that stops the check and,
// where a scenario sends a second one, as that later signal. The
// "signal scenario coverage" tests fail when a signal is added to the check
// without being added here, or when a listed exit code disagrees with it.

type FirstSignalCase = readonly [sig: NodeJS.Signals, code: number];
/** First signal, its exit code, then the signal sent while the check is still stopping. */
type FollowUpSignalCase = readonly [sig: NodeJS.Signals, code: number, other: NodeJS.Signals];

/** A real signal to the check process while orval is running. */
const FIRST_SIGNAL_CASES: readonly FirstSignalCase[] = [
  ["SIGTERM", 143],
  ["SIGINT", 130],
  ["SIGHUP", 129], // terminal closed
];
/** A real signal to the check while orval ignores the request to stop. */
const FORCE_STOP_SIGNAL_CASES: readonly FirstSignalCase[] = [
  ["SIGINT", 130],
  ["SIGTERM", 143],
  ["SIGHUP", 129], // terminal closed
];
/** A second signal while orval is still stopping after the first. */
const REPEATED_SIGNAL_CASES: readonly FollowUpSignalCase[] = [
  ["SIGINT", 130, "SIGTERM"],
  ["SIGTERM", 143, "SIGINT"],
  ["SIGHUP", 129, "SIGINT"],
  ["SIGINT", 130, "SIGHUP"],
];
/** Further signals while the workspace is being put back. */
const PUT_BACK_SIGNAL_CASES: readonly FollowUpSignalCase[] = [
  ["SIGINT", 130, "SIGTERM"],
  ["SIGTERM", 143, "SIGINT"],
  ["SIGHUP", 129, "SIGINT"],
  ["SIGINT", 130, "SIGHUP"],
];
/** Signals that arrive while the check is reporting an orval failure. */
const LATE_FAILURE_SIGNAL_CASES: readonly FollowUpSignalCase[] = [
  ["SIGINT", 130, "SIGTERM"],
  ["SIGTERM", 143, "SIGINT"],
  ["SIGHUP", 129, "SIGINT"],
  ["SIGINT", 130, "SIGHUP"],
];
/** Signals that arrive only after generation finished. */
const LATE_SIGNAL_CASES: readonly FollowUpSignalCase[] = [
  ["SIGINT", 130, "SIGTERM"],
  ["SIGTERM", 143, "SIGINT"],
  ["SIGHUP", 129, "SIGINT"],
  ["SIGINT", 130, "SIGHUP"],
];

describe("signal scenario coverage", () => {
  const handled = Object.keys(INTERRUPT_EXIT_CODES).sort();
  const scenarios: [string, readonly (FirstSignalCase | FollowUpSignalCase)[]][] = [
    ["first signal while orval runs", FIRST_SIGNAL_CASES],
    ["signal while orval ignores the stop request", FORCE_STOP_SIGNAL_CASES],
    ["repeated signals while orval stops", REPEATED_SIGNAL_CASES],
    ["signals during the put-back", PUT_BACK_SIGNAL_CASES],
    ["signals after generation finished", LATE_SIGNAL_CASES],
    ["signals while an orval failure is reported", LATE_FAILURE_SIGNAL_CASES],
  ];

  it("every handled signal exits with 128 + its signal number", () => {
    for (const sig of handled) {
      const num = os.constants.signals[sig as NodeJS.Signals];
      assert.equal(typeof num, "number", `${sig} is not a signal this platform knows`);
      assert.equal(INTERRUPT_EXIT_CODES[sig], 128 + num, `exit code for ${sig}`);
    }
  });

  for (const [name, cases] of scenarios) {
    it(`"${name}" stops the check with every handled signal, with the check's exit code`, () => {
      const firsts = [...new Set(cases.map(([sig]) => sig))].sort();
      assert.deepEqual(firsts, handled, `signals that start the "${name}" scenario`);
      for (const [sig, code] of cases) {
        assert.equal(code, INTERRUPT_EXIT_CODES[sig], `"${name}" expects ${sig} to exit ${code}`);
      }
    });

    if (cases.some((c) => c.length === 3)) {
      it(`"${name}" sends every handled signal as the later signal too`, () => {
        const laters = [...new Set((cases as readonly FollowUpSignalCase[]).map(([, , other]) => other))].sort();
        assert.deepEqual(laters, handled, `later signals in the "${name}" scenario`);
        for (const [sig, , other] of cases as readonly FollowUpSignalCase[]) {
          assert.notEqual(sig, other, `"${name}" pairs ${sig} with itself`);
        }
      });
    }
  }
});

describe("interrupting the check", () => {
  /** Writes stray files into the workspace, then waits until it is told to stop. */
  const writeThenWait =
    (onWritten: () => void): Generator =>
    (realRoot, outputRoot, signal) => {
      writeTree(outputRoot, { "lib/zod/gen/partial.ts": "1\n" });
      writeTree(realRoot, { "lib/zod/gen/api.ts": "half-written\n", "lib/other/gen/api.ts": "x\n" });
      fs.rmSync(path.join(realRoot, "lib/client/gen/schemas/user.ts"));
      onWritten();
      return new Promise((resolve) => signal.addEventListener("abort", () => resolve(), { once: true }));
    };

  it("restores the workspace and lists what it put back when aborted mid-generation", async () => {
    const root = makeDir(COMMITTED);
    const controller = new AbortController();
    let outputRoot = "";
    const gen = writeThenWait(() => setImmediate(() => controller.abort("SIGTERM")));
    await assert.rejects(
      () => run(root, (r, out, sig) => ((outputRoot = out), gen(r, out, sig)), controller.signal),
      (err) => {
        assert.ok(err instanceof CodegenInterruptedError);
        assert.equal(err.signalName, "SIGTERM");
        assert.match(err.message, /stopped \(SIGTERM\) while orval was running/);
        assert.match(err.message, /put back to how they were/);
        assert.match(err.message, /changed: lib\/zod\/gen\/api\.ts/);
        assert.match(err.message, /added: lib\/other\/gen\/api\.ts/);
        assert.match(err.message, /removed: lib\/client\/gen\/schemas\/user\.ts/);
        return true;
      },
    );
    assertWorkspaceIs(root, COMMITTED);
    assert.equal(fs.existsSync(path.join(root, "lib/other")), false);
    assert.equal(fs.existsSync(outputRoot), false);
  });

  it("does not start generating when already aborted", async () => {
    const root = makeDir(COMMITTED);
    const controller = new AbortController();
    controller.abort("SIGINT");
    let called = false;
    await assert.rejects(
      () => run(root, () => void (called = true), controller.signal),
      (err) => err instanceof CodegenInterruptedError && /Nothing in the workspace had been changed/.test(err.message),
    );
    assert.equal(called, false);
    assertWorkspaceIs(root, COMMITTED);
  });

  for (const [sig, code] of FIRST_SIGNAL_CASES) {
    it(`a real ${sig} to the check process puts the workspace back and exits ${code}`, async () => {
      const root = makeDir(COMMITTED);
      const here = path.dirname(fileURLToPath(import.meta.url));
      const script = path.join(makeDir(), "interrupted-check.mts");
      fs.writeFileSync(
        script,
        [
          'import fs from "node:fs";',
          'import path from "node:path";',
          `import { runApiCodegenCheck } from ${JSON.stringify(pathToFileURL(path.join(here, "api-codegen.ts")).href)};`,
          "const root = process.argv[2];",
          "const code = await runApiCodegenCheck(root, {",
          `  generatedDirs: ${JSON.stringify(DIRS)},`,
          `  supportFiles: ${JSON.stringify(SUPPORT)},`,
          "  generate: (realRoot, _out, signal) => {",
          '    fs.writeFileSync(path.join(realRoot, "lib/zod/gen/api.ts"), "half-written\\n");',
          '    fs.mkdirSync(path.join(realRoot, "lib/other/gen"), { recursive: true });',
          '    fs.writeFileSync(path.join(realRoot, "lib/other/gen/api.ts"), "x\\n");',
          // An unresolved promise alone cannot keep Node alive until the parent sends its signal.
          "    setTimeout(() => process.exit(2), 15000);",
          '    console.log("WROTE");',
          '    return new Promise((resolve) => signal.addEventListener("abort", () => resolve(), { once: true }));',
          "  },",
          "});",
          "process.exit(code);",
          "",
        ].join("\n"),
      );
      const child = spawn(process.execPath, ["--import", "tsx", script, root], {
        cwd: path.join(here, ".."),
        stdio: ["ignore", "pipe", "pipe"],
      });
      let stdout = "";
      let stderr = "";
      child.stderr.on("data", (d) => (stderr += d));
      const exited = new Promise<number | null>((resolve) => child.on("close", (c) => resolve(c)));
      await new Promise<void>((resolve, reject) => {
        child.stdout.on("data", (d) => {
          stdout += d;
          if (stdout.includes("WROTE")) resolve();
        });
        child.on("close", () => reject(new Error(`check exited before writing:\n${stdout}\n${stderr}`)));
      });
      child.kill(sig);
      assert.equal(await exited, code, stderr);
      assert.match(stderr, new RegExp(`stopped \\(${sig}\\)`));
      assert.match(stderr, /changed: lib\/zod\/gen\/api\.ts/);
      assert.match(stderr, /added: lib\/other\/gen\/api\.ts/);
      assertWorkspaceIs(root, COMMITTED);
      assert.equal(fs.existsSync(path.join(root, "lib/other")), false);
    });
  }

  it("a real SIGINT during orval's second run still says the workspace is being put back and exits 130", async () => {
    const root = makeDir(COMMITTED);
    const here = path.dirname(fileURLToPath(import.meta.url));
    const script = path.join(makeDir(), "interrupted-rerun.mts");
    fs.writeFileSync(
      script,
      [
        'import fs from "node:fs";',
        'import path from "node:path";',
        `import { runApiCodegenCheck } from ${JSON.stringify(pathToFileURL(path.join(here, "api-codegen.ts")).href)};`,
        "const root = process.argv[2];",
        "let runs = 0;",
        "const code = await runApiCodegenCheck(root, {",
        `  generatedDirs: ${JSON.stringify(DIRS)},`,
        `  supportFiles: ${JSON.stringify(SUPPORT)},`,
        "  generate: (realRoot, _out, signal) => {",
        "    runs += 1;",
        // Both runs write into the workspace, so the first one triggers a rerun.
        '    fs.writeFileSync(path.join(realRoot, "lib/zod/gen/api.ts"), "half-written\\n");',
        '    fs.mkdirSync(path.join(realRoot, "lib/other/gen"), { recursive: true });',
        '    fs.writeFileSync(path.join(realRoot, "lib/other/gen/api.ts"), "x\\n");',
        "    if (runs === 1) return;",
        '    console.log("SECOND RUN");',
        '    return new Promise((resolve) => signal.addEventListener("abort", () => resolve(), { once: true }));',
        "  },",
        "});",
        'console.log(`RUNS ${runs}`);',
        "process.exit(code);",
        "",
      ].join("\n"),
    );
    const child = spawn(process.execPath, ["--import", "tsx", script, root], {
      cwd: path.join(here, ".."),
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stderr.on("data", (d) => (stderr += d));
    const exited = new Promise<number | null>((resolve) => child.on("close", (c) => resolve(c)));
    await new Promise<void>((resolve, reject) => {
      child.stdout.on("data", (d) => {
        stdout += d;
        if (stdout.includes("SECOND RUN")) resolve();
      });
      child.on("close", () => reject(new Error(`check exited before the second run:\n${stdout}\n${stderr}`)));
    });
    child.kill("SIGINT");
    assert.equal(await exited, 130, stderr);
    assert.match(stdout, /RUNS 2/);
    assert.match(stderr, /Received SIGINT: stopping orval and putting the workspace back\.\.\./);
    assert.doesNotMatch(stderr, /stopping the check\.\.\./);
    assert.match(stderr, /stopped \(SIGINT\) while orval was running/);
    assert.match(stderr, /put back to how they were/);
    assert.match(stderr, /changed: lib\/zod\/gen\/api\.ts/);
    assert.match(stderr, /added: lib\/other\/gen\/api\.ts/);
    assertWorkspaceIs(root, COMMITTED);
    assert.equal(fs.existsSync(path.join(root, "lib/other")), false);
  });

  /** True while `pid` is a live (non-zombie) process. */
  function isRunning(pid: number): boolean {
    try {
      process.kill(pid, 0);
    } catch {
      return false;
    }
    try {
      // A killed generator orphaned to an init that does not reap stays a zombie; it cannot write.
      const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
      return stat.slice(stat.lastIndexOf(")") + 2)[0] !== "Z";
    } catch (err) {
      // The process exited (and was reaped) between the two checks.
      return (err as NodeJS.ErrnoException).code !== "ENOENT";
    }
  }

  it("a SIGKILLed check does not leave the generator running", async () => {
    const root = makeDir(COMMITTED);
    const here = path.dirname(fileURLToPath(import.meta.url));
    const pidFile = path.join(makeDir(), "generator.pid");
    const script = path.join(makeDir(), "killed-check.mts");
    // A fake orval that records its pid and keeps writing into the workspace.
    const generator =
      `require("node:fs").writeFileSync(${JSON.stringify(pidFile)}, String(process.pid));` +
      'setInterval(() => require("node:fs").writeFileSync("lib/zod/gen/api.ts", String(Date.now())), 50);';
    fs.writeFileSync(
      script,
      [
        `import { runApiCodegenCheck, runGeneratorCommand } from ${JSON.stringify(pathToFileURL(path.join(here, "api-codegen.ts")).href)};`,
        "const root = process.argv[2];",
        "await runApiCodegenCheck(root, {",
        `  generatedDirs: ${JSON.stringify(DIRS)},`,
        `  supportFiles: ${JSON.stringify(SUPPORT)},`,
        "  generate: (realRoot, _out, signal) =>",
        `    runGeneratorCommand(process.execPath, ["-e", ${JSON.stringify(generator)}], { cwd: realRoot, timeoutMs: 60_000, signal }),`,
        "});",
        "",
      ].join("\n"),
    );
    const child = spawn(process.execPath, ["--import", "tsx", script, root], {
      cwd: path.join(here, ".."),
      stdio: ["ignore", "ignore", "pipe"],
    });
    let stderr = "";
    child.stderr.on("data", (d) => (stderr += d));
    const exited = new Promise<void>((resolve) => child.on("close", () => resolve()));

    const deadline = Date.now() + 20_000;
    while (!fs.existsSync(pidFile) || !fs.readFileSync(pidFile, "utf8")) {
      assert.ok(child.exitCode === null, `check exited before the generator started:\n${stderr}`);
      assert.ok(Date.now() < deadline, "generator never started");
      await new Promise((r) => setTimeout(r, 50));
    }
    const genPid = Number(fs.readFileSync(pidFile, "utf8"));
    assert.ok(isRunning(genPid));

    child.kill("SIGKILL");
    await exited;
    const goneBy = Date.now() + 5000;
    while (isRunning(genPid) && Date.now() < goneBy) await new Promise((r) => setTimeout(r, 50));
    const stillRunning = isRunning(genPid);
    if (stillRunning) {
      try {
        process.kill(genPid, "SIGKILL");
      } catch {
        // Already gone.
      }
    }
    assert.equal(stillRunning, false, "the generator kept running after the check was SIGKILLed");
  });

  // Ctrl-C and a closed terminal against an orval that never stops when asked:
  // the check must force-stop it (and anything it started) after the grace
  // period, put the workspace back and still exit with the signal's code.
  for (const [sig, code] of FORCE_STOP_SIGNAL_CASES) {
    it(`a real ${sig} force-stops a generator that ignores the stop request and exits ${code}`, async () => {
      const root = makeDir(COMMITTED);
      const here = path.dirname(fileURLToPath(import.meta.url));
      const pidDir = makeDir();
      const script = path.join(makeDir(), "stubborn-check.mts");
      // A short grace period keeps this test fast; the force-stop path is the same.
      const graceMs = 500;
      // A fake orval that ignores SIGTERM, starts a helper that ignores it too,
      // and keeps writing into the workspace until it is killed outright.
      const stubborn = (name: string) =>
        'process.on("SIGTERM", () => {});' +
        `require("node:fs").writeFileSync(${JSON.stringify(path.join(pidDir, name))}, String(process.pid));` +
        'setInterval(() => require("node:fs").writeFileSync("lib/zod/gen/api.ts", String(Date.now())), 50);';
      const generator =
        `require("node:child_process").spawn(process.execPath, ["-e", ${JSON.stringify(stubborn("helper.pid"))}], { stdio: "ignore" });` +
        stubborn("generator.pid") +
        'require("node:fs").mkdirSync("lib/other/gen", { recursive: true });' +
        'require("node:fs").writeFileSync("lib/other/gen/api.ts", "x\\n");';
      fs.writeFileSync(
        script,
        [
          `import { runApiCodegenCheck, runGeneratorCommand } from ${JSON.stringify(pathToFileURL(path.join(here, "api-codegen.ts")).href)};`,
          "const root = process.argv[2];",
          "const code = await runApiCodegenCheck(root, {",
          `  killGraceMs: ${graceMs},`,
          `  generatedDirs: ${JSON.stringify(DIRS)},`,
          `  supportFiles: ${JSON.stringify(SUPPORT)},`,
          "  generate: (realRoot, _out, signal) =>",
          `    runGeneratorCommand(process.execPath, ["-e", ${JSON.stringify(generator)}], { cwd: realRoot, timeoutMs: 120_000, signal, killGraceMs: ${graceMs} }),`,
          "});",
          "process.exit(code);",
          "",
        ].join("\n"),
      );
      const child = spawn(process.execPath, ["--import", "tsx", script, root], {
        cwd: path.join(here, ".."),
        stdio: ["ignore", "ignore", "pipe"],
      });
      let stderr = "";
      child.stderr.on("data", (d) => (stderr += d));
      const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) =>
        child.on("close", (c, s) => resolve({ code: c, signal: s })),
      );
      const pidFiles = ["generator.pid", "helper.pid"].map((n) => path.join(pidDir, n));
      const startBy = Date.now() + 20_000;
      while (!pidFiles.every((f) => fs.existsSync(f) && fs.readFileSync(f, "utf8"))) {
        assert.ok(child.exitCode === null, `check exited before the generator started:\n${stderr}`);
        assert.ok(Date.now() < startBy, "generator never started");
        await new Promise((r) => setTimeout(r, 50));
      }
      const pids = pidFiles.map((f) => Number(fs.readFileSync(f, "utf8")));
      // Let the generator write its stray file and settle into its loop.
      await new Promise((r) => setTimeout(r, 200));
      assert.ok(pids.every(isRunning));

      const sentAt = Date.now();
      child.kill(sig);
      // The check gives the generator `graceMs` after SIGTERM; it must not
      // wait (much) longer than that, let alone forever.
      const limit = new Promise<"timeout">((r) => setTimeout(() => r("timeout"), 15_000).unref());
      const result = await Promise.race([exited, limit]);
      const elapsed = Date.now() - sentAt;
      const leftover = pids.filter(isRunning);
      if (result === "timeout") child.kill("SIGKILL");
      for (const pid of leftover) process.kill(pid, "SIGKILL");
      assert.notEqual(result, "timeout", `the check never exited after ${sig}:\n${stderr}`);
      assert.deepEqual(result, { code, signal: null }, stderr);
      // It really waited for the stop request to be ignored, then forced it.
      assert.ok(elapsed >= graceMs - 50, `the check exited after only ${elapsed} ms`);
      assert.ok(elapsed < GENERATOR_KILL_GRACE_MS, `took ${elapsed} ms, so the default grace period was used`);
      assert.deepEqual(leftover, [], "a generator process was left running");
      assert.match(stderr, new RegExp(`Received ${sig}`));
      assert.match(stderr, new RegExp(`stopped \\(${sig}\\)`));
      assert.match(stderr, /changed: lib\/zod\/gen\/api\.ts/);
      assert.match(stderr, /added: lib\/other\/gen\/api\.ts/);
      assertWorkspaceIs(root, COMMITTED);
      assert.equal(fs.existsSync(path.join(root, "lib/other")), false);
    });
  }

  it("the repeat-signal wait message uses the configured grace period", async () => {
    const root = makeDir(COMMITTED);
    const here = path.dirname(fileURLToPath(import.meta.url));
    const script = path.join(makeDir(), "long-grace-check.mts");
    const killGraceMs = 30_000;
    fs.writeFileSync(
      script,
      [
        `import { runApiCodegenCheck } from ${JSON.stringify(pathToFileURL(path.join(here, "api-codegen.ts")).href)};`,
        "const code = await runApiCodegenCheck(process.argv[2], {",
        `  generatedDirs: ${JSON.stringify(DIRS)},`,
        `  supportFiles: ${JSON.stringify(SUPPORT)},`,
        `  killGraceMs: ${killGraceMs},`,
        "  generate: (_root, _out, signal) => {",
        '    console.log("STARTED");',
        "    return new Promise((resolve) =>",
        '      signal.addEventListener("abort", () => { console.log("STOPPING"); setTimeout(resolve, 1000); }, { once: true }),',
        "    );",
        "  },",
        "});",
        "process.exit(code);",
        "",
      ].join("\n"),
    );
    const child = spawn(process.execPath, ["--import", "tsx", script, root], {
      cwd: path.join(here, ".."),
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stderr.on("data", (d) => (stderr += d));
    const exited = new Promise<number | null>((resolve) => child.on("close", (c) => resolve(c)));
    const waitFor = (marker: string) =>
      new Promise<void>((resolve, reject) => {
        const check = () => stdout.includes(marker) && resolve();
        child.stdout.on("data", (d) => ((stdout += d), check()));
        child.on("close", () => reject(new Error(`check exited before ${marker}:\n${stdout}\n${stderr}`)));
        check();
      });
    const started = waitFor("STARTED");
    await started;
    const stopping = waitFor("STOPPING");
    child.kill("SIGINT");
    await stopping;
    // Let the first signal's handling finish before the repeat (see signal-test races).
    await new Promise((r) => setTimeout(r, 200));
    child.kill("SIGINT");
    assert.equal(await exited, 130, stderr);
    const waitLine = stderr.match(/Still putting the workspace back, please wait up to (\d+)s more\.\.\./);
    assert.ok(waitLine, stderr);
    const secondsLeft = Number(waitLine[1]);
    // Well above the 5s default, and never more than the configured period.
    assert.ok(secondsLeft > GENERATOR_KILL_GRACE_MS / 1000 && secondsLeft <= killGraceMs / 1000, stderr);
  });

  it("force-stops a generator (and its child) that ignores SIGTERM once the grace period runs out", async () => {
    // A short grace period keeps the test fast; the SIGKILL fallback is the same.
    const GRACE_MS = 1000;
    const dir = makeDir();
    const pidFile = path.join(dir, "pids");
    // A fake orval stuck in a way Ctrl-C cannot fix: it and a helper it starts
    // both trap and ignore SIGTERM, so only the SIGKILL fallback can stop them.
    const helper = 'process.on("SIGTERM", () => {}); setInterval(() => {}, 1000);';
    const generator =
      'process.on("SIGTERM", () => {});' +
      `const h = require("node:child_process").spawn(process.execPath, ["-e", ${JSON.stringify(helper)}], { stdio: "ignore" });` +
      `setTimeout(() => require("node:fs").writeFileSync(${JSON.stringify(pidFile)}, process.pid + " " + h.pid), 300);` +
      "setInterval(() => {}, 1000);";
    const controller = new AbortController();
    const settled = runGeneratorCommand(process.execPath, ["-e", generator], {
      cwd: dir,
      timeoutMs: 120_000,
      signal: controller.signal,
      killGraceMs: GRACE_MS,
    }).then(
      () => ({ ok: true as const, at: Date.now() }),
      (err: unknown) => ({ ok: false as const, err, at: Date.now() }),
    );

    const deadline = Date.now() + 20_000;
    while (!fs.existsSync(pidFile) || !fs.readFileSync(pidFile, "utf8")) {
      assert.ok(Date.now() < deadline, "generator never started");
      await new Promise((r) => setTimeout(r, 50));
    }
    const pids = fs.readFileSync(pidFile, "utf8").trim().split(" ").map(Number);
    assert.equal(pids.length, 2);
    for (const pid of pids) assert.ok(isRunning(pid), `pid ${pid} is not running before the abort`);

    const abortedAt = Date.now();
    controller.abort("SIGINT");
    // Fail fast instead of hanging until the 2-minute time limit if SIGKILL never comes.
    const limit = GRACE_MS + 3000;
    let limitTimer: NodeJS.Timeout | undefined;
    const result = await Promise.race([
      settled,
      new Promise<"hung">((r) => (limitTimer = setTimeout(() => r("hung"), limit))),
    ]);
    clearTimeout(limitTimer);
    const leftovers = pids.filter(isRunning);
    for (const pid of leftovers) process.kill(pid, "SIGKILL");
    assert.notEqual(result, "hung", `the generator was not force-stopped within ${limit}ms of the abort`);
    assert.ok(result !== "hung" && !result.ok, "an aborted generator must not count as a success");
    const elapsed = result.at - abortedAt;
    // It survived SIGTERM, so it can only have been stopped by the SIGKILL after the grace period.
    assert.ok(elapsed >= GRACE_MS - 100, `settled after ${elapsed}ms, before the grace period ended`);
    assert.ok(result.err instanceof CodegenCheckError);
    assert.match(result.err.message, /killed by SIGKILL/);
    assert.deepEqual(leftovers, [], "the generator or its helper was still running after it was force-stopped");
  });

  for (const [sig, code, other] of REPEATED_SIGNAL_CASES) {
    it(`repeated signals (${sig}, then ${other}) do not kill the check before the workspace is put back`, async () => {
      const root = makeDir(COMMITTED);
      const here = path.dirname(fileURLToPath(import.meta.url));
      const script = path.join(makeDir(), "repeat-interrupted-check.mts");
      // The fake orval, like the real one, takes a while to stop once asked:
      // it reports STOPPING, then keeps going (and writes one more stray file)
      // before exiting, so later signals arrive while the check is still
      // waiting for it and has not put the workspace back yet.
      fs.writeFileSync(
        script,
        [
          'import fs from "node:fs";',
          'import path from "node:path";',
          `import { runApiCodegenCheck } from ${JSON.stringify(pathToFileURL(path.join(here, "api-codegen.ts")).href)};`,
          "const root = process.argv[2];",
          "const code = await runApiCodegenCheck(root, {",
          `  generatedDirs: ${JSON.stringify(DIRS)},`,
          `  supportFiles: ${JSON.stringify(SUPPORT)},`,
          "  generate: (realRoot, _out, signal) => {",
          '    fs.writeFileSync(path.join(realRoot, "lib/zod/gen/api.ts"), "half-written\\n");',
          '    fs.rmSync(path.join(realRoot, "lib/client/gen/schemas/user.ts"));',
          '    console.log("WROTE");',
          "    return new Promise((resolve) =>",
          '      signal.addEventListener("abort", () => {',
          '        console.log("STOPPING");',
          "        setTimeout(() => {",
          '          fs.mkdirSync(path.join(realRoot, "lib/other/gen"), { recursive: true });',
          '          fs.writeFileSync(path.join(realRoot, "lib/other/gen/api.ts"), "late\\n");',
          '          console.log("STOPPED");',
          "          resolve();",
          "        }, 1000);",
          "      }, { once: true }),",
          "    );",
          "  },",
          "});",
          'console.log("EXITING");',
          "process.exit(code);",
          "",
        ].join("\n"),
      );
      const child = spawn(process.execPath, ["--import", "tsx", script, root], {
        cwd: path.join(here, ".."),
        stdio: ["ignore", "pipe", "pipe"],
      });
      let stdout = "";
      let stderr = "";
      child.stderr.on("data", (d) => (stderr += d));
      const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) =>
        child.on("close", (c, s) => resolve({ code: c, signal: s })),
      );
      const waiters: { marker: string; resolve: () => void }[] = [];
      child.stdout.on("data", (d) => {
        stdout += d;
        for (const w of waiters.filter((w) => stdout.includes(w.marker))) w.resolve();
      });
      const waitFor = (marker: string) =>
        new Promise<void>((resolve, reject) => {
          if (stdout.includes(marker)) return resolve();
          waiters.push({ marker, resolve });
          child.on("close", () => reject(new Error(`check exited before ${marker}:\n${stdout}\n${stderr}`)));
        });
      await waitFor("WROTE");
      // Impatient Ctrl-C: two signals in quick succession...
      child.kill(sig);
      child.kill(sig);
      // ...and more of both kinds while orval is still stopping. STOPPING is
      // printed from inside the first signal's handling, so wait a moment for
      // that handling to finish; otherwise these could be queued behind it and
      // never test what a late signal does.
      await waitFor("STOPPING");
      await new Promise((r) => setTimeout(r, 200));
      assert.equal(stdout.includes("STOPPED"), false, "the fake orval stopped before the late signals were sent");
      child.kill(sig);
      child.kill(other);
      const result = await exited;
      assert.deepEqual(result, { code, signal: null }, stderr);
      // The check waited for the generator to finish and then exited normally.
      assert.match(stdout, /STOPPED[\s\S]*EXITING/);
      assert.equal(stderr.match(/Received SIG/g)?.length, 1, stderr);
      // The repeats were acknowledged once, not once per press.
      assert.equal(stderr.match(/Still putting the workspace back/g)?.length, 1, stderr);
      // ...and say at most how long orval has left before it is force-stopped.
      const waitLine = stderr.match(/Still putting the workspace back, please wait up to (\d+)s more\.\.\./);
      assert.ok(waitLine, stderr);
      const secondsLeft = Number(waitLine[1]);
      assert.ok(secondsLeft >= 1 && secondsLeft <= GENERATOR_KILL_GRACE_MS / 1000, stderr);
      assert.match(stderr, new RegExp(`Received ${sig}[\\s\\S]*Still putting the workspace back[\\s\\S]*stopped \\(${sig}\\)`));
      assert.match(stderr, new RegExp(`Received ${sig}: stopping orval and putting the workspace back\\.\\.\\.`));
      assert.doesNotMatch(stderr, /stopping the check/);
      assert.match(stderr, new RegExp(`stopped \\(${sig}\\)`));
      assert.match(stderr, /changed: lib\/zod\/gen\/api\.ts/);
      assert.match(stderr, /removed: lib\/client\/gen\/schemas\/user\.ts/);
      assert.match(stderr, /added: lib\/other\/gen\/api\.ts/);
      assertWorkspaceIs(root, COMMITTED);
      assert.equal(fs.existsSync(path.join(root, "lib/other")), false);
    });
  }

  it("a repeat signal after orval's force-stop grace period says 'a moment more', not a countdown", async () => {
    const root = makeDir(COMMITTED);
    const here = path.dirname(fileURLToPath(import.meta.url));
    const script = path.join(makeDir(), "late-repeat-check.mts");
    // A short grace period keeps this test fast. The fake orval ignores the
    // request to stop for longer than it (as a SIGTERM-ignoring orval would
    // until it is force-killed), so the repeat press below lands after the
    // grace period has run out while the check is still busy.
    const graceMs = 200;
    const stallMs = graceMs + 1000;
    fs.writeFileSync(
      script,
      [
        'import fs from "node:fs";',
        'import path from "node:path";',
        `import { runApiCodegenCheck } from ${JSON.stringify(pathToFileURL(path.join(here, "api-codegen.ts")).href)};`,
        "const root = process.argv[2];",
        "const code = await runApiCodegenCheck(root, {",
        `  killGraceMs: ${graceMs},`,
        `  generatedDirs: ${JSON.stringify(DIRS)},`,
        `  supportFiles: ${JSON.stringify(SUPPORT)},`,
        "  generate: (realRoot, _out, signal) => {",
        '    fs.writeFileSync(path.join(realRoot, "lib/zod/gen/api.ts"), "half-written\\n");',
        '    console.log("WROTE");',
        "    return new Promise((resolve) =>",
        '      signal.addEventListener("abort", () => {',
        '        console.log("STOPPING");',
        "        setTimeout(() => {",
        '          console.log("STOPPED");',
        "          resolve();",
        `        }, ${stallMs});`,
        "      }, { once: true }),",
        "    );",
        "  },",
        "});",
        "process.exit(code);",
        "",
      ].join("\n"),
    );
    const child = spawn(process.execPath, ["--import", "tsx", script, root], {
      cwd: path.join(here, ".."),
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stderr.on("data", (d) => (stderr += d));
    const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) =>
      child.on("close", (c, s) => resolve({ code: c, signal: s })),
    );
    const waitFor = (marker: string) =>
      new Promise<void>((resolve, reject) => {
        const check = () => stdout.includes(marker) && resolve();
        child.stdout.on("data", (d) => {
          stdout += d;
          check();
        });
        check();
        child.on("close", () => reject(new Error(`check exited before ${marker}:\n${stdout}\n${stderr}`)));
      });
    const wrote = waitFor("WROTE");
    const stopping = waitFor("STOPPING");
    await wrote;
    child.kill("SIGINT");
    await stopping;
    // Wait until the grace period has clearly run out, then press again.
    await new Promise((r) => setTimeout(r, graceMs + 400));
    assert.equal(stdout.includes("STOPPED"), false, "the fake orval stopped before the late signal was sent");
    child.kill("SIGINT");
    const result = await exited;
    assert.deepEqual(result, { code: 130, signal: null }, stderr);
    assert.equal(stderr.match(/Still putting the workspace back/g)?.length, 1, stderr);
    assert.match(stderr, /Still putting the workspace back, please wait a moment more\.\.\./);
    assert.doesNotMatch(stderr, /wait up to/);
    assertWorkspaceIs(root, COMMITTED);
  });

  for (const [sig, code, other] of PUT_BACK_SIGNAL_CASES) {
    it(`signals (${sig}, ${other}) sent while the workspace is being put back after a ${sig} do not stop it halfway`, async () => {
      const root = makeDir(COMMITTED);
      const here = path.dirname(fileURLToPath(import.meta.url));
      const script = path.join(makeDir(), "put-back-interrupted-check.mts");
      // Once the fake orval has stopped, the next file write into the
      // workspace is the check putting a file back. The script wraps
      // fs.writeFileSync so that, right after that first file is restored, it
      // prints PUTTING_BACK and holds the put-back for a while: signals the
      // test sends then arrive with the workspace only partly restored. If
      // the put-back stops writing files this way (e.g. it becomes async), no
      // PUTTING_BACK appears and the test fails instead of passing vacuously.
      fs.writeFileSync(
        script,
        [
          'import fs from "node:fs";',
          'import path from "node:path";',
          `import { runApiCodegenCheck } from ${JSON.stringify(pathToFileURL(path.join(here, "api-codegen.ts")).href)};`,
          "const root = process.argv[2];",
          "const writeFileSync = fs.writeFileSync;",
          "let stopped = false;",
          "let paused = false;",
          "fs.writeFileSync = (file, ...rest) => {",
          "  writeFileSync(file, ...rest);",
          "  if (stopped && !paused && String(file).startsWith(root)) {",
          "    paused = true;",
          '    console.log(`PUTTING_BACK ${path.relative(root, String(file))}`);',
          "    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1500);",
          '    console.log("RESUMED");',
          "  }",
          "};",
          "const code = await runApiCodegenCheck(root, {",
          `  generatedDirs: ${JSON.stringify(DIRS)},`,
          `  supportFiles: ${JSON.stringify(SUPPORT)},`,
          "  generate: (realRoot, _out, signal) => {",
          '    writeFileSync(path.join(realRoot, "lib/zod/gen/api.ts"), "half-written\\n");',
          '    fs.rmSync(path.join(realRoot, "lib/client/gen/schemas/user.ts"));',
          '    fs.mkdirSync(path.join(realRoot, "lib/other/gen"), { recursive: true });',
          '    writeFileSync(path.join(realRoot, "lib/other/gen/api.ts"), "x\\n");',
          '    console.log("WROTE");',
          "    return new Promise((resolve) =>",
          '      signal.addEventListener("abort", () => ((stopped = true), resolve()), { once: true }),',
          "    );",
          "  },",
          "});",
          'console.log("EXITING");',
          "process.exit(code);",
          "",
        ].join("\n"),
      );
      const child = spawn(process.execPath, ["--import", "tsx", script, root], {
        cwd: path.join(here, ".."),
        stdio: ["ignore", "pipe", "pipe"],
      });
      let stdout = "";
      let stderr = "";
      child.stderr.on("data", (d) => (stderr += d));
      const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) =>
        child.on("close", (c, s) => resolve({ code: c, signal: s })),
      );
      const waiters: { marker: string; resolve: () => void }[] = [];
      child.stdout.on("data", (d) => {
        stdout += d;
        for (const w of waiters.filter((w) => stdout.includes(w.marker))) w.resolve();
      });
      const waitFor = (marker: string) =>
        new Promise<void>((resolve, reject) => {
          if (stdout.includes(marker)) return resolve();
          waiters.push({ marker, resolve });
          child.on("close", () => reject(new Error(`check exited before ${marker}:\n${stdout}\n${stderr}`)));
        });
      await waitFor("WROTE");
      child.kill(sig);
      await waitFor("PUTTING_BACK");
      // The put-back is mid-way: one file is back, the rest are not yet.
      assert.equal(stdout.includes("RESUMED"), false, "the put-back resumed before the late signals were sent");
      assert.equal(fs.existsSync(path.join(root, "lib/other/gen/api.ts")), true, "the put-back had already finished");
      child.kill(sig);
      child.kill(other);
      const result = await exited;
      assert.deepEqual(result, { code, signal: null }, `${stdout}\n${stderr}`);
      assert.match(stdout, /PUTTING_BACK[\s\S]*RESUMED[\s\S]*EXITING/);
      assert.equal(stderr.match(/Received SIG/g)?.length, 1, stderr);
      assert.match(stderr, new RegExp(`stopped \\(${sig}\\)`));
      assert.match(stderr, /changed: lib\/zod\/gen\/api\.ts/);
      assert.match(stderr, /removed: lib\/client\/gen\/schemas\/user\.ts/);
      assert.match(stderr, /added: lib\/other\/gen\/api\.ts/);
      assertWorkspaceIs(root, COMMITTED);
      assert.equal(fs.existsSync(path.join(root, "lib/other")), false);
    });
  }

  for (const [sig, code, other] of LATE_SIGNAL_CASES) {
    it(`a ${sig} (then ${other}) after generation finished exits ${code} and says the workspace was not changed`, async () => {
      const root = makeDir(COMMITTED);
      const here = path.dirname(fileURLToPath(import.meta.url));
      const script = path.join(makeDir(), "late-interrupted-check.mts");
      // The fake orval writes matching output into the scratch dir and returns
      // without ever seeing an abort. Right after it returns, a queued
      // microtask blocks the thread for a while (standing in for a slow
      // comparison), so the test's signals arrive after generation finished
      // and are only handled once the check has its result.
      fs.writeFileSync(
        script,
        [
          'import fs from "node:fs";',
          'import path from "node:path";',
          `import { runApiCodegenCheck } from ${JSON.stringify(pathToFileURL(path.join(here, "api-codegen.ts")).href)};`,
          "const root = process.argv[2];",
          `const files = ${JSON.stringify(generatedOnly(COMMITTED))};`,
          "const code = await runApiCodegenCheck(root, {",
          `  generatedDirs: ${JSON.stringify(DIRS)},`,
          `  supportFiles: ${JSON.stringify(SUPPORT)},`,
          "  generate: (_realRoot, out) => {",
          "    for (const [rel, content] of Object.entries(files)) {",
          "      fs.mkdirSync(path.dirname(path.join(out, rel)), { recursive: true });",
          "      fs.writeFileSync(path.join(out, rel), content);",
          "    }",
          "    queueMicrotask(() => {",
          '      console.log("GENERATED");',
          "      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1500);",
          '      console.log("BLOCK OVER");',
          "    });",
          "  },",
          "});",
          'console.log("EXITING");',
          "process.exit(code);",
          "",
        ].join("\n"),
      );
      const child = spawn(process.execPath, ["--import", "tsx", script, root], {
        cwd: path.join(here, ".."),
        stdio: ["ignore", "pipe", "pipe"],
      });
      let stdout = "";
      let stderr = "";
      child.stderr.on("data", (d) => (stderr += d));
      const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) =>
        child.on("close", (c, s) => resolve({ code: c, signal: s })),
      );
      await new Promise<void>((resolve, reject) => {
        child.stdout.on("data", (d) => {
          stdout += d;
          if (stdout.includes("GENERATED")) resolve();
        });
        child.on("close", () => reject(new Error(`check exited before generating:\n${stdout}\n${stderr}`)));
      });
      // Gaps between the signals keep the kernel from merging identical ones.
      child.kill(sig);
      await new Promise((r) => setTimeout(r, 100));
      child.kill(sig);
      await new Promise((r) => setTimeout(r, 100));
      child.kill(other);
      assert.equal(stdout.includes("BLOCK OVER"), false, "the signals were sent after the check had moved on");
      const result = await exited;
      assert.deepEqual(result, { code, signal: null }, `${stdout}\n${stderr}`);
      assert.match(stdout, /BLOCK OVER[\s\S]*EXITING/);
      assert.equal(stderr.match(/Received SIG/g)?.length, 1, stderr);
      assert.match(stderr, new RegExp(`Received ${sig}: stopping the check\\.\\.\\.`));
      assert.equal(stderr.match(/Still stopping the check, please wait a moment\.\.\./g)?.length, 1, stderr);
      // Nothing was being put back, so the messages must not say so.
      assert.doesNotMatch(stderr, /putting the workspace back|stopping orval/);
      assert.match(stderr, new RegExp(`stopped \\(${sig}\\); the workspace was not changed\\.`));
      assert.doesNotMatch(stderr, /while orval was running|put back to how they were|matches lib\/api-spec/);
      assert.doesNotMatch(stdout, /matches lib\/api-spec/);
      assertWorkspaceIs(root, COMMITTED);
    });
  }

  // The failure path removes its signal handlers on return too, so a Ctrl-C
  // pressed while the failure is being worked out must still be seen.
  for (const [sig, code, other] of LATE_FAILURE_SIGNAL_CASES) {
    it(`a ${sig} (then ${other}) while the check is reporting an orval failure still prints it and exits ${code}`, async () => {
      const root = makeDir(COMMITTED);
      const here = path.dirname(fileURLToPath(import.meta.url));
      const script = path.join(makeDir(), "late-failed-check.mts");
      // The fake orval fails without ever seeing an abort. Before the failure
      // reaches runApiCodegenCheck, a queued microtask blocks the thread, so
      // the test's signals are only handled once the check has its failure.
      fs.writeFileSync(
        script,
        [
          `import { runApiCodegenCheck, CodegenCheckError } from ${JSON.stringify(pathToFileURL(path.join(here, "api-codegen.ts")).href)};`,
          "const root = process.argv[2];",
          "const code = await runApiCodegenCheck(root, {",
          `  generatedDirs: ${JSON.stringify(DIRS)},`,
          `  supportFiles: ${JSON.stringify(SUPPORT)},`,
          "  generate: () => {",
          "    queueMicrotask(() => {",
          '      console.log("FAILED");',
          "      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1500);",
          '      console.log("BLOCK OVER");',
          "    });",
          '    throw new CodegenCheckError("orval failed to generate the API client (exit code 2):\\nbad spec");',
          "  },",
          "});",
          'console.log("EXITING");',
          "process.exit(code);",
          "",
        ].join("\n"),
      );
      const child = spawn(process.execPath, ["--import", "tsx", script, root], {
        cwd: path.join(here, ".."),
        stdio: ["ignore", "pipe", "pipe"],
      });
      let stdout = "";
      let stderr = "";
      child.stderr.on("data", (d) => (stderr += d));
      const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) =>
        child.on("close", (c, s) => resolve({ code: c, signal: s })),
      );
      await new Promise<void>((resolve, reject) => {
        child.stdout.on("data", (d) => {
          stdout += d;
          if (stdout.includes("FAILED")) resolve();
        });
        child.on("close", () => reject(new Error(`check exited before failing:\n${stdout}\n${stderr}`)));
      });
      // Gaps between the signals keep the kernel from merging identical ones.
      child.kill(sig);
      await new Promise((r) => setTimeout(r, 100));
      child.kill(sig);
      await new Promise((r) => setTimeout(r, 100));
      child.kill(other);
      assert.equal(stdout.includes("BLOCK OVER"), false, "the signals were sent after the check had moved on");
      const result = await exited;
      assert.deepEqual(result, { code, signal: null }, `${stdout}\n${stderr}`);
      assert.match(stdout, /BLOCK OVER[\s\S]*EXITING/);
      // The failure is still reported, before the stop.
      assert.match(stderr, /orval failed to generate the API client \(exit code 2\):\nbad spec[\s\S]*stopped \(/);
      assert.equal(stderr.match(/Received SIG/g)?.length, 1, stderr);
      assert.match(stderr, new RegExp(`Received ${sig}: stopping the check\\.\\.\\.`));
      assert.equal(stderr.match(/Still stopping the check, please wait a moment\.\.\./g)?.length, 1, stderr);
      assert.doesNotMatch(stderr, /putting the workspace back|stopping orval|while orval was running/);
      assert.match(stderr, new RegExp(`The API codegen check was stopped \\(${sig}\\)\\.`));
      assertWorkspaceIs(root, COMMITTED);
    });
  }

  // When the freshly generated code differs from what is committed, a stop
  // signal landing just after generation must not hide the mismatch: the
  // comparison already finished, so it is listed, and the exit code is the
  // signal's (never 0).
  for (const [sig, code] of [
    ["SIGINT", 130],
    ["SIGTERM", 143],
  ] as const) {
    it(`a ${sig} after generation finished still reports out-of-date code and exits ${code}`, async () => {
      const root = makeDir(COMMITTED);
      const here = path.dirname(fileURLToPath(import.meta.url));
      const script = path.join(makeDir(), "late-interrupted-drift-check.mts");
      const fresh = { ...generatedOnly(COMMITTED), "lib/zod/gen/api.ts": "export const HealthCheckResponse = 2;\n" };
      fs.writeFileSync(
        script,
        [
          'import fs from "node:fs";',
          'import path from "node:path";',
          `import { runApiCodegenCheck } from ${JSON.stringify(pathToFileURL(path.join(here, "api-codegen.ts")).href)};`,
          "const root = process.argv[2];",
          `const files = ${JSON.stringify(fresh)};`,
          "const code = await runApiCodegenCheck(root, {",
          `  generatedDirs: ${JSON.stringify(DIRS)},`,
          `  supportFiles: ${JSON.stringify(SUPPORT)},`,
          "  generate: (_realRoot, out) => {",
          "    for (const [rel, content] of Object.entries(files)) {",
          "      fs.mkdirSync(path.dirname(path.join(out, rel)), { recursive: true });",
          "      fs.writeFileSync(path.join(out, rel), content);",
          "    }",
          "    queueMicrotask(() => {",
          '      console.log("GENERATED");',
          "      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1500);",
          '      console.log("BLOCK OVER");',
          "    });",
          "  },",
          "});",
          'console.log("EXITING");',
          "process.exit(code);",
          "",
        ].join("\n"),
      );
      const child = spawn(process.execPath, ["--import", "tsx", script, root], {
        cwd: path.join(here, ".."),
        stdio: ["ignore", "pipe", "pipe"],
      });
      let stdout = "";
      let stderr = "";
      child.stderr.on("data", (d) => (stderr += d));
      const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) =>
        child.on("close", (c, s) => resolve({ code: c, signal: s })),
      );
      await new Promise<void>((resolve, reject) => {
        child.stdout.on("data", (d) => {
          stdout += d;
          if (stdout.includes("GENERATED")) resolve();
        });
        child.on("close", () => reject(new Error(`check exited before generating:\n${stdout}\n${stderr}`)));
      });
      child.kill(sig);
      assert.equal(stdout.includes("BLOCK OVER"), false, "the signal was sent after the check had moved on");
      const result = await exited;
      assert.deepEqual(result, { code, signal: null }, `${stdout}\n${stderr}`);
      assert.match(stdout, /BLOCK OVER[\s\S]*EXITING/);
      assert.equal(stderr.match(/Received SIG/g)?.length, 1, stderr);
      assert.match(
        stderr,
        /does not match lib\/api-spec\/openapi\.yaml:\n {2}- out of date: lib\/zod\/gen\/api\.ts\n/,
        stderr,
      );
      assert.match(stderr, /run codegen` and commit the result/);
      assert.match(stderr, new RegExp(`stopped \\(${sig}\\); the workspace was not changed\\.`));
      assert.doesNotMatch(stderr, /while orval was running|put back to how they were/);
      assert.doesNotMatch(stdout, /matches lib\/api-spec/);
      assertWorkspaceIs(root, COMMITTED);
    });
  }

  // The riskier failure: orval writes into the real workspace and then fails,
  // so the check puts those files back (synchronously) before reporting. A
  // Ctrl-C pressed mid-put-back must not stop it halfway, the restore report
  // must still be printed, and the exit code must be the stop code.
  for (const [sig, code, other] of [
    ["SIGINT", 130, "SIGTERM"],
    ["SIGTERM", 143, "SIGINT"],
    ["SIGHUP", 129, "SIGINT"],
  ] as const) {
    it(`a ${sig} while a failed orval run's stray files are put back still restores everything and exits ${code}`, async () => {
      const root = makeDir(COMMITTED);
      const here = path.dirname(fileURLToPath(import.meta.url));
      const script = path.join(makeDir(), "put-back-after-failure-check.mts");
      // Once the fake orval has failed, the next file write into the
      // workspace is the check putting a file back. The script wraps
      // fs.writeFileSync so that, right after that first file is restored, it
      // prints PUTTING_BACK and blocks: the test's signals arrive with the
      // workspace only partly restored. If the put-back stops writing files
      // this way, no PUTTING_BACK appears and the test fails instead of
      // passing vacuously.
      fs.writeFileSync(
        script,
        [
          'import fs from "node:fs";',
          'import path from "node:path";',
          `import { runApiCodegenCheck, CodegenCheckError } from ${JSON.stringify(pathToFileURL(path.join(here, "api-codegen.ts")).href)};`,
          "const root = process.argv[2];",
          "const writeFileSync = fs.writeFileSync;",
          "let failed = false;",
          "let paused = false;",
          "fs.writeFileSync = (file, ...rest) => {",
          "  writeFileSync(file, ...rest);",
          "  if (failed && !paused && String(file).startsWith(root)) {",
          "    paused = true;",
          '    console.log(`PUTTING_BACK ${path.relative(root, String(file))}`);',
          "    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1500);",
          '    console.log("RESUMED");',
          "  }",
          "};",
          "const code = await runApiCodegenCheck(root, {",
          `  generatedDirs: ${JSON.stringify(DIRS)},`,
          `  supportFiles: ${JSON.stringify(SUPPORT)},`,
          "  generate: (realRoot) => {",
          '    writeFileSync(path.join(realRoot, "lib/zod/gen/api.ts"), "half-written\\n");',
          '    fs.rmSync(path.join(realRoot, "lib/client/gen/schemas/user.ts"));',
          '    fs.mkdirSync(path.join(realRoot, "lib/other/gen"), { recursive: true });',
          '    writeFileSync(path.join(realRoot, "lib/other/gen/api.ts"), "x\\n");',
          "    failed = true;",
          '    throw new CodegenCheckError("orval failed to generate the API client (exit code 2):\\nbad spec");',
          "  },",
          "});",
          'console.log("EXITING");',
          "process.exit(code);",
          "",
        ].join("\n"),
      );
      const child = spawn(process.execPath, ["--import", "tsx", script, root], {
        cwd: path.join(here, ".."),
        stdio: ["ignore", "pipe", "pipe"],
      });
      let stdout = "";
      let stderr = "";
      child.stderr.on("data", (d) => (stderr += d));
      const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) =>
        child.on("close", (c, s) => resolve({ code: c, signal: s })),
      );
      await new Promise<void>((resolve, reject) => {
        child.stdout.on("data", (d) => {
          stdout += d;
          if (stdout.includes("PUTTING_BACK")) resolve();
        });
        child.on("close", () => reject(new Error(`check exited before putting files back:\n${stdout}\n${stderr}`)));
      });
      // The put-back is mid-way: one file is back, the rest are not yet.
      assert.equal(fs.existsSync(path.join(root, "lib/other/gen/api.ts")), true, "the put-back had already finished");
      // Gaps between the signals keep the kernel from merging identical ones.
      child.kill(sig);
      await new Promise((r) => setTimeout(r, 100));
      child.kill(sig);
      await new Promise((r) => setTimeout(r, 100));
      child.kill(other);
      assert.equal(stdout.includes("RESUMED"), false, "the signals were sent after the put-back had moved on");
      const result = await exited;
      assert.deepEqual(result, { code, signal: null }, `${stdout}\n${stderr}`);
      assert.match(stdout, /PUTTING_BACK[\s\S]*RESUMED[\s\S]*EXITING/);
      // Both the orval failure and the full restore report are printed, before the stop.
      assert.match(stderr, /orval failed to generate the API client \(exit code 2\):\nbad spec/);
      assert.match(stderr, /wrote into the real workspace/);
      assert.match(stderr, /put back to how they were[\s\S]*stopped \(/);
      assert.match(stderr, /changed: lib\/zod\/gen\/api\.ts/);
      assert.match(stderr, /removed: lib\/client\/gen\/schemas\/user\.ts/);
      assert.match(stderr, /added: lib\/other\/gen\/api\.ts/);
      assert.doesNotMatch(stderr, /could not be put back/);
      assert.equal(stderr.match(/Received SIG/g)?.length, 1, stderr);
      assert.match(stderr, new RegExp(`The API codegen check was stopped \\(${sig}\\)\\.`));
      assertWorkspaceIs(root, COMMITTED);
      assert.equal(fs.existsSync(path.join(root, "lib/other")), false);
    });
  }

  // An unexpected (non-check) error is rethrown, which also removes the
  // signal handlers, so a Ctrl-C pressed while it was being worked out must
  // still be seen and decide the exit code, with the error still shown.
  for (const [sig, code, other] of [
    ["SIGINT", 130, "SIGTERM"],
    ["SIGTERM", 143, "SIGINT"],
    ["SIGHUP", 129, "SIGINT"],
  ] as const) {
    it(`a ${sig} while the check hits an unexpected error still shows it and exits ${code}`, async () => {
      const root = makeDir(COMMITTED);
      const here = path.dirname(fileURLToPath(import.meta.url));
      const script = path.join(makeDir(), "late-crashed-check.mts");
      // The fake orval throws a plain error (not a check failure) without
      // ever seeing an abort. Before the error reaches runApiCodegenCheck, a
      // queued microtask blocks the thread, so the test's signals are only
      // handled once the check has the error. An uncaught rejection would
      // exit 1 with no EXITING line.
      fs.writeFileSync(
        script,
        [
          `import { runApiCodegenCheck } from ${JSON.stringify(pathToFileURL(path.join(here, "api-codegen.ts")).href)};`,
          "const root = process.argv[2];",
          "const code = await runApiCodegenCheck(root, {",
          `  generatedDirs: ${JSON.stringify(DIRS)},`,
          `  supportFiles: ${JSON.stringify(SUPPORT)},`,
          "  generate: () => {",
          "    queueMicrotask(() => {",
          '      console.log("CRASHED");',
          "      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1500);",
          '      console.log("BLOCK OVER");',
          "    });",
          '    throw new Error("unexpected generator crash");',
          "  },",
          "});",
          'console.log("EXITING");',
          "process.exit(code);",
          "",
        ].join("\n"),
      );
      const child = spawn(process.execPath, ["--import", "tsx", script, root], {
        cwd: path.join(here, ".."),
        stdio: ["ignore", "pipe", "pipe"],
      });
      let stdout = "";
      let stderr = "";
      child.stderr.on("data", (d) => (stderr += d));
      const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) =>
        child.on("close", (c, s) => resolve({ code: c, signal: s })),
      );
      await new Promise<void>((resolve, reject) => {
        child.stdout.on("data", (d) => {
          stdout += d;
          if (stdout.includes("CRASHED")) resolve();
        });
        child.on("close", () => reject(new Error(`check exited before crashing:\n${stdout}\n${stderr}`)));
      });
      // Gaps between the signals keep the kernel from merging identical ones.
      child.kill(sig);
      await new Promise((r) => setTimeout(r, 100));
      child.kill(sig);
      await new Promise((r) => setTimeout(r, 100));
      child.kill(other);
      assert.equal(stdout.includes("BLOCK OVER"), false, "the signals were sent after the check had moved on");
      const result = await exited;
      assert.deepEqual(result, { code, signal: null }, `${stdout}\n${stderr}`);
      assert.match(stdout, /BLOCK OVER[\s\S]*EXITING/);
      // The original error is still shown (with its stack), before the stop.
      assert.match(stderr, /Error: unexpected generator crash\n\s+at [\s\S]*stopped \(/);
      assert.equal(stderr.match(/Received SIG/g)?.length, 1, stderr);
      assert.match(stderr, new RegExp(`Received ${sig}: stopping the check\\.\\.\\.`));
      assert.equal(stderr.match(/Still stopping the check, please wait a moment\.\.\./g)?.length, 1, stderr);
      assert.doesNotMatch(stderr, /putting the workspace back|stopping orval|while orval was running/);
      assert.match(stderr, new RegExp(`The API codegen check was stopped \\(${sig}\\)\\.`));
      assertWorkspaceIs(root, COMMITTED);
    });
  }
});

describe("snapshotWorkspace / diffSnapshots", () => {
  it("reports added, changed and removed files by content", () => {
    const root = makeDir({ "a.ts": "1", "b.ts": "2", "c.ts": "3" });
    const before = snapshotWorkspace(root);
    writeTree(root, { "b.ts": "changed", "d/e.ts": "new" });
    fs.rmSync(path.join(root, "c.ts"));
    assert.deepEqual(diffSnapshots(before, snapshotWorkspace(root)), ["changed: b.ts", "removed: c.ts", "added: d/e.ts"]);
  });

  it("reports a file rewritten with identical content", () => {
    const root = makeDir({ "a.ts": "1" });
    const before = snapshotWorkspace(root);
    const later = new Date(Date.now() + 5000);
    fs.writeFileSync(path.join(root, "a.ts"), "1");
    fs.utimesSync(path.join(root, "a.ts"), later, later);
    assert.deepEqual(diffSnapshots(before, snapshotWorkspace(root)), ["rewritten (same content): a.ts"]);
  });
});

describe("attributeToOrval", () => {
  const owned = ["lib/zod/gen", "lib/zod"];

  it("keeps changes that repeat in the second run, preferring the first run's description", () => {
    assert.deepEqual(
      attributeToOrval(["changed: a.ts", "changed: b.ts"], ["rewritten (same content): a.ts"], owned),
      ["changed: a.ts"],
    );
  });

  it("keeps first-run changes inside orval's folders even if they do not repeat", () => {
    assert.deepEqual(attributeToOrval(["removed: lib/zod/gen/x.ts", "changed: README.md"], [], owned), [
      "removed: lib/zod/gen/x.ts",
    ]);
  });

  it("keeps changes only seen in the second run", () => {
    assert.deepEqual(attributeToOrval([], ["added: c.ts"], owned), ["added: c.ts"]);
  });

  it("does not treat a sibling folder with a shared prefix as orval's", () => {
    assert.deepEqual(attributeToOrval(["changed: lib/zodiac/a.ts"], [], owned), []);
  });
});

describe("snapshotSkippedSources / diffSkippedSources", () => {
  it("lists only non-declaration TypeScript sources inside skipped folders", () => {
    const root = makeDir({
      "src/a.ts": "1",
      "dist/a.ts": "1",
      "dist/a.d.ts": "1",
      "dist/a.js": "1",
      "lib/x/tmp/b.mts": "1",
      "node_modules/p/c.ts": "1",
    });
    assert.deepEqual([...snapshotSkippedSources(root).files.keys()].sort(), ["dist/a.ts", "lib/x/tmp/b.mts"]);
  });

  it("reports a removed source file in a skipped folder and flags it as not restorable", () => {
    const root = makeDir({ "dist/old.ts": "1" });
    const before = snapshotSkippedSources(root);
    fs.rmSync(path.join(root, "dist/old.ts"));
    const after = snapshotSkippedSources(root);
    assert.deepEqual(diffSkippedSources(before, after), ["removed (from a skipped build folder): dist/old.ts"]);
    assert.match(removeSkippedStrays(root, before, after).join("\n"), /could not restore dist\/old\.ts/);
  });

  it("ignores build output added to a skipped folder", () => {
    const root = makeDir({ "dist/a.js": "1" });
    const before = snapshotSkippedSources(root);
    writeTree(root, { "dist/b.js": "2", "dist/b.d.ts": "2", "out-tsc/c.js.map": "3" });
    assert.deepEqual(diffSkippedSources(before, snapshotSkippedSources(root)), []);
  });

  it("classifies API source files as orval output, not build output", () => {
    assert.ok(isApiSourceFile("api.ts") && isApiSourceFile("x.tsx") && isApiSourceFile("x.mts"));
    assert.ok(!isApiSourceFile("api.d.ts") && !isApiSourceFile("api.d.mts") && !isApiSourceFile("api.js"));
  });
});

describe("compareGenerated / listFiles", () => {
  it("compares byte-for-byte, so whitespace-only drift is caught", () => {
    const root = makeDir({ "gen/a.ts": "x\n" });
    const out = makeDir({ "gen/a.ts": "x\r\n" });
    assert.deepEqual(compareGenerated(root, out, ["gen"]), ["out of date: gen/a.ts"]);
  });

  it("lists nested files with posix paths and treats a missing dir as empty", () => {
    const root = makeDir({ "d/a.ts": "1", "d/sub/b.ts": "2" });
    assert.deepEqual([...listFiles(path.join(root, "d")).keys()].sort(), ["a.ts", "sub/b.ts"]);
    assert.equal(listFiles(path.join(root, "nope")).size, 0);
  });
});

describe("stillRestoringMessage", () => {
  const grace = GENERATOR_KILL_GRACE_MS;
  const countdown = (elapsed: number) =>
    stillRestoringMessage(elapsed).match(/please wait up to (-?\d+)s more\.\.\.$/)?.[1];

  it("counts down whole seconds (rounded up) while the grace period is running", () => {
    assert.equal(countdown(0), String(grace / 1000));
    assert.equal(countdown(1), String(grace / 1000));
    assert.equal(countdown(grace - 1000), "1");
    assert.equal(countdown(grace - 1), "1");
  });

  it("says 'a moment more' once the grace period has run out, never 0s or a negative number", () => {
    for (const elapsed of [grace, grace + 1, grace + 999, grace + 1000, grace + 60_000]) {
      const msg = stillRestoringMessage(elapsed);
      assert.equal(msg, "Still putting the workspace back, please wait a moment more...", `elapsed ${elapsed}ms`);
    }
  });

  it("never prints 0s or negative seconds for any elapsed time", () => {
    for (let elapsed = 0; elapsed <= grace + 3000; elapsed += 7) {
      const n = countdown(elapsed);
      if (n !== undefined) assert.ok(Number(n) >= 1, `elapsed ${elapsed}ms printed ${n}s`);
    }
  });

  it("uses the given grace period", () => {
    assert.match(stillRestoringMessage(0, 2500), /wait up to 3s more/);
    assert.match(stillRestoringMessage(2500, 2500), /a moment more/);
  });
});

describe("orvalTimeoutFromEnv", () => {
  it("uses the default limit when the variable is missing or blank", () => {
    assert.equal(orvalTimeoutFromEnv({}), ORVAL_TIMEOUT_MS);
    assert.equal(orvalTimeoutFromEnv({ [TIMEOUT_ENV_VAR]: "" }), ORVAL_TIMEOUT_MS);
    assert.equal(orvalTimeoutFromEnv({ [TIMEOUT_ENV_VAR]: "   " }), ORVAL_TIMEOUT_MS);
  });

  it("uses a valid whole number of milliseconds", () => {
    assert.equal(orvalTimeoutFromEnv({ [TIMEOUT_ENV_VAR]: "600000" }), 600_000);
    assert.equal(orvalTimeoutFromEnv({ [TIMEOUT_ENV_VAR]: " 900000 " }), 900_000);
    assert.equal(orvalTimeoutFromEnv({ [TIMEOUT_ENV_VAR]: "1" }), 1);
  });

  for (const bad of ["abc", "0", "-5", "1.5", "10m", "1e6", "0x10", "2147483648"]) {
    it(`rejects ${JSON.stringify(bad)} with a message naming the variable`, () => {
      assert.throws(
        () => orvalTimeoutFromEnv({ [TIMEOUT_ENV_VAR]: bad }),
        (err: unknown) =>
          err instanceof CodegenCheckError && err.message.includes(TIMEOUT_ENV_VAR) && err.message.includes(`"${bad}"`),
      );
    });
  }
});

describe("killGraceFromEnv", () => {
  it("uses the default grace period when the variable is missing or blank", () => {
    assert.equal(killGraceFromEnv({}), GENERATOR_KILL_GRACE_MS);
    assert.equal(killGraceFromEnv({ [KILL_GRACE_ENV_VAR]: "" }), GENERATOR_KILL_GRACE_MS);
    assert.equal(killGraceFromEnv({ [KILL_GRACE_ENV_VAR]: "  " }), GENERATOR_KILL_GRACE_MS);
  });

  it("uses a valid whole number of milliseconds", () => {
    assert.equal(killGraceFromEnv({ [KILL_GRACE_ENV_VAR]: "20000" }), 20_000);
    assert.equal(killGraceFromEnv({ [KILL_GRACE_ENV_VAR]: " 60000 " }), 60_000);
    assert.equal(killGraceFromEnv({ [KILL_GRACE_ENV_VAR]: "1" }), 1);
  });

  it("is independent of the orval time limit variable", () => {
    assert.equal(killGraceFromEnv({ [TIMEOUT_ENV_VAR]: "600000" }), GENERATOR_KILL_GRACE_MS);
    assert.equal(orvalTimeoutFromEnv({ [KILL_GRACE_ENV_VAR]: "20000" }), ORVAL_TIMEOUT_MS);
  });

  for (const bad of ["abc", "0", "-5", "1.5", "10s", "1e4", "0x10", "2147483648"]) {
    it(`rejects ${JSON.stringify(bad)} with a message naming the variable`, () => {
      assert.throws(
        () => killGraceFromEnv({ [KILL_GRACE_ENV_VAR]: bad }),
        (err: unknown) =>
          err instanceof CodegenCheckError &&
          err.message.includes(KILL_GRACE_ENV_VAR) &&
          err.message.includes(`"${bad}"`) &&
          !err.message.includes(TIMEOUT_ENV_VAR),
      );
    });
  }
});

describe("killGraceWarning", () => {
  it("says nothing for the defaults", () => {
    assert.equal(killGraceWarning(ORVAL_TIMEOUT_MS, GENERATOR_KILL_GRACE_MS), undefined);
  });

  it("says nothing when the grace period is shorter than or equal to the time limit", () => {
    assert.equal(killGraceWarning(600_000, 20_000), undefined);
    assert.equal(killGraceWarning(20_000, 20_000), undefined);
  });

  it("warns, naming both variables and values, when the grace period is longer than the time limit", () => {
    const warning = killGraceWarning(60_000, 200_000);
    assert.ok(warning);
    assert.match(warning, new RegExp(KILL_GRACE_ENV_VAR));
    assert.match(warning, new RegExp(TIMEOUT_ENV_VAR));
    assert.match(warning, /200000 ms/);
    assert.match(warning, /60000 ms/);
  });

  it("warns for values read from the environment", () => {
    const env = { [TIMEOUT_ENV_VAR]: "30000", [KILL_GRACE_ENV_VAR]: "300000" };
    assert.ok(killGraceWarning(orvalTimeoutFromEnv(env), killGraceFromEnv(env)));
  });

  // Hold just the generator child open. The real check may otherwise succeed in
  // under one second, and shorter timeouts trigger a different unit warning.
  async function runCheckEntry(timeoutMs: number, killGraceMs: number) {
    const stall = encodeURIComponent("if (process.env.ORVAL_OUTPUT_ROOT) await new Promise(resolve => setTimeout(resolve, 30000));");
    const nodeOptions = `${process.env.NODE_OPTIONS ?? ""} --import=data:text/javascript,${stall}`;
    const here = path.dirname(fileURLToPath(import.meta.url));
    const child = spawn(process.execPath, ["--import", "tsx", path.join(here, "check-api-codegen.ts")], {
      cwd: path.join(here, ".."),
      env: { ...process.env, NODE_OPTIONS: nodeOptions, [TIMEOUT_ENV_VAR]: String(timeoutMs), [KILL_GRACE_ENV_VAR]: String(killGraceMs) },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    const code = await new Promise<number | null>((resolve) => child.on("close", (c) => resolve(c)));
    return { code, stdout, stderr };
  }

  it("the check entry point prints the warning on stderr, before running orval, when the grace period is longer", async () => {
    const { code, stdout, stderr } = await runCheckEntry(1000, 1500);
    assert.equal(code, 1, stderr);
    const warningAt = stderr.indexOf(`Warning: ${KILL_GRACE_ENV_VAR} (1500 ms`);
    assert.ok(warningAt >= 0, `no warning on stderr:\n${stderr}`);
    assert.match(stderr, new RegExp(`longer than ${TIMEOUT_ENV_VAR} \\(1000 ms`));
    // The warning comes before orval runs, so it is seen even if the check then hangs or fails.
    const stalledAt = stderr.indexOf("orval stalled");
    assert.ok(stalledAt > warningAt, `expected the warning before orval's result:\n${stderr}`);
    assert.ok(!stdout.includes("Warning:"), "the warning belongs on stderr");
  });

  it("the check entry point prints no warning when the values are consistent", async () => {
    const { code, stdout, stderr } = await runCheckEntry(1000, 200);
    assert.equal(code, 1, stderr);
    assert.match(stderr, /orval stalled/, "the check should have run orval");
    assert.ok(!stderr.includes("Warning:") && !stdout.includes("Warning:"), `unexpected warning:\n${stderr}`);
  });
});

describe("orvalTimeoutWarning", () => {
  it("says nothing for the default time limit", () => {
    assert.equal(orvalTimeoutWarning(ORVAL_TIMEOUT_MS), undefined);
  });

  it("says nothing at or above the 1 second floor", () => {
    assert.equal(MIN_SENSIBLE_TIMEOUT_MS, 1000);
    assert.equal(orvalTimeoutWarning(MIN_SENSIBLE_TIMEOUT_MS), undefined);
    assert.equal(orvalTimeoutWarning(60_000), undefined);
  });

  it("warns, naming the variable and suggesting the value in milliseconds, when it is under 1 second", () => {
    for (const ms of [1, 5, 600, MIN_SENSIBLE_TIMEOUT_MS - 1]) {
      const warning = orvalTimeoutWarning(ms);
      assert.ok(warning, `expected a warning for ${ms} ms`);
      assert.match(warning, new RegExp(TIMEOUT_ENV_VAR));
      assert.match(warning, new RegExp(`${ms} ms`));
      assert.match(warning, /seconds/);
      assert.ok(warning.includes(`${TIMEOUT_ENV_VAR}=${ms * 1000}`), warning);
    }
  });

  it("warns for a seconds-looking value read from the environment", () => {
    assert.ok(orvalTimeoutWarning(orvalTimeoutFromEnv({ [TIMEOUT_ENV_VAR]: "300" })));
    assert.equal(orvalTimeoutWarning(orvalTimeoutFromEnv({ [TIMEOUT_ENV_VAR]: "300000" })), undefined);
  });
});

describe("killGraceSecondsWarning", () => {
  it("says nothing for the default grace period", () => {
    assert.equal(killGraceSecondsWarning(GENERATOR_KILL_GRACE_MS), undefined);
  });

  it("says nothing at or above the 100 ms floor", () => {
    assert.equal(MIN_SENSIBLE_KILL_GRACE_MS, 100);
    assert.equal(killGraceSecondsWarning(MIN_SENSIBLE_KILL_GRACE_MS), undefined);
    assert.equal(killGraceSecondsWarning(20_000), undefined);
  });

  it("warns, naming the variable and suggesting the value in milliseconds, when it is under 100 ms", () => {
    for (const ms of [0, 1, 5, 30, MIN_SENSIBLE_KILL_GRACE_MS - 1]) {
      const warning = killGraceSecondsWarning(ms);
      assert.ok(warning, `expected a warning for ${ms} ms`);
      assert.match(warning, new RegExp(KILL_GRACE_ENV_VAR));
      assert.match(warning, new RegExp(`is ${ms} ms`));
      assert.match(warning, /seconds/);
      assert.ok(warning.includes(`${KILL_GRACE_ENV_VAR}=${ms * 1000}`), warning);
    }
  });

  it("warns for a seconds-looking value read from the environment", () => {
    assert.ok(killGraceSecondsWarning(killGraceFromEnv({ [KILL_GRACE_ENV_VAR]: "5" })));
    assert.equal(killGraceSecondsWarning(killGraceFromEnv({ [KILL_GRACE_ENV_VAR]: "5000" })), undefined);
  });
});

describe("startupWarnings", () => {
  it("says nothing for the defaults", () => {
    assert.deepEqual(startupWarnings(ORVAL_TIMEOUT_MS, GENERATOR_KILL_GRACE_MS), []);
  });

  it("shows only the seconds-typed time limit, not the grace-vs-time-limit side effect", () => {
    const env = { [TIMEOUT_ENV_VAR]: "300" };
    const timeoutMs = orvalTimeoutFromEnv(env);
    const killGraceMs = killGraceFromEnv(env);
    assert.ok(killGraceWarning(timeoutMs, killGraceMs), "the grace warning alone would fire for this input");
    const warnings = startupWarnings(timeoutMs, killGraceMs);
    assert.equal(warnings.length, 1, warnings.join("\n"));
    assert.equal(warnings[0], orvalTimeoutWarning(timeoutMs));
    assert.ok(!warnings[0].includes(KILL_GRACE_ENV_VAR), warnings[0]);
  });

  it("still shows the grace-vs-time-limit warning when the time limit itself looks deliberate", () => {
    const env = { [TIMEOUT_ENV_VAR]: "30000", [KILL_GRACE_ENV_VAR]: "300000" };
    const timeoutMs = orvalTimeoutFromEnv(env);
    const killGraceMs = killGraceFromEnv(env);
    assert.deepEqual(startupWarnings(timeoutMs, killGraceMs), [killGraceWarning(timeoutMs, killGraceMs)]);
  });

  it("shows the seconds-typed warning on its own when the grace period is shorter", () => {
    assert.deepEqual(startupWarnings(600, 100), [orvalTimeoutWarning(600)]);
  });

  it("shows the seconds-typed Ctrl-C wait warning", () => {
    assert.deepEqual(startupWarnings(ORVAL_TIMEOUT_MS, 5), [killGraceSecondsWarning(5)]);
  });

  it("shows both seconds-typed warnings, each once, when both settings look like seconds", () => {
    assert.deepEqual(startupWarnings(300, 5), [orvalTimeoutWarning(300), killGraceSecondsWarning(5)]);
  });
});

describe("runGeneratorCommand kill grace period", () => {
  /** A fake orval that ignores SIGTERM for `stopAfterMs`, then exits 3; prints READY once its handler is set. */
  const slowToStop = (stopAfterMs: number) =>
    `process.on("SIGTERM", () => setTimeout(() => process.exit(3), ${stopAfterMs}));` +
    'console.log("READY"); setInterval(() => {}, 1000);';

  async function abortWhenReady(killGraceMs: number, stopAfterMs: number) {
    const cwd = makeDir();
    const controller = new AbortController();
    const marker = path.join(cwd, "ready");
    const code = `require("node:fs").writeFileSync(${JSON.stringify(marker)}, "1");` + slowToStop(stopAfterMs);
    const run = runGeneratorCommand(process.execPath, ["-e", code], {
      cwd,
      timeoutMs: 60_000,
      signal: controller.signal,
      killGraceMs,
    });
    const deadline = Date.now() + 10_000;
    while (!fs.existsSync(marker)) {
      assert.ok(Date.now() < deadline, "fake orval never started");
      await new Promise((r) => setTimeout(r, 20));
    }
    const abortedAt = Date.now();
    controller.abort("SIGINT");
    const err = await run.then(
      () => assert.fail("expected the stopped generator to be reported as failed"),
      (e: unknown) => e,
    );
    return { err, elapsed: Date.now() - abortedAt };
  }

  it("force-kills a generator that is still stopping once a short configured grace period runs out", async () => {
    const { err, elapsed } = await abortWhenReady(300, 30_000);
    assert.ok(err instanceof CodegenCheckError);
    assert.match(err.message, /killed by SIGKILL/);
    assert.ok(elapsed < GENERATOR_KILL_GRACE_MS, `took ${elapsed}ms, so the default grace period was used`);
  });

  it("lets a generator stop on its own when the configured grace period is longer than the default", async () => {
    const { err, elapsed } = await abortWhenReady(GENERATOR_KILL_GRACE_MS + 10_000, GENERATOR_KILL_GRACE_MS + 1000);
    assert.ok(err instanceof CodegenCheckError);
    // It exited by itself rather than being force-killed at the default 5s.
    assert.match(err.message, /exit code 3/);
    assert.ok(elapsed >= GENERATOR_KILL_GRACE_MS + 1000, `took only ${elapsed}ms`);
  });
});

// check-api-codegen.ts reads API_CODEGEN_KILL_GRACE_MS once and must hand it to
// both orvalGenerator (how long orval really gets after Ctrl-C) and
// runApiCodegenCheck (what the wait message promises). Run that exact wiring
// against a fake orval binary so dropping either hand-off fails a test.
describe("runApiCodegenCheckFromEnv", () => {
  it("passes the configured Ctrl-C grace period to both orval and the wait message", async () => {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const killGraceMs = 30_000;
    // Longer than the 5s default: with the default orval would be force-killed first.
    const stopAfterMs = GENERATOR_KILL_GRACE_MS + 1500;
    const markers = makeDir();
    const marker = (name: string) => JSON.stringify(path.join(markers, name));
    const root = makeDir({
      "lib/api-client-react/src/custom-fetch.ts": "export const customFetch = 1;\n",
      "lib/api-client-react/src/generated/api.ts": "export const getHealth = 1;\n",
      "lib/api-zod/src/generated/api.ts": "export const HealthCheckResponse = 1;\n",
      // A fake orval that takes stopAfterMs to stop after SIGTERM, then records a clean exit.
      "lib/api-spec/node_modules/.bin/orval": [
        "#!/usr/bin/env node",
        'const fs = require("node:fs");',
        "process.on(\"SIGTERM\", () => {",
        `  fs.writeFileSync(${marker("stopping")}, "1");`,
        `  setTimeout(() => { fs.writeFileSync(${marker("clean-exit")}, "1"); process.exit(3); }, ${stopAfterMs});`,
        "});",
        `fs.writeFileSync(${marker("ready")}, "1");`,
        "setInterval(() => {}, 1000);",
        "",
      ].join("\n"),
    });
    fs.chmodSync(path.join(root, "lib/api-spec/node_modules/.bin/orval"), 0o755);
    const script = path.join(makeDir(), "env-wired-check.mts");
    fs.writeFileSync(
      script,
      [
        `import { runApiCodegenCheckFromEnv } from ${JSON.stringify(pathToFileURL(path.join(here, "api-codegen.ts")).href)};`,
        "process.exit(await runApiCodegenCheckFromEnv(process.argv[2]));",
        "",
      ].join("\n"),
    );
    const child = spawn(process.execPath, ["--import", "tsx", script, root], {
      cwd: path.join(here, ".."),
      env: { ...process.env, [KILL_GRACE_ENV_VAR]: String(killGraceMs), [TIMEOUT_ENV_VAR]: "120000" },
      stdio: ["ignore", "ignore", "pipe"],
    });
    let stderr = "";
    child.stderr.on("data", (d) => (stderr += d));
    const exited = new Promise<number | null>((resolve) => child.on("close", (c) => resolve(c)));
    const waitForMarker = async (name: string) => {
      const deadline = Date.now() + 20_000;
      while (!fs.existsSync(path.join(markers, name))) {
        assert.ok(child.exitCode === null, `check exited before ${name}:\n${stderr}`);
        assert.ok(Date.now() < deadline, `fake orval never reached ${name}:\n${stderr}`);
        await new Promise((r) => setTimeout(r, 20));
      }
    };
    try {
      await waitForMarker("ready");
      const sentAt = Date.now();
      child.kill("SIGINT");
      await waitForMarker("stopping");
      // Let the first signal's handling finish before the repeat (see signal-test races).
      await new Promise((r) => setTimeout(r, 200));
      child.kill("SIGINT");
      const limit = new Promise<"timeout">((r) => setTimeout(() => r("timeout"), stopAfterMs + 15_000).unref());
      const result = await Promise.race([exited, limit]);
      const elapsed = Date.now() - sentAt;
      assert.notEqual(result, "timeout", `the check never exited:\n${stderr}`);
      assert.equal(result, 130, stderr);
      // orval got the configured grace period: it stopped on its own instead of
      // being force-killed when the 5s default ran out.
      assert.ok(fs.existsSync(path.join(markers, "clean-exit")), `orval was force-killed early:\n${stderr}`);
      assert.ok(elapsed >= stopAfterMs, `the check exited after only ${elapsed} ms`);
      // The wait message used the configured grace period, not the default.
      const waitLine = stderr.match(/Still putting the workspace back, please wait up to (\d+)s more\.\.\./);
      assert.ok(waitLine, stderr);
      const secondsLeft = Number(waitLine[1]);
      assert.ok(secondsLeft > GENERATOR_KILL_GRACE_MS / 1000 && secondsLeft <= killGraceMs / 1000, stderr);
    } finally {
      if (child.exitCode === null) child.kill("SIGKILL");
    }
  });

  it("fails with a message naming the variable when the grace period is invalid", async () => {
    const errors: string[] = [];
    const original = console.error;
    console.error = (...args: unknown[]) => void errors.push(args.join(" "));
    try {
      assert.equal(await runApiCodegenCheckFromEnv(makeDir(), { [KILL_GRACE_ENV_VAR]: "soon" }), 1);
    } finally {
      console.error = original;
    }
    assert.match(errors.join("\n"), new RegExp(`${KILL_GRACE_ENV_VAR} must be a whole number`));
  });
});
