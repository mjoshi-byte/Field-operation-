/**
 * Guards against TypeScript files that sit inside a workspace package but are
 * never type checked.
 *
 * `check-typecheck-coverage.ts` proves every package has a type check
 * validation step. That is not enough on its own: a step only checks the files
 * its tsconfig pulls in, so a config file, a `scripts/` folder next to `src/`,
 * or a dot-folder can hold type errors that are never reported. This check:
 *
 *   1. Reads the validation commands (workflows with `isValidation = true` in
 *      `.replit`) and follows them through `pnpm run` / `pnpm --filter … run`
 *      scripts down to the `tsc` calls, collecting every tsconfig they check:
 *        - `tsc -p <tsconfig>` (or a bare `tsc`) checks that project;
 *        - `tsc --build [dirs…]` checks those projects and, recursively, the
 *          projects they reference.
 *   2. Asks the TypeScript compiler which files each of those tsconfigs
 *      actually checks (its include/files list plus everything imported).
 *   3. Lists every .ts/.tsx/.mts/.cts file inside each workspace package
 *      (tracked or new files only, so node_modules, dist and other gitignored
 *      output are skipped) and fails if one is in neither the checked set nor
 *      EXEMPT below. An EXEMPT pattern that no longer matches an unchecked
 *      file only prints a warning; remove it when you see it.
 *
 * Run: pnpm --filter @workspace/scripts run check:typecheck-file-coverage
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { CoverageConfigError, listGitFiles } from "./typecheck-coverage";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

/**
 * Files knowingly left out of every validated tsconfig, as globs relative to
 * the repo root (`*` = within one folder, `**` = any depth), with the reason.
 */
const EXEMPT: Record<string, string> = {
  "artifacts/fo-training/src/**":
    "The FO Training app's own typecheck is not a validation step yet (tracked as its own task: catch type errors in the FO Training app). " +
    "Note its tsconfig.json also excludes src/**/*.test.ts, so those test files will surface here once this entry is removed.",
  "artifacts/fo-guide-video/**":
    "The FO how-to video's scaffold typecheck reports browser type errors from its shared base config that do not affect the video; it is checked by its own recording validation script instead.",
};

const TS_FILE = /\.(ts|tsx|mts|cts)$/;

function fail(msg: string): never {
  console.error(`\n✗ ${msg}`);
  process.exit(1);
}

const toPosix = (p: string) => p.split(path.sep).join("/");
const rel = (abs: string) => toPosix(path.relative(root, abs));

function readJson(file: string): any {
  const result = ts.readConfigFile(file, ts.sys.readFile);
  if (result.error) fail(`Could not read ${rel(file)}: ${ts.flattenDiagnosticMessageText(result.error.messageText, "\n")}`);
  return result.config;
}

function globToRegex(glob: string): RegExp {
  let re = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === "*" && glob[i + 1] === "*") {
      // "**/" matches zero or more folders.
      if (glob[i + 2] === "/") {
        re += "(?:.*/)?";
        i += 2;
      } else {
        re += ".*";
        i++;
      }
    } else if (c === "*") re += "[^/]*";
    else re += c.replace(/[.+?^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${re}$`);
}

// ---- Workspace packages ----------------------------------------------------

interface Pkg {
  dir: string; // absolute
  name: string;
  scripts: Record<string, string>;
}

function workspaceGlobs(): string[] {
  const text = fs.readFileSync(path.join(root, "pnpm-workspace.yaml"), "utf8");
  const globs: string[] = [];
  let inPackages = false;
  for (const line of text.split("\n")) {
    if (/^packages:\s*$/.test(line)) {
      inPackages = true;
      continue;
    }
    if (!inPackages) continue;
    const m = line.match(/^\s+-\s+['"]?([^'"#]+?)['"]?\s*(#.*)?$/);
    if (m) globs.push(m[1].trim());
    else if (/^\S/.test(line)) break;
  }
  if (!globs.length) fail("Could not read the `packages:` list from pnpm-workspace.yaml.");
  return globs;
}

function expandGlob(glob: string): string[] {
  if (glob.startsWith("!")) fail(`Unsupported negated workspace glob "${glob}"; extend this check.`);
  if (!glob.includes("*")) return [path.join(root, glob)];
  const m = glob.match(/^(.*?)\/\*$/);
  if (!m || m[1].includes("*")) fail(`Unsupported workspace glob "${glob}"; extend this check.`);
  const base = path.join(root, m[1]);
  if (!fs.existsSync(base)) return [];
  return fs
    .readdirSync(base, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => path.join(base, e.name));
}

function loadPkg(dir: string): Pkg | undefined {
  const file = path.join(dir, "package.json");
  if (!fs.existsSync(file)) return undefined;
  const json = JSON.parse(fs.readFileSync(file, "utf8"));
  return { dir, name: json.name ?? rel(dir), scripts: json.scripts ?? {} };
}

const rootPkg = loadPkg(root) ?? fail("No root package.json.");
const pkgs: Pkg[] = [...new Set(workspaceGlobs().flatMap(expandGlob))]
  .map(loadPkg)
  .filter((p): p is Pkg => p !== undefined)
  .sort((a, b) => a.dir.localeCompare(b.dir));

function filterMatches(filter: string, pkg: Pkg, cwd: string): boolean {
  if (filter.startsWith(".") || filter.startsWith("/")) {
    const target = rel(path.resolve(cwd, filter)).replace(/\/$/, "");
    return globToRegex(target).test(rel(pkg.dir));
  }
  return globToRegex(filter).test(pkg.name);
}

// ---- Validation commands -> tsconfigs --------------------------------------

function validationCommands(): { name: string; command: string }[] {
  const text = fs.readFileSync(path.join(root, ".replit"), "utf8");
  const blocks = text.split(/^\[\[workflows\.workflow\]\]\s*$/m).slice(1);
  const out: { name: string; command: string }[] = [];
  for (const block of blocks) {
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
function splitCommands(command: string): string[][] {
  return command
    .split(/&&|\|\||;/)
    .map((seg) => (seg.match(/"[^"]*"|'[^']*'|\S+/g) ?? []).map((w) => w.replace(/^["']|["']$/g, "")))
    .map((words) => {
      // Drop leading env assignments (FOO=bar cmd) and `export X=…` prefixes.
      let i = 0;
      while (i < words.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[i])) i++;
      return words.slice(i);
    })
    .filter((words) => words.length > 0);
}

function tsconfigPath(target: string, cwd: string): string {
  const abs = path.resolve(cwd, target);
  return fs.existsSync(abs) && fs.statSync(abs).isDirectory() ? path.join(abs, "tsconfig.json") : abs;
}

/** Add a --build project and, recursively, every project it references. */
function addBuildProject(config: string, out: Set<string>): void {
  if (out.has(config)) return;
  if (!fs.existsSync(config)) fail(`tsc --build target ${rel(config)} does not exist.`);
  out.add(config);
  for (const ref of readJson(config).references ?? []) {
    addBuildProject(tsconfigPath(ref.path, path.dirname(config)), out);
  }
}

/** Collect the tsconfig files a shell command type checks. */
function tsconfigsFor(command: string, cwd: string, out: Set<string>, depth = 0): void {
  if (depth > 8) fail(`Scripts nest too deeply while expanding "${command}".`);
  for (const words of splitCommands(command)) {
    const [tool, ...args] = words;
    if (tool === "tsc") {
      if (args.includes("--build") || args.includes("-b")) {
        const targets = args.filter((w) => !w.startsWith("-"));
        (targets.length ? targets : ["."]).forEach((t) => addBuildProject(tsconfigPath(t, cwd), out));
      } else {
        const i = args.findIndex((w) => w === "-p" || w === "--project");
        const config = tsconfigPath(i >= 0 ? args[i + 1] : ".", cwd);
        if (!fs.existsSync(config)) fail(`tsc project ${rel(config)} does not exist.`);
        out.add(config);
      }
      continue;
    }
    if (tool !== "pnpm") continue;
    const filters: string[] = [];
    let recursive = false;
    let workspaceRoot = false;
    let script: string | undefined;
    for (let i = 0; i < args.length; i++) {
      const w = args[i];
      if (w === "--filter" || w === "-F") filters.push(args[++i]);
      else if (w.startsWith("--filter=")) filters.push(w.slice("--filter=".length));
      else if (w === "-r" || w === "--recursive") recursive = true;
      else if (w === "-w" || w === "--workspace-root") workspaceRoot = true;
      else if (w === "run") {
        script = args[i + 1];
        break;
      }
    }
    if (!script) continue;
    let targets: Pkg[];
    if (filters.length) targets = pkgs.filter((p) => filters.some((f) => filterMatches(f, p, cwd)));
    else if (recursive) targets = pkgs;
    else if (workspaceRoot) targets = [rootPkg];
    else targets = [pkgs.find((p) => p.dir === cwd) ?? rootPkg];
    for (const pkg of targets) {
      const body = pkg.scripts[script];
      if (typeof body === "string") tsconfigsFor(body, pkg.dir, out, depth + 1);
    }
  }
}

// ---- tsconfig -> checked files ---------------------------------------------

function checkedFiles(config: string): string[] {
  const host: ts.ParseConfigFileHost = {
    ...ts.sys,
    onUnRecoverableConfigFileDiagnostic: (d) =>
      fail(`Could not parse ${rel(config)}: ${ts.flattenDiagnosticMessageText(d.messageText, "\n")}`),
  };
  const parsed = ts.getParsedCommandLineOfConfigFile(config, undefined, host);
  if (!parsed) fail(`Could not parse ${rel(config)}.`);
  // Building the program (without type checking it) resolves imports, so files
  // pulled in by an import — not just by "include" — count as checked.
  const program = ts.createProgram({
    rootNames: parsed.fileNames,
    options: parsed.options,
    projectReferences: parsed.projectReferences,
  });
  const files = program.getSourceFiles().map((sf) => path.resolve(sf.fileName));
  return [...new Set([...parsed.fileNames.map((f) => path.resolve(f)), ...files])];
}

// ---- Compare ---------------------------------------------------------------

const commands = validationCommands();
if (!commands.length) fail("No validation commands found in .replit.");

const configsBy = new Map<string, string[]>(); // tsconfig -> validation step names
for (const { name, command } of commands) {
  const configs = new Set<string>();
  tsconfigsFor(command, root, configs);
  for (const c of configs) configsBy.set(c, [...new Set([...(configsBy.get(c) ?? []), name])]);
}
if (!configsBy.size) fail("No validation step runs tsc; this check could not find anything to compare against.");

const checked = new Set<string>();
console.log("tsconfigs type checked by validation steps:");
for (const [config, steps] of [...configsBy].sort(([a], [b]) => a.localeCompare(b))) {
  const files = checkedFiles(config);
  files.forEach((f) => checked.add(f));
  console.log(`  ${rel(config)}  (${files.filter((f) => !f.includes("/node_modules/")).length} files)  ← ${steps.join(", ")}`);
}

let gitFiles: string[];
try {
  gitFiles = listGitFiles(root).filter((f) => TS_FILE.test(f) && fs.existsSync(path.join(root, f)));
} catch (err) {
  if (err instanceof CoverageConfigError) fail(err.message);
  throw err;
}

const exemptRules = Object.entries(EXEMPT).map(([glob, reason]) => ({ glob, reason, re: globToRegex(glob), hits: 0 }));
const problems: string[] = [];
let total = 0;
let exemptCount = 0;
for (const pkg of pkgs) {
  const prefix = `${rel(pkg.dir)}/`;
  for (const file of gitFiles.filter((f) => f.startsWith(prefix))) {
    total++;
    if (checked.has(path.join(root, file))) continue;
    const rule = exemptRules.find((r) => r.re.test(file));
    if (rule) {
      rule.hits++;
      exemptCount++;
    } else problems.push(file);
  }
}

console.log(`\nChecked ${total} TypeScript files in ${pkgs.length} workspace packages.`);
for (const r of exemptRules) {
  if (r.hits) console.log(`  – ${r.glob}: ${r.hits} file(s) exempt (${r.reason})`);
  else console.warn(`\n⚠ EXEMPT pattern "${r.glob}" no longer matches any unchecked file; remove it.`);
}

if (problems.length) {
  fail(
    `${problems.length} TypeScript file(s) are not type checked by any validation step:\n` +
      problems.map((f) => `    ${f}`).join("\n") +
      "\n  Add them to the \"include\" of a tsconfig that a validation step checks (or add a step for a\n" +
      "  tsconfig that covers them), or list them with a reason in EXEMPT in\n" +
      "  scripts/src/check-typecheck-file-coverage.ts.",
  );
}
console.log(`\n✓ Every TypeScript file in a workspace package is type checked by a validation step (${exemptCount} explicitly exempt).`);
