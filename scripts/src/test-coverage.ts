/**
 * Logic behind check-test-coverage.ts: works out which workspace packages have
 * tests, and whether a validation step actually runs them. Split out so it can
 * be tested against fixture workspaces (see test-coverage.test.ts).
 *
 * Reuses the workspace / .replit / pnpm-command parsing from
 * ./typecheck-coverage.ts. Unsupported input throws a CoverageConfigError so
 * the check fails loudly instead of silently reporting "covered".
 */
import fs from "node:fs";
import path from "node:path";
import {
  CoverageConfigError,
  expandWorkspaceGlob,
  filterMatches,
  parseJsonc,
  parsePnpmRun,
  parseValidationCommands,
  parseWorkspaceGlobs,
  splitCommands,
  type ValidationCommand,
} from "./typecheck-coverage";

export interface TestPkg {
  dir: string; // relative to root, posix
  name: string;
  hasTestScript: boolean;
  /** Test files found in the package (relative to the package dir), capped. */
  testFiles: string[];
}

export interface TestCoverageContext {
  pkgs: TestPkg[];
  /** Root package.json `scripts`. */
  rootScripts: Record<string, unknown>;
  /** Workspace root, used to resolve absolute `--filter /path` values. */
  root?: string;
}

export interface TestCoverageRow {
  pkg: TestPkg;
  status: "covered" | "stale-exempt" | "exempt" | "uncovered" | "no-test-script";
  coveredBy: string[];
  exemptReason?: string;
}

export interface TestCoverageReport {
  rows: TestCoverageRow[];
  problems: string[];
  warnings: string[];
}

/** File names test runners (node --test, tsx --test, vitest, jest) pick up. */
export const TEST_FILE_RE = /\.(test|spec)\.(c|m)?(t|j)sx?$/;

/** Directories never searched for test files. */
const SKIP_DIRS = new Set(["node_modules", "dist", "build", "coverage", "out"]);

const MAX_LISTED_FILES = 5;

/** Test files under `dir` (relative to it), skipping deps, build output and dot-dirs. */
export function findTestFiles(dir: string): string[] {
  const found: string[] = [];
  const walk = (rel: string) => {
    for (const e of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
      const child = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name) && !e.name.startsWith(".")) walk(child);
      } else if (e.isFile() && TEST_FILE_RE.test(e.name)) {
        found.push(child);
      }
    }
  };
  walk("");
  return found.sort();
}

/** Workspace packages that have a `test` script or any test files. */
export function listTestPackages(root: string): TestPkg[] {
  const globs = parseWorkspaceGlobs(fs.readFileSync(path.join(root, "pnpm-workspace.yaml"), "utf8"));
  const dirs = [...new Set(globs.flatMap((g) => expandWorkspaceGlob(root, g)))];
  const pkgs: TestPkg[] = [];
  for (const dir of dirs) {
    const pkgFile = path.join(root, dir, "package.json");
    if (!fs.existsSync(pkgFile)) continue;
    const pkg = parseJsonc(fs.readFileSync(pkgFile, "utf8"));
    const hasTestScript = typeof pkg.scripts?.test === "string";
    const testFiles = findTestFiles(path.join(root, dir));
    if (!hasTestScript && testFiles.length === 0) continue;
    pkgs.push({ dir, name: pkg.name ?? dir, hasTestScript, testFiles });
  }
  return pkgs.sort((a, b) => a.dir.localeCompare(b.dir));
}

/** Returns the set of package dirs whose `test` script the command runs. */
export function testedDirs(command: string, ctx: TestCoverageContext, depth = 0): Set<string> {
  const result = new Set<string>();
  if (depth > 5) return result;
  for (const words of splitCommands(command)) {
    const run = parsePnpmRun(words);
    if (!run) continue;
    const { filters, recursive, script } = run;
    if (filters.length === 0 && !recursive) {
      // Root script: expand it.
      const body = ctx.rootScripts[script];
      if (typeof body === "string") testedDirs(body, ctx, depth + 1).forEach((d) => result.add(d));
      continue;
    }
    if (script !== "test") continue;
    for (const pkg of ctx.pkgs) {
      if (!pkg.hasTestScript) continue;
      // `pnpm -r run test` without a filter runs every package's test script.
      if (filters.length === 0 || filters.some((f) => filterMatches(f, pkg, ctx.root))) result.add(pkg.dir);
    }
  }
  return result;
}

export function computeTestCoverage(
  ctx: TestCoverageContext,
  commands: ValidationCommand[],
  exempt: Record<string, string>,
): TestCoverageReport {
  const coveredBy = new Map<string, string[]>();
  for (const { name, command } of commands) {
    for (const dir of testedDirs(command, ctx)) {
      const list = coveredBy.get(dir) ?? [];
      if (!list.includes(name)) list.push(name);
      coveredBy.set(dir, list);
    }
  }

  const rows: TestCoverageRow[] = [];
  const problems: string[] = [];
  const warnings: string[] = [];
  const exemptHint = "    or (with a reason) add it to EXEMPT in scripts/src/check-test-coverage.ts.";
  for (const pkg of ctx.pkgs) {
    const by = coveredBy.get(pkg.dir) ?? [];
    const exemptReason = exempt[pkg.dir];
    if (by.length && exemptReason) {
      warnings.push(`${pkg.dir} has its tests run by "${by.join('", "')}" but is still listed in EXEMPT; remove it.`);
      rows.push({ pkg, status: "stale-exempt", coveredBy: by, exemptReason });
    } else if (by.length) {
      rows.push({ pkg, status: "covered", coveredBy: by });
    } else if (exemptReason) {
      rows.push({ pkg, status: "exempt", coveredBy: by, exemptReason });
    } else if (!pkg.hasTestScript) {
      const files = pkg.testFiles.slice(0, MAX_LISTED_FILES).join(", ");
      const more = pkg.testFiles.length > MAX_LISTED_FILES ? `, … (${pkg.testFiles.length} total)` : "";
      problems.push(
        `${pkg.dir} (${pkg.name}) has test files (${files}${more}) but no \`test\` script, so nothing runs them.\n` +
          "    Add a `test` script to its package.json and a validation step that runs it,\n" +
          exemptHint,
      );
      rows.push({ pkg, status: "no-test-script", coveredBy: by });
    } else {
      problems.push(
        `${pkg.dir} (${pkg.name}) has a \`test\` script that no validation step runs.\n` +
          "    Add a validation command such as `pnpm --filter " +
          `${pkg.name} run test\`,\n` +
          exemptHint,
      );
      rows.push({ pkg, status: "uncovered", coveredBy: by });
    }
  }
  for (const dir of Object.keys(exempt)) {
    if (!ctx.pkgs.some((p) => p.dir === dir)) {
      warnings.push(`EXEMPT lists ${dir}, which is not a workspace package with tests; remove it.`);
    }
  }
  return { rows, problems, warnings };
}

/** Reads everything from the workspace at `root` and computes the report. */
export function checkTestWorkspace(root: string, exempt: Record<string, string>): TestCoverageReport {
  const pkgs = listTestPackages(root);
  const commands = parseValidationCommands(fs.readFileSync(path.join(root, ".replit"), "utf8"));
  if (!commands.length) throw new CoverageConfigError("No validation commands found in .replit.");
  const rootPkg = parseJsonc(fs.readFileSync(path.join(root, "package.json"), "utf8"));
  return computeTestCoverage({ pkgs, rootScripts: rootPkg.scripts ?? {}, root }, commands, exempt);
}
