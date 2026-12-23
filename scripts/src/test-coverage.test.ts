import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";
import {
  checkTestWorkspace,
  computeTestCoverage,
  findTestFiles,
  testedDirs,
  type TestCoverageContext,
  type TestPkg,
} from "./test-coverage";
import { parsePnpmRun } from "./typecheck-coverage";

// ---- Fixture helpers --------------------------------------------------------

const tmpRoots: string[] = [];
after(() => tmpRoots.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));

interface FixturePkg {
  name: string;
  test?: string; // `test` script, if any
  files?: string[]; // files to create, relative to the package dir
}

function replitWorkflow(name: string, command: string, isValidation = true): string {
  return [
    "[[workflows.workflow]]",
    `name = "${name}"`,
    'author = "agent"',
    "",
    "[[workflows.workflow.tasks]]",
    'task = "shell.exec"',
    `args = ${JSON.stringify(command)}`,
    "",
    "[workflows.workflow.metadata]",
    `isValidation = ${isValidation}`,
    "",
  ].join("\n");
}

function makeWorkspace(opts: {
  packages: Record<string, FixturePkg>;
  validations: Record<string, string>;
  rootScripts?: Record<string, string>;
  extraReplit?: string;
}): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "test-coverage-"));
  tmpRoots.push(root);
  const write = (rel: string, content: string) => {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), content);
  };
  write("pnpm-workspace.yaml", "packages:\n  - artifacts/*\n  - lib/*\n  - scripts\n");
  for (const [dir, p] of Object.entries(opts.packages)) {
    write(`${dir}/package.json`, JSON.stringify({ name: p.name, scripts: p.test ? { test: p.test } : {} }));
    for (const f of p.files ?? []) write(`${dir}/${f}`, "");
  }
  write(
    ".replit",
    'modules = ["nodejs-24"]\n\n' +
      Object.entries(opts.validations)
        .map(([n, c]) => replitWorkflow(n, c))
        .join("\n") +
      (opts.extraReplit ?? ""),
  );
  write("package.json", JSON.stringify({ name: "root", scripts: opts.rootScripts ?? {} }));
  return root;
}

const statusOf = (report: ReturnType<typeof checkTestWorkspace>, dir: string) =>
  report.rows.find((r) => r.pkg.dir === dir)?.status;

// ---- End-to-end against fixture workspaces ---------------------------------

describe("checkTestWorkspace", () => {
  it("fails when a package's test script is not run by any validation step", () => {
    const root = makeWorkspace({
      packages: {
        "artifacts/app": { name: "@workspace/app", test: "vitest run", files: ["src/a.test.ts"] },
        "lib/new": { name: "@workspace/new", test: "tsx --test ./src/*.test.ts", files: ["src/b.test.ts"] },
      },
      validations: { "app-tests": "pnpm --filter @workspace/app run test" },
    });
    const report = checkTestWorkspace(root, {});
    assert.equal(statusOf(report, "artifacts/app"), "covered");
    assert.equal(statusOf(report, "lib/new"), "uncovered");
    assert.equal(report.problems.length, 1);
    assert.match(report.problems[0], /lib\/new \(@workspace\/new\) has a `test` script that no validation step runs/);
  });

  it("fails when a package has test files but no test script", () => {
    const root = makeWorkspace({
      packages: { "lib/db": { name: "@workspace/db", files: ["scripts/x.test.ts", "src/y.spec.tsx"] } },
      validations: { other: "pnpm -r run test" },
    });
    const report = checkTestWorkspace(root, {});
    assert.equal(statusOf(report, "lib/db"), "no-test-script");
    assert.equal(report.problems.length, 1);
    assert.match(report.problems[0], /has test files \(scripts\/x\.test\.ts, src\/y\.spec\.tsx\) but no `test` script/);
  });

  it("flags a test script even when there are no test files yet", () => {
    const root = makeWorkspace({
      packages: { "lib/empty": { name: "@workspace/empty", test: "vitest run --passWithNoTests" } },
      validations: { other: "echo hi" },
    });
    assert.equal(statusOf(checkTestWorkspace(root, {}), "lib/empty"), "uncovered");
  });

  it("ignores packages with neither a test script nor test files, and test files in node_modules/dist", () => {
    const root = makeWorkspace({
      packages: {
        "lib/plain": {
          name: "@workspace/plain",
          files: ["src/index.ts", "node_modules/dep/x.test.js", "dist/y.test.js", ".cache/z.test.ts"],
        },
      },
      validations: { other: "echo hi" },
    });
    const report = checkTestWorkspace(root, {});
    assert.deepEqual(report.rows, []);
    assert.deepEqual(report.problems, []);
  });

  it("expands root scripts and supports recursive filters", () => {
    const root = makeWorkspace({
      packages: {
        "artifacts/one": { name: "@workspace/one", test: "vitest run" },
        "artifacts/two": { name: "@workspace/two", test: "vitest run" },
        "lib/x": { name: "@workspace/x", test: "tsx --test" },
      },
      rootScripts: { "test:apps": 'pnpm -r --filter "./artifacts/**" run test' },
      validations: { apps: "pnpm run test:apps" },
    });
    const report = checkTestWorkspace(root, {});
    assert.equal(statusOf(report, "artifacts/one"), "covered");
    assert.equal(statusOf(report, "artifacts/two"), "covered");
    assert.equal(statusOf(report, "lib/x"), "uncovered");
    assert.deepEqual(report.rows.find((r) => r.pkg.dir === "artifacts/one")?.coveredBy, ["apps"]);
  });

  it("does not count other scripts (e.g. typecheck) or non-validation workflows", () => {
    const root = makeWorkspace({
      packages: { "artifacts/app": { name: "@workspace/app", test: "vitest run" } },
      validations: { tc: "pnpm --filter @workspace/app run typecheck" },
      extraReplit: replitWorkflow("dev-only", "pnpm --filter @workspace/app run test", false),
    });
    assert.equal(statusOf(checkTestWorkspace(root, {}), "artifacts/app"), "uncovered");
  });

  it("accepts an exempt package, and warns about stale or unknown EXEMPT entries", () => {
    const root = makeWorkspace({
      packages: {
        "artifacts/app": { name: "@workspace/app", test: "vitest run" },
        "lib/skip": { name: "@workspace/skip", files: ["a.test.ts"] },
      },
      validations: { t: "pnpm --filter @workspace/app test" },
    });
    const report = checkTestWorkspace(root, { "artifacts/app": "old", "lib/skip": "reason", "lib/gone": "x" });
    assert.equal(statusOf(report, "artifacts/app"), "stale-exempt");
    assert.equal(statusOf(report, "lib/skip"), "exempt");
    assert.deepEqual(report.problems, []);
    assert.equal(report.warnings.length, 2);
    assert.match(report.warnings[0], /artifacts\/app has its tests run by "t" but is still listed in EXEMPT/);
    assert.match(report.warnings[1], /EXEMPT lists lib\/gone/);
  });

  it("throws when .replit has no validation commands", () => {
    const root = makeWorkspace({ packages: {}, validations: {} });
    assert.throws(() => checkTestWorkspace(root, {}), /No validation commands/);
  });
});

// ---- Units ------------------------------------------------------------------

describe("findTestFiles", () => {
  it("matches .test/.spec with ts/tsx/js/mjs/cts extensions only", () => {
    const root = makeWorkspace({
      packages: {
        "lib/a": {
          name: "a",
          files: ["a.test.ts", "b.spec.tsx", "c.test.mjs", "d.test.cts", "e.ts", "testing.ts", "f.test.ts.snap"],
        },
      },
      validations: {},
    });
    assert.deepEqual(findTestFiles(path.join(root, "lib/a")), ["a.test.ts", "b.spec.tsx", "c.test.mjs", "d.test.cts"]);
  });
});

describe("parsePnpmRun", () => {
  it("reads filters, -r, run <script> and the test shorthand", () => {
    assert.deepEqual(parsePnpmRun(["pnpm", "-F", "a", "--filter=b", "run", "test"]), {
      filters: ["a", "b"],
      recursive: false,
      script: "test",
    });
    assert.deepEqual(parsePnpmRun(["pnpm", "-r", "test"]), { filters: [], recursive: true, script: "test" });
    assert.deepEqual(parsePnpmRun(["pnpm", "-C", "x", "run", "build"]), { filters: [], recursive: false, script: "build" });
  });

  it("ignores other pnpm commands and other tools", () => {
    assert.equal(parsePnpmRun(["pnpm", "--filter", "a", "build"]), undefined);
    assert.equal(parsePnpmRun(["pnpm", "exec", "vitest"]), undefined);
    assert.equal(parsePnpmRun(["npm", "run", "test"]), undefined);
  });
});

describe("testedDirs", () => {
  const pkgs: TestPkg[] = [
    { dir: "artifacts/web", name: "@workspace/web", hasTestScript: true, testFiles: [] },
    { dir: "lib/db", name: "@workspace/db", hasTestScript: true, testFiles: [] },
    { dir: "lib/files-only", name: "@workspace/files-only", hasTestScript: false, testFiles: ["a.test.ts"] },
  ];
  const ctx: TestCoverageContext = { pkgs, rootScripts: { loop: "pnpm run loop", test: "pnpm -r run test" } };
  const cov = (cmd: string) => [...testedDirs(cmd, ctx)].sort();

  it("covers filtered packages that have a test script", () => {
    assert.deepEqual(cov("pnpm --filter @workspace/web run test"), ["artifacts/web"]);
    assert.deepEqual(cov('pnpm -r --filter "@workspace/*" run test'), ["artifacts/web", "lib/db"]);
    assert.deepEqual(cov("pnpm --filter @workspace/files-only run test"), []);
  });

  it("treats `pnpm -r run test` as every package and `pnpm test` as the root script", () => {
    assert.deepEqual(cov("pnpm -r run test"), ["artifacts/web", "lib/db"]);
    assert.deepEqual(cov("pnpm test"), ["artifacts/web", "lib/db"]);
  });

  it("does not loop forever on self-referencing root scripts", () => {
    assert.deepEqual(cov("pnpm run loop"), []);
  });

  it("computeTestCoverage lists each workflow once per package", () => {
    const report = computeTestCoverage(
      ctx,
      [{ name: "w", command: "pnpm --filter @workspace/db run test && pnpm -r test" }],
      {},
    );
    assert.deepEqual(report.rows.find((r) => r.pkg.dir === "lib/db")?.coveredBy, ["w"]);
  });
});
