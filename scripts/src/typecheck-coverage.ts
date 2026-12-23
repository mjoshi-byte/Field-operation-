/**
 * Parsing and coverage logic behind check-typecheck-coverage.ts, split out so
 * it can be tested against fixture workspaces (see typecheck-coverage.test.ts).
 *
 * Every function that reads files takes the workspace root explicitly; nothing
 * here exits the process. Unsupported input throws a CoverageConfigError so
 * the check fails loudly instead of silently reporting "covered".
 */
import fs from "node:fs";
import path from "node:path";
import { CommandStalledError, runCommand } from "./run-command";

export class CoverageConfigError extends Error {}

/** Time limit for `git ls-files`; it normally takes well under a second. */
export const GIT_LS_FILES_TIMEOUT_MS = 2 * 60_000;

/**
 * Lists tracked and new (not ignored) files under `root`, relative to it.
 * Throws CoverageConfigError when git fails, or says it stalled when it does
 * not finish within `timeoutMs` (e.g. waiting on a lock or a credential prompt).
 */
export function listGitFiles(root: string, opts: { git?: string; timeoutMs?: number } = {}): string[] {
  const timeoutMs = opts.timeoutMs ?? GIT_LS_FILES_TIMEOUT_MS;
  let r;
  try {
    r = runCommand(opts.git ?? "git", ["ls-files", "--cached", "--others", "--exclude-standard", "-z"], {
      cwd: root,
      timeoutMs,
      label: "git ls-files",
    });
  } catch (err) {
    if (err instanceof CommandStalledError) {
      throw new CoverageConfigError(`${err.message}\nRun \`git status\` to see whether git is waiting on a lock or a prompt.`);
    }
    throw err;
  }
  if (!r.ok) throw new CoverageConfigError(`git ls-files failed:\n${r.error?.message ?? r.output}`);
  return r.stdout.split("\0").filter(Boolean);
}

export interface Pkg {
  dir: string; // relative to root, posix
  name: string;
  hasTypecheckScript: boolean;
}

export interface ValidationCommand {
  name: string;
  command: string;
}

export interface CoverageContext {
  pkgs: Pkg[];
  /** Root package.json `scripts`. */
  rootScripts: Record<string, unknown>;
  /** Root tsconfig.json `references`, as normalized dirs. */
  rootRefs: string[];
  /** Workspace root, used to resolve absolute `--filter /path` values. */
  root?: string;
}

export interface CoverageRow {
  pkg: Pkg;
  status: "covered" | "stale-exempt" | "exempt" | "uncovered";
  coveredBy: string[];
  exemptReason?: string;
}

export interface CoverageReport {
  rows: CoverageRow[];
  problems: string[];
  warnings: string[];
}

const toPosix = (p: string) => p.split(path.sep).join("/");
export const normDir = (p: string) => toPosix(path.normalize(p)).replace(/^\.\//, "").replace(/\/$/, "");

/** JSON.parse that tolerates the comments / trailing commas tsconfig files may contain. */
export function parseJsonc(text: string): any {
  try {
    return JSON.parse(text);
  } catch {
    const stripped = text
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/(^|[^:"])\/\/.*$/gm, "$1")
      .replace(/,(\s*[}\]])/g, "$1");
    return JSON.parse(stripped);
  }
}

const readJson = (file: string): any => parseJsonc(fs.readFileSync(file, "utf8"));

// ---- 1. Workspace packages -------------------------------------------------

/** Reads the `packages:` list from pnpm-workspace.yaml text. */
export function parseWorkspaceGlobs(text: string): string[] {
  const globs: string[] = [];
  let inPackages = false;
  for (const line of text.split("\n")) {
    if (/^packages:\s*$/.test(line)) {
      inPackages = true;
      continue;
    }
    if (!inPackages) continue;
    if (/^\s*(#.*)?$/.test(line)) continue;
    const m = line.match(/^\s+-\s+['"]?([^'"#]+?)['"]?\s*(#.*)?$/);
    if (m) globs.push(m[1].trim());
    else if (/^\S/.test(line)) break;
    else throw new CoverageConfigError(`Could not read pnpm-workspace.yaml packages line: ${line.trim()}`);
  }
  if (!globs.length) throw new CoverageConfigError("Could not read the `packages:` list from pnpm-workspace.yaml.");
  return globs;
}

/** Expands a workspace glob (`dir` or `dir/*`) to package dirs under root. */
export function expandWorkspaceGlob(root: string, glob: string): string[] {
  if (glob.startsWith("!")) throw new CoverageConfigError(`Unsupported negated workspace glob "${glob}"; extend this check.`);
  if (!glob.includes("*")) return [normDir(glob)];
  const m = glob.match(/^(.*?)\/\*$/);
  if (!m || m[1].includes("*")) throw new CoverageConfigError(`Unsupported workspace glob "${glob}"; extend this check.`);
  const base = path.join(root, m[1]);
  if (!fs.existsSync(base)) return [];
  return fs
    .readdirSync(base, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => normDir(`${m[1]}/${e.name}`));
}

/** Workspace packages that have a `typecheck` script or a tsconfig.json. */
export function listPackages(root: string): Pkg[] {
  const globs = parseWorkspaceGlobs(fs.readFileSync(path.join(root, "pnpm-workspace.yaml"), "utf8"));
  const dirs = [...new Set(globs.flatMap((g) => expandWorkspaceGlob(root, g)))];
  const pkgs: Pkg[] = [];
  for (const dir of dirs) {
    const pkgFile = path.join(root, dir, "package.json");
    if (!fs.existsSync(pkgFile)) continue;
    const pkg = readJson(pkgFile);
    const hasTypecheckScript = typeof pkg.scripts?.typecheck === "string";
    const hasTsconfig = fs.existsSync(path.join(root, dir, "tsconfig.json"));
    if (!hasTypecheckScript && !hasTsconfig) continue;
    pkgs.push({ dir, name: pkg.name ?? dir, hasTypecheckScript });
  }
  return pkgs.sort((a, b) => a.dir.localeCompare(b.dir));
}

// ---- 2. Validation commands -----------------------------------------------

/** Shell commands of the `isValidation = true` workflows in .replit text. */
export function parseValidationCommands(text: string): ValidationCommand[] {
  const blocks = text.split(/^\[\[workflows\.workflow\]\]\s*$/m).slice(1);
  const out: ValidationCommand[] = [];
  for (const block of blocks) {
    // A block ends at the next top-level table that is not part of this workflow.
    const own = block.split(/^\[(?!\[?workflows\.workflow[.\]])/m)[0];
    if (!/^\s*isValidation\s*=\s*true\s*$/m.test(own)) continue;
    const name = own.match(/^\s*name\s*=\s*"([^"]*)"/m)?.[1] ?? "(unnamed)";
    const tasks = own.split(/^\[\[workflows\.workflow\.tasks\]\]\s*$/m).slice(1);
    for (const t of tasks) {
      if (!/^\s*task\s*=\s*"shell\.exec"/m.test(t)) continue;
      const args = t.match(/^\s*args\s*=\s*"((?:[^"\\]|\\.)*)"/m)?.[1];
      if (args) out.push({ name, command: JSON.parse(`"${args}"`) });
    }
  }
  return out;
}

/** Split a shell command into simple-command word lists (on && ; ||). */
export function splitCommands(command: string): string[][] {
  return command
    .split(/&&|\|\||;/)
    .map((seg) => (seg.match(/"[^"]*"|'[^']*'|\S+/g) ?? []).map((w) => w.replace(/^["']|["']$/g, "")))
    .filter((words) => words.length > 0);
}

export function globToRegex(glob: string): RegExp {
  let re = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === "*" && glob[i + 1] === "*") {
      re += ".*";
      i++;
    } else if (c === "*") re += "[^/]*";
    else re += c.replace(/[.+?^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${re}$`);
}

/** Whether a pnpm `--filter` value (name glob or ./path glob) selects the package. */
export function filterMatches(filter: string, pkg: Pick<Pkg, "dir" | "name">, root = "/workspace-root"): boolean {
  if (filter.startsWith(".") || filter.startsWith("/")) {
    const target = normDir(path.relative(root, path.resolve(root, filter)));
    return globToRegex(target).test(pkg.dir) || (target.endsWith("/.*") && pkg.dir.startsWith(target.slice(0, -3)));
  }
  return globToRegex(filter).test(pkg.name);
}

export interface PnpmRun {
  /** `--filter` / `-F` values, in order. Empty for a root script run. */
  filters: string[];
  /** Whether `-r` / `--recursive` was given. */
  recursive: boolean;
  script: string;
}

/**
 * Parses one simple command (`pnpm [flags] run <script>`, or the `pnpm test`
 * shorthand). Returns undefined for anything else.
 */
export function parsePnpmRun(words: string[]): PnpmRun | undefined {
  if (words[0] !== "pnpm") return undefined;
  const filters: string[] = [];
  let recursive = false;
  for (let i = 1; i < words.length; i++) {
    const w = words[i];
    if (w === "--filter" || w === "-F") filters.push(words[++i]);
    else if (w.startsWith("--filter=")) filters.push(w.slice("--filter=".length));
    else if (w === "-r" || w === "--recursive") recursive = true;
    else if (w === "-C" || w === "--dir") i++; // flag with a value
    else if (w === "run") return words[i + 1] ? { filters, recursive, script: words[i + 1] } : undefined;
    else if (w === "test" || w === "t") return { filters, recursive, script: "test" };
    else if (!w.startsWith("-")) return undefined; // some other pnpm command (build, install, exec, ...)
  }
  return undefined;
}

/** Returns the set of package dirs the command type checks. */
export function coveredDirs(command: string, ctx: CoverageContext, depth = 0): Set<string> {
  const result = new Set<string>();
  if (depth > 5) return result;
  for (const words of splitCommands(command)) {
    const tool = words[0];
    if (tool === "tsc" && words.includes("--build")) {
      const targets = words.slice(1).filter((w) => !w.startsWith("-"));
      if (targets.length === 0) ctx.rootRefs.forEach((r) => result.add(r));
      else targets.forEach((t) => result.add(normDir(t)));
      continue;
    }
    const run = parsePnpmRun(words);
    if (!run) continue;
    const { filters, script } = run;
    if (filters.length === 0) {
      // Root script: expand it.
      const body = ctx.rootScripts[script];
      if (typeof body === "string") coveredDirs(body, ctx, depth + 1).forEach((d) => result.add(d));
      continue;
    }
    if (script !== "typecheck") continue;
    for (const pkg of ctx.pkgs) {
      if (pkg.hasTypecheckScript && filters.some((f) => filterMatches(f, pkg, ctx.root))) result.add(pkg.dir);
    }
  }
  return result;
}

// ---- 3. Compare ------------------------------------------------------------

export function computeCoverage(
  ctx: CoverageContext,
  commands: ValidationCommand[],
  exempt: Record<string, string>,
): CoverageReport {
  const coveredBy = new Map<string, string[]>();
  for (const { name, command } of commands) {
    for (const dir of coveredDirs(command, ctx)) {
      const list = coveredBy.get(dir) ?? [];
      if (!list.includes(name)) list.push(name);
      coveredBy.set(dir, list);
    }
  }

  const rows: CoverageRow[] = [];
  const problems: string[] = [];
  const warnings: string[] = [];
  for (const pkg of ctx.pkgs) {
    const by = coveredBy.get(pkg.dir) ?? [];
    const exemptReason = exempt[pkg.dir];
    if (by.length && exemptReason) {
      warnings.push(`${pkg.dir} is type checked by "${by.join('", "')}" but still listed in EXEMPT; remove it.`);
      rows.push({ pkg, status: "stale-exempt", coveredBy: by, exemptReason });
    } else if (by.length) {
      rows.push({ pkg, status: "covered", coveredBy: by });
    } else if (exemptReason) {
      rows.push({ pkg, status: "exempt", coveredBy: by, exemptReason });
    } else {
      problems.push(
        `${pkg.dir} (${pkg.name}) is not type checked by any validation step.\n` +
          "    Add a validation command such as `pnpm --filter " +
          `${pkg.name} run typecheck\`, add it to the root tsconfig.json references,\n` +
          "    or (with a reason) to EXEMPT in scripts/src/check-typecheck-coverage.ts.",
      );
      rows.push({ pkg, status: "uncovered", coveredBy: by });
    }
  }
  for (const dir of Object.keys(exempt)) {
    if (!ctx.pkgs.some((p) => p.dir === dir)) {
      warnings.push(`EXEMPT lists ${dir}, which is not a TypeScript workspace package; remove it.`);
    }
  }
  return { rows, problems, warnings };
}

/** Reads everything from the workspace at `root` and computes the report. */
export function checkWorkspace(root: string, exempt: Record<string, string>): CoverageReport {
  const pkgs = listPackages(root);
  const commands = parseValidationCommands(fs.readFileSync(path.join(root, ".replit"), "utf8"));
  if (!commands.length) throw new CoverageConfigError("No validation commands found in .replit.");
  const rootPkg = readJson(path.join(root, "package.json"));
  const rootRefs: string[] = (readJson(path.join(root, "tsconfig.json")).references ?? []).map((r: { path: string }) =>
    normDir(r.path),
  );
  return computeCoverage({ pkgs, rootScripts: rootPkg.scripts ?? {}, rootRefs, root }, commands, exempt);
}
