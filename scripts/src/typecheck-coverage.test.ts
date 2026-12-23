import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";
import {
  CoverageConfigError,
  checkWorkspace,
  computeCoverage,
  listGitFiles,
  coveredDirs,
  parseValidationCommands,
  parseWorkspaceGlobs,
  splitCommands,
  type CoverageContext,
  type Pkg,
} from "./typecheck-coverage";

// ---- Fixture helpers --------------------------------------------------------

const tmpRoots: string[] = [];
after(() => tmpRoots.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));

interface FixturePkg {
  name: string;
  typecheck?: boolean; // has a `typecheck` script (default true)
  tsconfig?: boolean; // has a tsconfig.json (default true)
}

/** A .replit validation workflow block, in the format Replit writes. */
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

/** Writes a fake workspace to a temp dir and returns its root. */
function makeWorkspace(opts: {
  workspaceYaml?: string;
  packages: Record<string, FixturePkg>; // dir -> package
  validations: Record<string, string>; // workflow name -> command
  rootScripts?: Record<string, string>;
  rootRefs?: string[];
  extraReplit?: string;
}): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "tc-coverage-"));
  tmpRoots.push(root);
  const write = (rel: string, content: string) => {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), content);
  };
  write(
    "pnpm-workspace.yaml",
    opts.workspaceYaml ?? "packages:\n  - artifacts/*\n  - lib/*\n  - scripts\n\ncatalog:\n  tsx: ^4\n",
  );
  for (const [dir, p] of Object.entries(opts.packages)) {
    const scripts = p.typecheck === false ? {} : { typecheck: "tsc --noEmit" };
    write(`${dir}/package.json`, JSON.stringify({ name: p.name, scripts }));
    if (p.tsconfig !== false) write(`${dir}/tsconfig.json`, "{\n  // comment\n  \"compilerOptions\": {},\n}\n");
  }
  write(
    ".replit",
    'modules = ["nodejs-24"]\n\n' +
      Object.entries(opts.validations)
        .map(([n, c]) => replitWorkflow(n, c))
        .join("\n") +
      (opts.extraReplit ?? "") +
      "\n[agent]\nstack = \"PNPM_WORKSPACE\"\n",
  );
  write("package.json", JSON.stringify({ name: "root", scripts: opts.rootScripts ?? {} }));
  write(
    "tsconfig.json",
    JSON.stringify({ files: [], references: (opts.rootRefs ?? []).map((p) => ({ path: `./${p}` })) }),
  );
  return root;
}

const statusOf = (report: ReturnType<typeof checkWorkspace>, dir: string) =>
  report.rows.find((r) => r.pkg.dir === dir)?.status;

// ---- End-to-end against fixture workspaces ---------------------------------

describe("checkWorkspace", () => {
  it("fails when a new package is not type checked by any validation step", () => {
    const root = makeWorkspace({
      packages: {
        "artifacts/app": { name: "@workspace/app" },
        "artifacts/new-thing": { name: "@workspace/new-thing" },
      },
      validations: { "app-typecheck": "pnpm --filter @workspace/app run typecheck" },
    });
    const report = checkWorkspace(root, {});
    assert.equal(statusOf(report, "artifacts/app"), "covered");
    assert.equal(statusOf(report, "artifacts/new-thing"), "uncovered");
    assert.equal(report.problems.length, 1);
    assert.match(report.problems[0], /artifacts\/new-thing \(@workspace\/new-thing\)/);
  });

  it("counts a package with only a tsconfig.json (no typecheck script)", () => {
    const root = makeWorkspace({
      packages: { "lib/only-tsconfig": { name: "@workspace/only-tsconfig", typecheck: false } },
      validations: { other: "echo hi" },
    });
    const report = checkWorkspace(root, {});
    assert.equal(statusOf(report, "lib/only-tsconfig"), "uncovered");
  });

  it("ignores dirs with neither a typecheck script nor a tsconfig.json, or no package.json", () => {
    const root = makeWorkspace({
      packages: { "lib/plain": { name: "@workspace/plain", typecheck: false, tsconfig: false } },
      validations: { other: "echo hi" },
    });
    fs.mkdirSync(path.join(root, "lib/not-a-package"));
    const report = checkWorkspace(root, {});
    assert.deepEqual(report.rows, []);
    assert.deepEqual(report.problems, []);
  });

  it("covers root tsconfig references via a bare `tsc --build` root script", () => {
    const root = makeWorkspace({
      packages: {
        "lib/a": { name: "@workspace/a" },
        "lib/b": { name: "@workspace/b" },
        "lib/c": { name: "@workspace/c" },
      },
      rootRefs: ["lib/a", "lib/b"],
      rootScripts: { "typecheck:libs": "tsc --build" },
      validations: { libs: "pnpm run typecheck:libs" },
    });
    const report = checkWorkspace(root, {});
    assert.equal(statusOf(report, "lib/a"), "covered");
    assert.equal(statusOf(report, "lib/b"), "covered");
    assert.equal(statusOf(report, "lib/c"), "uncovered");
    assert.deepEqual(report.rows.find((r) => r.pkg.dir === "lib/a")?.coveredBy, ["libs"]);
  });

  it("covers packages matched by a recursive --filter path glob", () => {
    const root = makeWorkspace({
      packages: {
        "artifacts/one": { name: "@workspace/one" },
        "artifacts/two": { name: "@workspace/two" },
        "lib/x": { name: "@workspace/x" },
      },
      validations: { all: 'pnpm -r --filter "./artifacts/**" --if-present run typecheck' },
    });
    const report = checkWorkspace(root, {});
    assert.equal(statusOf(report, "artifacts/one"), "covered");
    assert.equal(statusOf(report, "artifacts/two"), "covered");
    assert.equal(statusOf(report, "lib/x"), "uncovered");
  });

  it("expands nested root scripts (pnpm run a → pnpm run b → --filter)", () => {
    const root = makeWorkspace({
      packages: { scripts: { name: "@workspace/scripts" }, "lib/db": { name: "@workspace/db" } },
      rootScripts: {
        typecheck: "pnpm run typecheck:libs && pnpm -r --filter ./scripts --filter './lib/db' run typecheck",
        "typecheck:libs": "tsc --build",
      },
      validations: { all: "pnpm run typecheck" },
    });
    const report = checkWorkspace(root, {});
    assert.equal(statusOf(report, "scripts"), "covered");
    assert.equal(statusOf(report, "lib/db"), "covered");
  });

  it("warns (without failing) about a stale EXEMPT entry for a covered package", () => {
    const root = makeWorkspace({
      packages: { "artifacts/app": { name: "@workspace/app" } },
      validations: { "app-typecheck": "pnpm --filter @workspace/app run typecheck" },
    });
    const report = checkWorkspace(root, { "artifacts/app": "not yet" });
    assert.equal(statusOf(report, "artifacts/app"), "stale-exempt");
    assert.deepEqual(report.problems, []);
    assert.equal(report.warnings.length, 1);
    assert.match(report.warnings[0], /artifacts\/app is type checked by "app-typecheck" but still listed in EXEMPT/);
  });

  it("warns about an EXEMPT entry for a package that no longer exists", () => {
    const root = makeWorkspace({
      packages: { "artifacts/app": { name: "@workspace/app" } },
      validations: { "app-typecheck": "pnpm --filter @workspace/app run typecheck" },
    });
    const report = checkWorkspace(root, { "artifacts/gone": "old" });
    assert.deepEqual(report.problems, []);
    assert.equal(report.warnings.length, 1);
    assert.match(report.warnings[0], /EXEMPT lists artifacts\/gone/);
  });

  it("accepts an uncovered package that is listed in EXEMPT", () => {
    const root = makeWorkspace({
      packages: { "artifacts/app": { name: "@workspace/app" } },
      validations: { other: "echo hi" },
    });
    const report = checkWorkspace(root, { "artifacts/app": "reason" });
    assert.equal(statusOf(report, "artifacts/app"), "exempt");
    assert.deepEqual(report.problems, []);
    assert.deepEqual(report.warnings, []);
  });

  it("ignores workflows that are not validation steps", () => {
    const root = makeWorkspace({
      packages: { "artifacts/app": { name: "@workspace/app" } },
      validations: { other: "echo hi" },
      extraReplit: replitWorkflow("dev-only", "pnpm --filter @workspace/app run typecheck", false),
    });
    assert.equal(statusOf(checkWorkspace(root, {}), "artifacts/app"), "uncovered");
  });

  it("throws on an unsupported workspace glob instead of reporting covered", () => {
    const root = makeWorkspace({
      workspaceYaml: "packages:\n  - packages/**/*\n",
      packages: {},
      validations: { other: "echo hi" },
    });
    assert.throws(() => checkWorkspace(root, {}), CoverageConfigError);
  });

  it("throws when .replit has no validation commands", () => {
    const root = makeWorkspace({ packages: {}, validations: {} });
    assert.throws(() => checkWorkspace(root, {}), /No validation commands/);
  });
});

// ---- Parsers ----------------------------------------------------------------

describe("parseWorkspaceGlobs", () => {
  it("reads quoted, unquoted and commented entries and stops at the next key", () => {
    const yaml = [
      "# header",
      "packages:",
      "  - artifacts/*",
      "  - 'lib/*'  # libs",
      "",
      '  - "scripts"',
      "",
      "catalog:",
      "  - not-a-package",
    ].join("\n");
    assert.deepEqual(parseWorkspaceGlobs(yaml), ["artifacts/*", "lib/*", "scripts"]);
  });

  it("throws when there is no packages list", () => {
    assert.throws(() => parseWorkspaceGlobs("catalog:\n  tsx: ^4\n"), CoverageConfigError);
  });

  it("throws on a packages line it cannot read (e.g. flow style)", () => {
    assert.throws(() => parseWorkspaceGlobs("packages:\n  [lib/*]\n"), CoverageConfigError);
  });
});

describe("parseValidationCommands", () => {
  it("keeps only validation workflows and unescapes args", () => {
    const text =
      replitWorkflow("a", 'pnpm -r --filter "./x/**" run typecheck') +
      "\n" +
      replitWorkflow("b", "echo dev", false) +
      "\n[[workflows.workflow]]\nname = \"c\"\n\n[[workflows.workflow.tasks]]\ntask = \"workflow.run\"\nargs = \"a\"\n\n[workflows.workflow.metadata]\nisValidation = true\n" +
      "\n[deployment]\nrun = [\"x\"]\n";
    assert.deepEqual(parseValidationCommands(text), [{ name: "a", command: 'pnpm -r --filter "./x/**" run typecheck' }]);
  });
});

describe("splitCommands", () => {
  it("splits on && || ; and strips quotes", () => {
    assert.deepEqual(splitCommands(`pnpm run a && pnpm --filter "@w/b" run typecheck; tsc --build || true`), [
      ["pnpm", "run", "a"],
      ["pnpm", "--filter", "@w/b", "run", "typecheck"],
      ["tsc", "--build"],
      ["true"],
    ]);
  });
});

describe("coveredDirs", () => {
  const pkgs: Pkg[] = [
    { dir: "artifacts/web", name: "@workspace/web", hasTypecheckScript: true },
    { dir: "artifacts/api", name: "@workspace/api", hasTypecheckScript: true },
    { dir: "lib/db", name: "@workspace/db", hasTypecheckScript: true },
    { dir: "lib/no-script", name: "@workspace/no-script", hasTypecheckScript: false },
  ];
  const ctx: CoverageContext = { pkgs, rootScripts: { loop: "pnpm run loop" }, rootRefs: ["lib/db"] };
  const cov = (cmd: string) => [...coveredDirs(cmd, ctx)].sort();

  it("supports --filter, -F and --filter=", () => {
    assert.deepEqual(cov("pnpm --filter @workspace/web run typecheck"), ["artifacts/web"]);
    assert.deepEqual(cov("pnpm -F @workspace/api run typecheck"), ["artifacts/api"]);
    assert.deepEqual(cov("pnpm --filter=@workspace/db run typecheck"), ["lib/db"]);
  });

  it("matches name globs", () => {
    assert.deepEqual(cov('pnpm -r --filter "@workspace/*" run typecheck'), ["artifacts/api", "artifacts/web", "lib/db"]);
  });

  it("matches single-level and recursive path globs", () => {
    assert.deepEqual(cov("pnpm -r --filter ./artifacts/* run typecheck"), ["artifacts/api", "artifacts/web"]);
    assert.deepEqual(cov("pnpm -r --filter ./lib/** run typecheck"), ["lib/db"]);
  });

  it("does not count other scripts or packages without a typecheck script", () => {
    assert.deepEqual(cov("pnpm --filter @workspace/web run test"), []);
    assert.deepEqual(cov("pnpm --filter @workspace/no-script run typecheck"), []);
    assert.deepEqual(cov("pnpm --filter @workspace/web build"), []);
  });

  it("treats `tsc --build <dir>` as covering exactly that dir", () => {
    assert.deepEqual(cov("tsc --build ./artifacts/web"), ["artifacts/web"]);
    assert.deepEqual(cov("tsc --build"), ["lib/db"]);
  });

  it("does not loop forever on self-referencing root scripts", () => {
    assert.deepEqual(cov("pnpm run loop"), []);
  });

  it("computeCoverage lists each workflow once per package", () => {
    const report = computeCoverage(
      ctx,
      [{ name: "w", command: "pnpm --filter @workspace/db run typecheck && tsc --build" }],
      {},
    );
    assert.deepEqual(report.rows.find((r) => r.pkg.dir === "lib/db")?.coveredBy, ["w"]);
  });
});

describe("listGitFiles", () => {
  function fakeGit(body: string): { dir: string; git: string } {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fake-git-"));
    tmpRoots.push(dir);
    const git = path.join(dir, "git");
    fs.writeFileSync(git, `#!/bin/sh\n${body}\n`, { mode: 0o755 });
    return { dir, git };
  }

  it("returns the NUL-separated file list", () => {
    const { dir, git } = fakeGit("printf 'a.ts\\0b/c.ts\\0'");
    assert.deepEqual(listGitFiles(dir, { git }), ["a.ts", "b/c.ts"]);
  });

  it("fails loudly when git exits with an error", () => {
    const { dir, git } = fakeGit("echo 'fatal: not a git repository' >&2; exit 128");
    assert.throws(() => listGitFiles(dir, { git }), (err) => {
      assert.ok(err instanceof CoverageConfigError);
      assert.match(err.message, /git ls-files failed:\n.*not a git repository/);
      return true;
    });
  });

  it("stops a git that never exits and says it stalled", () => {
    const { dir, git } = fakeGit("echo 'waiting for index.lock' >&2; while :; do sleep 1; done");
    const started = Date.now();
    assert.throws(() => listGitFiles(dir, { git, timeoutMs: 500 }), (err) => {
      assert.ok(err instanceof CoverageConfigError);
      assert.match(err.message, /^git ls-files stalled: it did not finish within 0\.5s and was stopped\./);
      assert.match(err.message, /waiting for index\.lock/);
      return true;
    });
    assert.ok(Date.now() - started < 10_000);
  });
});
