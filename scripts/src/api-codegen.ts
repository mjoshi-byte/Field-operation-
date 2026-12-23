/**
 * Logic behind check-api-codegen.ts, split out so it can be tested against
 * fixture directories (see api-codegen.test.ts).
 *
 * Every function takes the workspace root explicitly and nothing here exits
 * the process (runApiCodegenCheck returns the exit code instead). The
 * generator is injectable so tests can stand in for orval.
 */
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export class CodegenCheckError extends Error {}

/** The check was stopped (Ctrl-C / SIGTERM / terminal closed) while orval was running. */
export class CodegenInterruptedError extends CodegenCheckError {
  constructor(
    readonly signalName: string,
    message: string,
  ) {
    super(message);
  }
}

/**
 * Generated dirs (relative to the root) that must match orval's output.
 *
 * orval.config.ts is the source of truth for what gets generated. Rather than
 * trusting this list to stay in step with it, the check also looks at
 * everything orval actually wrote (see findUnknownOutputs) and fails when a
 * file lands outside these dirs, so a newly added output target can never be
 * silently skipped. When that happens, add the new folder here.
 */
export const GENERATED_DIRS = ["lib/api-client-react/src/generated", "lib/api-zod/src/generated"];

/** Files the generated code references by relative path (orval's mutator). */
export const SUPPORT_FILES = ["lib/api-client-react/src/custom-fetch.ts"];

/**
 * Writes generated code under `outputRoot`. Throws (or rejects) if generation
 * fails. Should stop promptly once `signal` is aborted; the check waits for it
 * to settle before putting the workspace back.
 */
export type Generator = (root: string, outputRoot: string, signal: AbortSignal) => void | Promise<void>;

export interface CheckOptions {
  generate?: Generator;
  generatedDirs?: string[];
  supportFiles?: string[];
  /** Aborting (with the signal name as reason) stops generation and restores the workspace. */
  signal?: AbortSignal;
}

export interface CodegenReport {
  /** Human-readable differences; empty means in sync. */
  problems: string[];
}

/** All files under `dir`, keyed by posix path relative to `dir`. */
export function listFiles(dir: string): Map<string, Buffer> {
  const files = new Map<string, Buffer>();
  if (!fs.existsSync(dir)) return files;
  const walk = (current: string) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) files.set(path.relative(dir, full).split(path.sep).join("/"), fs.readFileSync(full));
    }
  };
  walk(dir);
  return files;
}

/**
 * Compares the committed generated dirs under `root` with freshly generated
 * ones under `outputRoot`. Throws if a dir was not generated at all, so a
 * broken generator can never look like "in sync".
 */
export function compareGenerated(root: string, outputRoot: string, generatedDirs = GENERATED_DIRS): string[] {
  const problems: string[] = [];
  for (const rel of generatedDirs) {
    const committed = listFiles(path.join(root, rel));
    const fresh = listFiles(path.join(outputRoot, rel));
    if (fresh.size === 0) {
      throw new CodegenCheckError(`orval produced no files for ${rel}; refusing to report a pass`);
    }
    for (const [file, content] of fresh) {
      const prev = committed.get(file);
      if (!prev) problems.push(`missing (spec would add it): ${rel}/${file}`);
      else if (!prev.equals(content)) problems.push(`out of date: ${rel}/${file}`);
    }
    for (const file of committed.keys()) {
      if (!fresh.has(file)) problems.push(`stale (spec no longer produces it): ${rel}/${file}`);
    }
  }
  return problems;
}

/**
 * orval also writes a barrel `index.ts` into each output's `workspace` (the
 * parent of its generated dir). Those barrels are hand-maintained in the repo
 * (they add extra exports, use different quotes), so they are not compared
 * byte-for-byte; instead compareBarrels checks that every module orval's
 * barrel re-exports is also re-exported by the committed one.
 */
export function workspaceBarrels(generatedDirs: string[]): string[] {
  return generatedDirs.map((d) => path.posix.join(path.posix.dirname(d), "index.ts"));
}

/** How a barrel re-exports one module: `export * from` or a named/type list. */
export interface BarrelReexports {
  /** Modules re-exported wholesale (`export * from "m"`). */
  star: Set<string>;
  /** Every module re-exported in any form. */
  any: Set<string>;
}

/** Strips `./`, a `.ts`/`.js` extension and a trailing `/index` so equivalent specifiers match. */
function normalizeSpecifier(spec: string): string {
  let s = spec.replace(/\.(ts|js)$/, "").replace(/\/index$/, "");
  if (s.startsWith("./")) s = s.slice(2);
  return s;
}

/** Module specifiers re-exported by a barrel's source (comments ignored). */
export function parseBarrelReexports(source: string): BarrelReexports {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
  const star = new Set<string>();
  const any = new Set<string>();
  const re = /export\s+(type\s+)?(\*(?:\s+as\s+\w+)?|\{[^}]*\})\s*from\s*(["'])([^"']+)\3/g;
  for (const m of code.matchAll(re)) {
    const spec = normalizeSpecifier(m[4]);
    any.add(spec);
    if (m[2] === "*" && !m[1]) star.add(spec);
  }
  return { star, any };
}

/**
 * Compares orval's freshly generated workspace barrels with the committed ones.
 * Reports any module the fresh barrel re-exports that the committed barrel
 * does not (an `export *` must stay an `export *`). Extra hand-written exports
 * in the committed barrel are allowed. Barrels orval did not write are skipped.
 */
export function compareBarrels(root: string, outputRoot: string, generatedDirs = GENERATED_DIRS): string[] {
  const problems: string[] = [];
  for (const rel of workspaceBarrels(generatedDirs)) {
    const freshPath = path.join(outputRoot, rel);
    if (!fs.existsSync(freshPath)) continue;
    const fresh = parseBarrelReexports(fs.readFileSync(freshPath, "utf8"));
    const committedPath = path.join(root, rel);
    if (!fs.existsSync(committedPath)) {
      problems.push(`missing barrel (orval writes it): ${rel}`);
      continue;
    }
    const committed = parseBarrelReexports(fs.readFileSync(committedPath, "utf8"));
    for (const spec of [...fresh.any].sort()) {
      const needsStar = fresh.star.has(spec);
      const ok = needsStar ? committed.star.has(spec) : committed.any.has(spec);
      if (!ok) {
        const form = needsStar ? `export * from "./${spec}"` : `a re-export from "./${spec}"`;
        problems.push(`barrel missing re-export: ${rel} needs ${form}`);
      }
    }
  }
  return problems;
}

/**
 * Files orval wrote under `outputRoot` that are not inside a known generated
 * dir, a support file, or an expected workspace barrel. Any such file means
 * orval.config.ts has an output target the check does not compare.
 */
export function findUnknownOutputs(
  outputRoot: string,
  generatedDirs: string[],
  supportFiles: string[],
): string[] {
  const expected = new Set([...supportFiles, ...workspaceBarrels(generatedDirs)]);
  return [...listFiles(outputRoot).keys()]
    .filter((f) => !expected.has(f) && !generatedDirs.some((d) => f.startsWith(`${d}/`)))
    .sort();
}

/**
 * Dir names skipped when snapshotting the workspace: dependencies, VCS data and
 * build/cache output (gitignored) that other tools may rewrite while the check
 * runs. Generated API code never lives in any of these, so an API source file
 * appearing in one (outside UNWATCHED_DIRS) is caught separately by
 * snapshotSkippedSources.
 */
export const SNAPSHOT_IGNORED_DIRS = new Set([
  "node_modules",
  ".git",
  ".local",
  ".cache",
  "dist",
  "tmp",
  "out-tsc",
  ".turbo",
  ".expo",
  ".next",
]);

export interface FileStamp {
  hash: string;
  mtimeMs: number;
  /** File contents, kept so restoreSnapshot can put an overwritten file back. */
  content: Buffer;
}

/**
 * Content hash and modification time of every file in the workspace (minus
 * SNAPSHOT_IGNORED_DIRS and *.tsbuildinfo), keyed by posix path relative to
 * `root`. The mtime catches an output that rewrites a file with identical
 * content (e.g. a stray output that is currently in sync).
 */
export function snapshotWorkspace(root: string): Map<string, FileStamp> {
  const hashes = new Map<string, FileStamp>();
  const walk = (current: string) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        if (!SNAPSHOT_IGNORED_DIRS.has(entry.name)) walk(full);
      } else if (entry.isFile() && !entry.name.endsWith(".tsbuildinfo")) {
        const rel = path.relative(root, full).split(path.sep).join("/");
        const content = fs.readFileSync(full);
        hashes.set(rel, {
          hash: crypto.createHash("sha1").update(content).digest("hex"),
          mtimeMs: fs.statSync(full).mtimeMs,
          content,
        });
      }
    }
  };
  walk(root);
  return hashes;
}

/** Files added, changed or removed between two workspace snapshots, sorted. */
export function diffSnapshots(before: Map<string, FileStamp>, after: Map<string, FileStamp>): string[] {
  const changes: string[] = [];
  for (const [file, stamp] of after) {
    const prev = before.get(file);
    if (prev === undefined) changes.push(`added: ${file}`);
    else if (prev.hash !== stamp.hash) changes.push(`changed: ${file}`);
    else if (prev.mtimeMs !== stamp.mtimeMs) changes.push(`rewritten (same content): ${file}`);
  }
  for (const file of before.keys()) if (!after.has(file)) changes.push(`removed: ${file}`);
  return changes.sort((a, b) => changedFile(a).localeCompare(changedFile(b)));
}

/**
 * Puts the workspace back to `before`: changed, rewritten and removed files get
 * their earlier contents (and modification time) back, added files are deleted
 * along with any folders left empty that held no file before. Returns a line
 * per file that could not be restored (empty when everything was put back).
 * When `only` is given, just those files (posix paths relative to `root`) are
 * put back and every other change is left alone.
 */
export function restoreSnapshot(
  root: string,
  before: Map<string, FileStamp>,
  after: Map<string, FileStamp>,
  only?: Set<string>,
): string[] {
  const included = (file: string) => only === undefined || only.has(file);
  const failures: string[] = [];
  const keptDirs = new Set<string>();
  for (const file of before.keys()) {
    for (let d = path.posix.dirname(file); d !== "."; d = path.posix.dirname(d)) keptDirs.add(d);
  }
  for (const [file, stamp] of before) {
    if (!included(file)) continue;
    const now = after.get(file);
    if (now && now.hash === stamp.hash && now.mtimeMs === stamp.mtimeMs) continue;
    const full = path.join(root, file);
    try {
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, stamp.content);
      // Seconds as a number keep sub-millisecond precision (a Date would not).
      fs.utimesSync(full, stamp.mtimeMs / 1000, stamp.mtimeMs / 1000);
    } catch (err) {
      failures.push(`could not restore ${file}: ${(err as Error).message}`);
    }
  }
  for (const file of after.keys()) {
    if (before.has(file) || !included(file)) continue;
    try {
      fs.rmSync(path.join(root, file), { force: true });
      for (let d = path.posix.dirname(file); d !== "." && !keptDirs.has(d); d = path.posix.dirname(d)) {
        const full = path.join(root, d);
        if (!fs.existsSync(full) || fs.readdirSync(full).length > 0) break;
        fs.rmdirSync(full);
      }
    } catch (err) {
      failures.push(`could not remove ${file}: ${(err as Error).message}`);
    }
  }
  return failures;
}

/**
 * Folders inside which nothing is watched at all, not even by
 * snapshotSkippedSources: too large (dependencies) or never written by orval.
 */
export const UNWATCHED_DIRS = new Set(["node_modules", ".git", ".local"]);

/**
 * True for the kind of file orval writes: TypeScript source (.ts/.tsx/.mts/.cts),
 * but not declaration files. Builds (tsc, esbuild, vite) only ever emit .js,
 * .d.ts and .map into their output folders, so a new source file there is a
 * stray orval write, not a concurrent build.
 */
export function isApiSourceFile(name: string): boolean {
  return /\.[cm]?tsx?$/.test(name) && !/\.d\.[cm]?ts$/.test(name);
}

export interface SkippedSourceSnapshot {
  /** Modification time of each API source file inside a skipped folder, by posix path. */
  files: Map<string, number>;
  /** Every folder that existed (outside UNWATCHED_DIRS), so cleanup never removes one. */
  dirs: Set<string>;
}

/**
 * Narrow companion to snapshotWorkspace for the folders it skips
 * (SNAPSHOT_IGNORED_DIRS other than UNWATCHED_DIRS, e.g. dist, tmp, .cache):
 * lists the API source files in them with their modification time, without
 * reading or hashing contents. Other files there (build output, caches) are
 * deliberately not watched, since parallel builds rewrite them while the check
 * runs.
 */
export function snapshotSkippedSources(root: string): SkippedSourceSnapshot {
  const files = new Map<string, number>();
  const dirs = new Set<string>();
  const rel = (full: string) => path.relative(root, full).split(path.sep).join("/");
  const walk = (current: string, inSkipped: boolean) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        if (UNWATCHED_DIRS.has(entry.name)) continue;
        dirs.add(rel(full));
        walk(full, inSkipped || SNAPSHOT_IGNORED_DIRS.has(entry.name));
      } else if (inSkipped && entry.isFile() && isApiSourceFile(entry.name)) {
        files.set(rel(full), fs.statSync(full).mtimeMs);
      }
    }
  };
  walk(root, false);
  return { files, dirs };
}

/** API source files added, rewritten or removed inside skipped folders, sorted by path. */
export function diffSkippedSources(before: SkippedSourceSnapshot, after: SkippedSourceSnapshot): string[] {
  const changes: [string, string][] = [];
  for (const [file, mtime] of after.files) {
    const prev = before.files.get(file);
    if (prev === undefined) changes.push([file, `added (in a skipped build folder): ${file}`]);
    else if (prev !== mtime) changes.push([file, `rewritten (in a skipped build folder): ${file}`]);
  }
  for (const file of before.files.keys()) {
    if (!after.files.has(file)) changes.push([file, `removed (from a skipped build folder): ${file}`]);
  }
  return changes.sort((a, b) => a[0].localeCompare(b[0])).map(([, line]) => line);
}

/**
 * Deletes API source files that appeared in skipped folders, along with any
 * folders that did not exist before and are now empty. Rewritten or removed
 * files cannot be put back (their contents were never kept), so each gets a
 * failure line, as does anything that could not be deleted. When `only` is
 * given, just those files (posix paths relative to `root`) are considered.
 */
export function removeSkippedStrays(
  root: string,
  before: SkippedSourceSnapshot,
  after: SkippedSourceSnapshot,
  only?: Set<string>,
): string[] {
  const included = (file: string) => only === undefined || only.has(file);
  const failures: string[] = [];
  for (const [file, mtime] of after.files) {
    if (!included(file)) continue;
    const prev = before.files.get(file);
    if (prev !== undefined) {
      if (prev !== mtime) failures.push(`could not restore ${file}: skipped build folders are not backed up`);
      continue;
    }
    try {
      fs.rmSync(path.join(root, file), { force: true });
      for (let d = path.posix.dirname(file); d !== "." && !before.dirs.has(d); d = path.posix.dirname(d)) {
        const full = path.join(root, d);
        if (!fs.existsSync(full) || fs.readdirSync(full).length > 0) break;
        fs.rmdirSync(full);
      }
    } catch (err) {
      failures.push(`could not remove ${file}: ${(err as Error).message}`);
    }
  }
  for (const file of before.files.keys()) {
    if (!after.files.has(file) && included(file)) failures.push(`could not restore ${file}: skipped build folders are not backed up`);
  }
  return failures;
}

/** The file path inside a diffSnapshots entry (`"changed: a/b.ts"` -> `"a/b.ts"`). */
function changedFile(change: string): string {
  return change.slice(change.indexOf(": ") + 2);
}

/**
 * Folders orval itself owns: each generated dir and its output workspace (the
 * parent, where orval writes the barrel). No other tool should edit these while
 * the check runs, so any change there is blamed on orval straight away.
 */
export function orvalOwnedDirs(generatedDirs: string[]): string[] {
  return [...new Set(generatedDirs.flatMap((d) => [d, path.posix.dirname(d)]))];
}

/**
 * Works out which workspace changes orval made, given the changes seen during a
 * first run and during a second run of the generator. A dev server, formatter
 * or editor may touch files while orval runs; those one-off edits do not repeat
 * in the second run, whereas orval writing into the workspace does (it rewrites
 * the same files every time). A change counts as orval's when it is inside an
 * orval-owned folder or when the same file was touched in both runs. Entries
 * from the first run are preferred because they describe the original damage
 * (e.g. "changed" rather than the second run's "rewritten (same content)").
 */
export function attributeToOrval(firstRun: string[], secondRun: string[], ownedDirs: string[]): string[] {
  const owned = (file: string) => ownedDirs.some((d) => file === d || file.startsWith(`${d}/`));
  const secondFiles = new Set(secondRun.map(changedFile));
  const byFile = new Map<string, string>();
  for (const c of firstRun) {
    const file = changedFile(c);
    if (owned(file) || secondFiles.has(file)) byFile.set(file, c);
  }
  for (const c of secondRun) if (!byFile.has(changedFile(c))) byFile.set(changedFile(c), c);
  return [...byFile.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, c]) => c);
}

/**
 * How long orval may run before the check gives up on it. A normal run takes
 * seconds; this is generous so only a genuinely stuck run (network fetch,
 * interactive prompt, deadlock) trips it.
 */
export const ORVAL_TIMEOUT_MS = 5 * 60_000;

/**
 * How long a generator gets to exit after SIGTERM (on interruption) before it
 * is killed outright. Overridable with KILL_GRACE_ENV_VAR.
 */
export const GENERATOR_KILL_GRACE_MS = 5000;

/** Environment variable that overrides ORVAL_TIMEOUT_MS (in milliseconds), e.g. on a slow machine. */
export const TIMEOUT_ENV_VAR = "API_CODEGEN_TIMEOUT_MS";

/**
 * Environment variable that overrides GENERATOR_KILL_GRACE_MS (in
 * milliseconds), so a slow machine can give orval longer to stop cleanly after
 * Ctrl-C before it is force-killed.
 */
export const KILL_GRACE_ENV_VAR = "API_CODEGEN_KILL_GRACE_MS";

/** Largest delay Node timers honour (a 32-bit signed int); larger values are not respected. */
const MAX_TIMER_MS = 2 ** 31 - 1;

/**
 * Reads a whole, positive number of milliseconds from `env[name]`, falling back
 * to `fallback` when it is unset or blank. Throws a CodegenCheckError naming
 * the variable for anything else.
 */
function millisecondsFromEnv(env: NodeJS.ProcessEnv, name: string, fallback: number, example: string): number {
  const raw = env[name];
  if (raw === undefined || raw.trim() === "") return fallback;
  const value = raw.trim();
  const ms = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(ms) || ms <= 0 || ms > MAX_TIMER_MS) {
    throw new CodegenCheckError(
      `${name} must be a whole number of milliseconds between 1 and ${MAX_TIMER_MS} ` +
        `(e.g. ${name}=${example}), but it is set to "${raw}".`,
    );
  }
  return ms;
}

/**
 * Reads the orval time limit from TIMEOUT_ENV_VAR, falling back to
 * ORVAL_TIMEOUT_MS when it is unset or blank. Throws a CodegenCheckError for
 * anything that is not a whole, positive number of milliseconds.
 */
export function orvalTimeoutFromEnv(env: NodeJS.ProcessEnv = process.env): number {
  return millisecondsFromEnv(env, TIMEOUT_ENV_VAR, ORVAL_TIMEOUT_MS, "600000 for 10 minutes");
}

/**
 * Reads how long orval gets to stop after Ctrl-C from KILL_GRACE_ENV_VAR,
 * falling back to GENERATOR_KILL_GRACE_MS when it is unset or blank. Throws a
 * CodegenCheckError for anything that is not a whole, positive number of
 * milliseconds.
 */
export function killGraceFromEnv(env: NodeJS.ProcessEnv = process.env): number {
  return millisecondsFromEnv(env, KILL_GRACE_ENV_VAR, GENERATOR_KILL_GRACE_MS, "20000 for 20 seconds");
}

/**
 * Returns a warning naming both variables when the Ctrl-C grace period is
 * longer than orval's whole time limit (almost certainly a typo, e.g. a stray
 * zero), or undefined when the two settings are consistent. Both values are
 * still used as given; this only flags the mismatch.
 */
export function killGraceWarning(timeoutMs: number, killGraceMs: number): string | undefined {
  if (killGraceMs <= timeoutMs) return undefined;
  return (
    `Warning: ${KILL_GRACE_ENV_VAR} (${killGraceMs} ms, how long orval gets to stop after Ctrl-C) ` +
    `is longer than ${TIMEOUT_ENV_VAR} (${timeoutMs} ms, orval's whole time limit). ` +
    `This is probably a typo; check both values.`
  );
}

/**
 * Smallest API_CODEGEN_TIMEOUT_MS that looks deliberate. orval cannot finish
 * in under a second, so a smaller value is almost certainly seconds typed
 * where milliseconds were meant (e.g. 600 instead of 600000).
 */
export const MIN_SENSIBLE_TIMEOUT_MS = 1000;

/**
 * Returns a warning naming TIMEOUT_ENV_VAR when orval's time limit is below
 * MIN_SENSIBLE_TIMEOUT_MS (orval would always be reported as stalled), or
 * undefined otherwise. The value is still used as given; this only flags it.
 */
export function orvalTimeoutWarning(timeoutMs: number): string | undefined {
  if (timeoutMs >= MIN_SENSIBLE_TIMEOUT_MS) return undefined;
  return (
    `Warning: ${TIMEOUT_ENV_VAR} is ${timeoutMs} ms (under 1 second), so orval will almost certainly ` +
    `be stopped as stalled. The value is in milliseconds; if you meant ${timeoutMs} seconds, ` +
    `set ${TIMEOUT_ENV_VAR}=${timeoutMs * 1000}.`
  );
}

/**
 * The warnings to print before the check runs. When orval's time limit looks
 * like seconds typed as milliseconds, only that root cause is reported: the
 * grace-vs-time-limit warning would just be a side effect of the same typo
 * and would wrongly suggest that the Ctrl-C wait is also wrong. A Ctrl-C wait
 * that itself looks like seconds (see killGraceSecondsWarning) is its own root
 * cause and is reported alongside.
 */
export function startupWarnings(timeoutMs: number, killGraceMs: number): string[] {
  const timeoutWarning = orvalTimeoutWarning(timeoutMs);
  const graceSecondsWarning = killGraceSecondsWarning(killGraceMs);
  const warnings = [timeoutWarning, graceSecondsWarning].filter((w): w is string => w !== undefined);
  if (warnings.length > 0) return warnings;
  const graceWarning = killGraceWarning(timeoutMs, killGraceMs);
  return graceWarning ? [graceWarning] : [];
}

/**
 * Smallest API_CODEGEN_KILL_GRACE_MS that looks deliberate. orval needs more
 * than a tenth of a second to stop cleanly after Ctrl-C, so a smaller value is
 * almost certainly seconds typed where milliseconds were meant (e.g. 5 instead
 * of 5000).
 */
export const MIN_SENSIBLE_KILL_GRACE_MS = 100;

/**
 * Returns a warning naming KILL_GRACE_ENV_VAR when the Ctrl-C grace period is
 * below MIN_SENSIBLE_KILL_GRACE_MS (orval would be force-killed almost at once,
 * skipping its clean stop), or undefined otherwise. The value is still used as
 * given; this only flags it.
 */
export function killGraceSecondsWarning(killGraceMs: number): string | undefined {
  if (killGraceMs >= MIN_SENSIBLE_KILL_GRACE_MS) return undefined;
  return (
    `Warning: ${KILL_GRACE_ENV_VAR} is ${killGraceMs} ms (under ${MIN_SENSIBLE_KILL_GRACE_MS} ms), so orval will be ` +
    `force-killed almost immediately after Ctrl-C instead of stopping cleanly. The value is in milliseconds; ` +
    `if you meant ${killGraceMs} seconds, set ${KILL_GRACE_ENV_VAR}=${killGraceMs * 1000}.`
  );
}

/**
 * A tiny process that SIGKILLs the generator's process group as soon as its
 * stdin pipe closes. The only writer of that pipe is the check, so the pipe
 * closes when the check dies for any reason, including SIGKILL, which no
 * in-process handler can catch. On a normal finish the check kills the
 * watchdog first, so it never fires. It runs in its own process group so a
 * kill aimed at the check's group does not take it out before it acts.
 */
const WATCHDOG_SCRIPT = `
const pgid = Number(process.argv[1]);
const fire = () => { try { process.kill(-pgid, "SIGKILL"); } catch {} process.exit(0); };
process.stdin.on("end", fire);
process.stdin.on("close", fire);
process.stdin.on("error", fire);
process.stdin.resume();
`;

/** Starts the watchdog for generator process group `pgid`; returns a function that stands it down. */
function startOrphanWatchdog(pgid: number): () => void {
  let watchdog: ReturnType<typeof spawn>;
  try {
    watchdog = spawn(process.execPath, ["-e", WATCHDOG_SCRIPT, String(pgid)], {
      stdio: ["pipe", "ignore", "ignore"],
      detached: true,
    });
  } catch {
    return () => {};
  }
  watchdog.on("error", () => {});
  watchdog.stdin?.on("error", () => {});
  // Neither the watchdog nor its pipe should keep the check alive.
  watchdog.unref();
  (watchdog.stdin as unknown as { unref?: () => void } | null)?.unref?.();
  return () => {
    try {
      watchdog.kill("SIGKILL");
    } catch {
      // Already gone.
    }
  };
}

/**
 * Runs a code generator command, killing it after `timeoutMs`. Rejects with a
 * CodegenCheckError that says the generator stalled on timeout, or that it
 * failed (with its output) on any other error. The command runs in its own
 * process group so a timeout or an aborted `signal` stops it and anything it
 * started; the promise settles only once they have exited. A watchdog process
 * kills that group if the check itself is force-killed, so a SIGKILLed check
 * never leaves the generator writing into the workspace in the background.
 * After an abort the generator gets `killGraceMs` (default
 * GENERATOR_KILL_GRACE_MS) to exit on SIGTERM before it is SIGKILLed.
 */
export function runGeneratorCommand(
  file: string,
  args: string[],
  opts: {
    cwd: string;
    env?: NodeJS.ProcessEnv;
    timeoutMs: number;
    signal?: AbortSignal;
    /** How long after SIGTERM (on abort) before SIGKILL; defaults to GENERATOR_KILL_GRACE_MS. */
    killGraceMs?: number;
  },
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const child = spawn(file, args, {
      cwd: opts.cwd,
      env: opts.env,
      stdio: ["ignore", "pipe", "pipe"],
      detached: true,
    });
    const stopWatchdog = child.pid !== undefined ? startOrphanWatchdog(child.pid) : () => {};
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    child.stdout?.on("data", (d: Buffer) => stdout.push(d));
    child.stderr?.on("data", (d: Buffer) => stderr.push(d));
    const killGroup = (sig: NodeJS.Signals) => {
      try {
        if (child.pid !== undefined) process.kill(-child.pid, sig);
      } catch {
        // Already exited.
      }
    };
    let timedOut = false;
    const timeoutTimer = setTimeout(() => {
      timedOut = true;
      killGroup("SIGKILL");
    }, opts.timeoutMs);
    let graceTimer: NodeJS.Timeout | undefined;
    const onAbort = () => {
      killGroup("SIGTERM");
      graceTimer = setTimeout(() => killGroup("SIGKILL"), opts.killGraceMs ?? GENERATOR_KILL_GRACE_MS);
    };
    if (opts.signal?.aborted) onAbort();
    else opts.signal?.addEventListener("abort", onAbort, { once: true });
    const settle = () => {
      stopWatchdog();
      clearTimeout(timeoutTimer);
      if (graceTimer) clearTimeout(graceTimer);
      opts.signal?.removeEventListener("abort", onAbort);
    };
    child.on("error", (err) => {
      settle();
      reject(new CodegenCheckError(`orval failed to start:\n${err.message}`));
    });
    child.on("close", (code, sig) => {
      settle();
      if (code === 0 && !timedOut) return resolve();
      const output = [Buffer.concat(stdout).toString(), Buffer.concat(stderr).toString()]
        .filter((t) => t.trim())
        .join("\n");
      if (timedOut) {
        return reject(
          new CodegenCheckError(
            `orval stalled: it did not finish within ${opts.timeoutMs / 1000}s and was stopped.\n` +
              "Check lib/api-spec/orval.config.ts for anything that waits on the network or on input." +
              (output ? `\nOutput before it was stopped:\n${output}` : ""),
          ),
        );
      }
      const how = sig ? `killed by ${sig}` : `exit code ${code}`;
      reject(new CodegenCheckError(`orval failed to generate the API client (${how}):\n${output}`));
    });
  });
}

/**
 * Runs orval from lib/api-spec, writing into `outputRoot` via ORVAL_OUTPUT_ROOT.
 * orval's own bin is invoked (not `pnpm exec`) so that on timeout the kill
 * reaches orval itself instead of leaving it running behind a killed pnpm.
 */
export function orvalGenerator(timeoutMs = ORVAL_TIMEOUT_MS, killGraceMs = GENERATOR_KILL_GRACE_MS): Generator {
  return async (root, outputRoot, signal) => {
    const cwd = path.join(root, "lib/api-spec");
    const bin = path.join(cwd, "node_modules/.bin/orval");
    if (!fs.existsSync(bin)) {
      throw new CodegenCheckError(`orval is not installed at ${path.relative(root, bin)}; run \`pnpm install\` first.`);
    }
    await runGeneratorCommand(bin, ["--config", "./orval.config.ts"], {
      cwd,
      env: { ...process.env, ORVAL_OUTPUT_ROOT: outputRoot },
      timeoutMs,
      signal,
      killGraceMs,
    });
  };
}

/** Explains which touched files were put back (or could not be). */
function restoreReport(touched: string[], failures: string[]): string {
  const note =
    failures.length === 0
      ? "These files have been put back to how they were before the check ran:\n"
      : "Some files could not be put back automatically; review them with `git status` / `git diff`:\n" +
        failures.map((f) => `  ! ${f}`).join("\n") +
        "\nFiles touched:\n";
  return note + touched.map((f) => `  - ${f}`).join("\n");
}

export const runOrval: Generator = orvalGenerator();

/**
 * Generates into a scratch dir (never the workspace), compares it with the
 * committed code and cleans up. Throws CodegenCheckError when generation fails
 * or produces nothing, and CodegenInterruptedError when `opts.signal` aborts
 * during generation (after putting the workspace back).
 *
 * If files in the workspace change while orval runs, orval is run a second
 * time (into a fresh scratch dir) so unrelated edits made by other tools during
 * the first run are not blamed on orval; see attributeToOrval.
 */
export async function checkApiCodegen(root: string, opts: CheckOptions = {}): Promise<CodegenReport> {
  const generate = opts.generate ?? runOrval;
  const generatedDirs = opts.generatedDirs ?? GENERATED_DIRS;
  const supportFiles = opts.supportFiles ?? SUPPORT_FILES;
  const signal = opts.signal ?? new AbortController().signal;
  const scratchDirs: string[] = [];

  /** Generates into a new scratch dir; returns it, workspace snapshots around the run and the changes between them. */
  const generateOnce = async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "api-codegen-check-"));
    scratchDirs.push(tmp);
    for (const rel of supportFiles) {
      fs.mkdirSync(path.dirname(path.join(tmp, rel)), { recursive: true });
      fs.copyFileSync(path.join(root, rel), path.join(tmp, rel));
    }
    const before = snapshotWorkspace(root);
    const skippedBefore = snapshotSkippedSources(root);
    // If orval crashes (or is stopped) partway it may already have written into
    // the workspace, so hold the failure until the workspace has been diffed and
    // restored.
    let generateError: unknown;
    if (!signal.aborted) {
      try {
        await generate(root, tmp, signal);
      } catch (err) {
        generateError = err;
      }
    }
    // An output whose path ignores ORVAL_OUTPUT_ROOT (e.g. built from __dirname)
    // writes straight into the workspace: committed files get overwritten and the
    // scratch dir never sees the output, so findUnknownOutputs cannot catch it.
    // Such a path may also land in a folder the full snapshot skips (dist, tmp,
    // .cache, ...), which only the narrower source-file listing sees.
    const after = snapshotWorkspace(root);
    const skippedAfter = snapshotSkippedSources(root);
    const touched = [...diffSnapshots(before, after), ...diffSkippedSources(skippedBefore, skippedAfter)];
    return { tmp, before, after, skippedBefore, skippedAfter, touched, generateError };
  };

  /** Undoes the given changes (relative to before the first run); returns lines for files that could not be put back. */
  const putBack = (
    first: Awaited<ReturnType<typeof generateOnce>>,
    last: Awaited<ReturnType<typeof generateOnce>>,
    changes: string[],
  ) => {
    const files = new Set(changes.map(changedFile));
    return [
      ...restoreSnapshot(root, first.before, last.after, files),
      ...removeSkippedStrays(root, first.skippedBefore, last.skippedAfter, files),
    ];
  };

  /** Stopped by Ctrl-C / SIGTERM / SIGHUP: reports what was put back. */
  const interrupted = (changes: string[], failures: string[]) => {
    const sig = String(signal.reason ?? "interrupt");
    return new CodegenInterruptedError(
      sig,
      `The API codegen check was stopped (${sig}) while orval was running.\n` +
        (changes.length === 0 ? "Nothing in the workspace had been changed." : restoreReport(changes, failures)),
    );
  };

  try {
    const first = await generateOnce();
    // Interrupted during the first run: everything that run changed is put back.
    if (signal.aborted) throw interrupted(first.touched, putBack(first, first, first.touched));
    let { tmp, touched, after, skippedAfter, generateError } = first;
    // A failed or stalled run is not repeated (a stall would cost another full
    // timeout), so every change it made is put down to orval.
    const rerun = touched.length > 0 && generateError === undefined;
    if (rerun) {
      const second = await generateOnce();
      touched = attributeToOrval(touched, second.touched, orvalOwnedDirs(generatedDirs));
      if (signal.aborted) throw interrupted(touched, putBack(first, second, touched));
      ({ tmp, after, skippedAfter } = second);
      generateError = second.generateError;
    }
    if (touched.length > 0) {
      // Only orval's changes are undone; edits other tools made meanwhile are kept.
      const orvalFiles = new Set(touched.map(changedFile));
      const failures = [
        ...restoreSnapshot(root, first.before, after, orvalFiles),
        ...removeSkippedStrays(root, first.skippedBefore, skippedAfter, orvalFiles),
      ];
      const failureNote =
        generateError === undefined
          ? ""
          : `orval also failed partway through generating:\n${(generateError as Error)?.message ?? String(generateError)}\n\n`;
      throw new CodegenCheckError(
        failureNote +
          "orval wrote into the real workspace instead of the scratch folder, so it overwrote or added files there.\n" +
          "Every output path in lib/api-spec/orval.config.ts must be built from `root` (the ORVAL_OUTPUT_ROOT override),\n" +
          "not from __dirname or a fixed path. " +
          restoreReport(touched, failures) +
          (rerun
            ? "\n(These files changed on two separate orval runs or sit in orval's own output folders. If another tool, such as a\n" +
              "formatter or watcher, keeps editing them, stop it and run the check again.)"
            : ""),
      );
    }
    if (generateError !== undefined) throw generateError;
    const unknown = findUnknownOutputs(tmp, generatedDirs, supportFiles);
    if (unknown.length > 0) {
      throw new CodegenCheckError(
        "orval wrote files outside the generated folders this check compares, so they could drift unnoticed.\n" +
          "Add the new output folder from lib/api-spec/orval.config.ts to GENERATED_DIRS in scripts/src/api-codegen.ts:\n" +
          unknown.map((f) => `  - ${f}`).join("\n"),
      );
    }
    return { problems: [...compareGenerated(root, tmp, generatedDirs), ...compareBarrels(root, tmp, generatedDirs)] };
  } finally {
    for (const dir of scratchDirs) fs.rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * What a repeated interrupt prints, `elapsedMs` after the first one. orval is
 * force-stopped `graceMs` after the first signal, so until then this says how
 * many whole seconds (at least 1) remain; once that has passed, restoring the
 * workspace takes only a moment, so it never counts down to 0s or below.
 */
export function stillRestoringMessage(elapsedMs: number, graceMs = GENERATOR_KILL_GRACE_MS): string {
  const left = Math.ceil((graceMs - elapsedMs) / 1000);
  return left > 0
    ? `Still putting the workspace back, please wait up to ${left}s more...`
    : "Still putting the workspace back, please wait a moment more...";
}

export interface RunCheckOptions {
  /**
   * How long orval gets to exit after an interrupt before it is force-stopped
   * (default GENERATOR_KILL_GRACE_MS). The repeat-press wait message counts
   * down this value; a custom `generate` should force-stop after the same
   * period (e.g. pass it to orvalGenerator or runGeneratorCommand). Tests use
   * a short value so they need not wait 5s.
   */
  killGraceMs?: number;
}

/** Signals that stop the check; exit codes follow the shell's 128 + signal number. */
// SIGHUP is sent when the terminal running the check is closed.
export const INTERRUPT_EXIT_CODES: Readonly<Record<string, number>> = { SIGHUP: 129, SIGINT: 130, SIGTERM: 143 };

/**
 * Runs the check the way check-api-codegen.ts does: prints the outcome and
 * returns the process exit code. While it runs, SIGINT/SIGTERM/SIGHUP abort
 * generation instead of killing the process, so the workspace is always put
 * back (and what was restored is listed) before exiting non-zero.
 *
 * `killGraceMs` should match the grace period the generator was given (see
 * orvalGenerator); it is only used to tell an impatient user how long to wait.
 */
export async function runApiCodegenCheck(
  root: string,
  opts: Omit<CheckOptions, "signal"> & RunCheckOptions = {},
): Promise<number> {
  const { killGraceMs = GENERATOR_KILL_GRACE_MS, ...checkOpts } = opts;
  // Without a custom generator, orval is force-stopped after the same grace
  // period the wait message counts down.
  if (!checkOpts.generate) checkOpts.generate = orvalGenerator(ORVAL_TIMEOUT_MS, killGraceMs);
  const controller = new AbortController();
  let toldToWait = false;
  let abortedAt = 0;
  // True while checkApiCodegen may be running orval or putting the workspace
  // back; once it has returned, a signal only stops the check.
  let generating = true;
  const onSignal = (sig: NodeJS.Signals) => {
    if (controller.signal.aborted) {
      // Keep ignoring repeats (dying now could leave the workspace half
      // restored), but say once that the press was seen so nobody force-kills.
      if (!toldToWait) {
        toldToWait = true;
        if (!generating) {
          // Generation had already finished: nothing is being put back.
          console.error("Still stopping the check, please wait a moment...");
          return;
        }
        console.error(stillRestoringMessage(Date.now() - abortedAt, killGraceMs));
      }
      return;
    }
    console.error(
      generating
        ? `\nReceived ${sig}: stopping orval and putting the workspace back...`
        : `\nReceived ${sig}: stopping the check...`,
    );
    abortedAt = Date.now();
    controller.abort(sig);
  };
  const signals = Object.keys(INTERRUPT_EXIT_CODES) as NodeJS.Signals[];
  for (const s of signals) process.on(s, onSignal);
  // Signals are only handled between event-loop turns, and the work after
  // generation (snapshots, put-back, comparison) is synchronous. Let the loop
  // turn twice so a Ctrl-C pressed during that stretch reaches onSignal while
  // it is still installed, instead of being dropped (or killing the process)
  // on exit. Returns the stop exit code if the check was asked to stop.
  const lateStopCode = async (): Promise<number | undefined> => {
    await new Promise<void>((resolve) => setImmediate(() => setImmediate(resolve)));
    if (!controller.signal.aborted) return undefined;
    return INTERRUPT_EXIT_CODES[String(controller.signal.reason)] ?? 1;
  };
  try {
    let problems: string[];
    try {
      ({ problems } = await checkApiCodegen(root, { ...checkOpts, signal: controller.signal }));
    } catch (err) {
      generating = false;
      if (err instanceof CodegenInterruptedError) {
        console.error(err.message);
        return INTERRUPT_EXIT_CODES[err.signalName] ?? 1;
      }
      if (err instanceof CodegenCheckError) {
        // The failure is reported either way; a Ctrl-C pressed while it was
        // being worked out (snapshots and put-back are synchronous) still
        // decides the exit code, just as on the success path.
        console.error(err.message);
        const late = await lateStopCode();
        if (late !== undefined) {
          console.error(`The API codegen check was stopped (${String(controller.signal.reason)}).`);
          return late;
        }
        return 1;
      }
      // An unexpected error (not a check failure): still show it in full, but
      // a Ctrl-C pressed while it was being worked out decides the exit code.
      const late = await lateStopCode();
      if (late !== undefined) {
        console.error(err instanceof Error ? (err.stack ?? err.message) : String(err));
        console.error(`The API codegen check was stopped (${String(controller.signal.reason)}).`);
        return late;
      }
      throw err;
    }
    generating = false;
    if (problems.length > 0) {
      // Reported even when a stop signal arrived after generation: the
      // comparison had already finished, so the out-of-date code is real.
      console.error("The generated API client does not match lib/api-spec/openapi.yaml:");
      for (const p of problems) console.error(`  - ${p}`);
      console.error("\nRun `pnpm --filter @workspace/api-spec run codegen` and commit the result.");
    }
    // A signal that arrived after generation finished: the workspace was never
    // at risk, but the run was still asked to stop.
    const late = await lateStopCode();
    if (late !== undefined) {
      console.error(
        `The API codegen check was stopped (${String(controller.signal.reason)}); the workspace was not changed.`,
      );
      return late;
    }
    if (problems.length > 0) return 1;
    console.log("Generated API client matches lib/api-spec/openapi.yaml.");
    return 0;
  } finally {
    for (const s of signals) process.off(s, onSignal);
  }
}

/**
 * Everything check-api-codegen.ts does: reads orval's time limit
 * (TIMEOUT_ENV_VAR) and Ctrl-C grace period (KILL_GRACE_ENV_VAR) from `env`,
 * runs orval with both and tells runApiCodegenCheck the same grace period, so
 * the wait message matches how long orval really gets. Warns about a time limit or grace
 * period that looks mistyped (see startupWarnings). Returns the exit code;
 * an invalid variable is reported and returns 1.
 */
export async function runApiCodegenCheckFromEnv(root: string, env: NodeJS.ProcessEnv = process.env): Promise<number> {
  let timeoutMs: number;
  let killGraceMs: number;
  try {
    timeoutMs = orvalTimeoutFromEnv(env);
    killGraceMs = killGraceFromEnv(env);
  } catch (err) {
    if (err instanceof CodegenCheckError) {
      console.error(err.message);
      return 1;
    }
    throw err;
  }
  for (const warning of startupWarnings(timeoutMs, killGraceMs)) console.warn(warning);
  return runApiCodegenCheck(root, { generate: orvalGenerator(timeoutMs, killGraceMs), killGraceMs });
}
