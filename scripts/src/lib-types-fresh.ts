/**
 * Logic behind check-lib-types-fresh.ts, split out so it can be tested against
 * fixture workspaces (see lib-types-fresh.test.ts).
 *
 * Every function takes the workspace root explicitly and nothing here exits
 * the process. The typecheck runner is injectable so tests can simulate an
 * app typecheck that rebuilds lib types (fresh) or reads old ones (stale).
 *
 * Two apps are checked: the API server (lib/db, lib/api-zod) and the FO
 * Training web app (lib/api-client-react).
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { CommandStalledError, runCommand } from "./run-command";

export class LibTypesCheckError extends Error {}

/** Workspace dirs copied into the scratch workspace. */
export const COPIED_DIRS = [
  "lib/db",
  "lib/api-zod",
  "lib/api-client-react",
  "artifacts/api-server",
  "artifacts/fo-training",
];

export const SERVER_DIR = "artifacts/api-server";
export const WEB_DIR = "artifacts/fo-training";

// Symbols the apps use today. Each is removed from the copy of its lib.
export const DB_FILE = "lib/db/src/schema/users.ts";
export const DB_LINE = /^\s*lastSignInAt:.*$/m;
export const DB_SYMBOL = "lastSignInAt";
export const ZOD_DIR = "lib/api-zod/src/generated";
export const ZOD_SYMBOL = "HealthCheckResponse";
export const CLIENT_DIR = "lib/api-client-react/src/generated";
export const CLIENT_SYMBOL = "useHealthCheck";

/** An app whose typecheck must fail once the lib symbols it uses are removed. */
export interface AppTarget {
  label: string;
  dir: string;
  symbols: string[];
  rebuildHint: string;
}

export const SERVER_TARGET: AppTarget = {
  label: "Server",
  dir: SERVER_DIR,
  symbols: [DB_SYMBOL, ZOD_SYMBOL],
  rebuildHint:
    "  The api-server typecheck script must rebuild the referenced libs first\n" +
    "  (e.g. `tsc --build ../../lib/db ../../lib/api-zod && tsc -p tsconfig.json --noEmit`).",
};

export const WEB_TARGET: AppTarget = {
  label: "FO Training",
  dir: WEB_DIR,
  symbols: [CLIENT_SYMBOL],
  rebuildHint:
    "  The fo-training typecheck script must rebuild lib/api-client-react first\n" +
    "  (e.g. `tsc --build ../../lib/api-client-react && tsc -p tsconfig.json --noEmit`).",
};

export const TARGETS: AppTarget[] = [SERVER_TARGET, WEB_TARGET];

export interface TypecheckResult {
  ok: boolean;
  output: string;
}

/** Runs the typecheck of the app in `appDir` of the workspace at `root`. */
export type TypecheckRunner = (appDir: string, root: string) => TypecheckResult;

/** Progress messages, so the CLI can show each step. */
export type Logger = (msg: string) => void;

function copyDir(from: string, to: string, skip: Set<string>) {
  fs.mkdirSync(to, { recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    if (skip.has(entry.name)) continue;
    const src = path.join(from, entry.name);
    const dst = path.join(to, entry.name);
    if (entry.isDirectory()) copyDir(src, dst, new Set());
    else if (entry.isFile()) fs.copyFileSync(src, dst);
  }
}

// Link every installed package of a node_modules dir into the copy, except the
// @workspace scope, which is pointed at the copied libs instead.
function linkNodeModules(root: string, pkgDir: string, tmp: string) {
  const realNm = path.join(root, pkgDir, "node_modules");
  const nm = path.join(tmp, pkgDir, "node_modules");
  fs.mkdirSync(nm, { recursive: true });
  if (!fs.existsSync(realNm)) return;
  for (const name of fs.readdirSync(realNm)) {
    if (name === "@workspace") continue;
    fs.symlinkSync(path.join(realNm, name), path.join(nm, name));
  }
  const ws = path.join(realNm, "@workspace");
  if (fs.existsSync(ws)) {
    fs.mkdirSync(path.join(nm, "@workspace"));
    for (const name of fs.readdirSync(ws)) {
      const target = path.relative(root, fs.realpathSync(path.join(ws, name)));
      fs.symlinkSync(path.join(tmp, target), path.join(nm, "@workspace", name));
    }
  }
}

/** Copies the libs, the apps and the shared tsconfig into `tmp`. */
export function prepareCopy(root: string, tmp: string): void {
  fs.copyFileSync(path.join(root, "tsconfig.base.json"), path.join(tmp, "tsconfig.base.json"));
  if (fs.existsSync(path.join(root, "node_modules"))) {
    fs.symlinkSync(path.join(root, "node_modules"), path.join(tmp, "node_modules"));
  }
  for (const dir of COPIED_DIRS) copyDir(path.join(root, dir), path.join(tmp, dir), new Set(["node_modules"]));
  for (const dir of COPIED_DIRS) linkNodeModules(root, dir, tmp);
}

function findExportFile(dir: string, re: RegExp): string | undefined {
  return fs
    .readdirSync(dir, { recursive: true, encoding: "utf8" })
    .map((f) => path.join(dir, f))
    .find((f) => f.endsWith(".ts") && fs.statSync(f).isFile() && re.test(fs.readFileSync(f, "utf8")));
}

/** Removes the db column, the api-zod export and the api-client-react export from the copy at `tmp`. */
export function removeSymbols(tmp: string): void {
  const dbFile = path.join(tmp, DB_FILE);
  const dbSrc = fs.readFileSync(dbFile, "utf8");
  if (!DB_LINE.test(dbSrc)) {
    throw new LibTypesCheckError(`${DB_FILE} no longer has "${DB_SYMBOL}"; update this check to use another column.`);
  }
  fs.writeFileSync(dbFile, dbSrc.replace(DB_LINE, ""));

  const zodDir = path.join(tmp, ZOD_DIR);
  const zodFile = fs
    .readdirSync(zodDir, { recursive: true, encoding: "utf8" })
    .map((f) => path.join(zodDir, f))
    .find(
      (f) => f.endsWith(".ts") && fs.statSync(f).isFile() && fs.readFileSync(f, "utf8").includes(`export const ${ZOD_SYMBOL} `),
    );
  if (!zodFile) {
    throw new LibTypesCheckError(`No "export const ${ZOD_SYMBOL}" in lib/api-zod; update this check to use another export.`);
  }
  const zodSrc = fs.readFileSync(zodFile, "utf8");
  fs.writeFileSync(zodFile, zodSrc.replace(`export const ${ZOD_SYMBOL} `, `const ${ZOD_SYMBOL}_removed `));

  // The hook is a function with overloads; un-export and rename every one.
  const clientRe = new RegExp(`export (function|const) ${CLIENT_SYMBOL}\\b`, "g");
  const clientFile = findExportFile(path.join(tmp, CLIENT_DIR), new RegExp(clientRe.source));
  if (!clientFile) {
    throw new LibTypesCheckError(`No "export function ${CLIENT_SYMBOL}" in lib/api-client-react; update this check to use another export.`);
  }
  const clientSrc = fs.readFileSync(clientFile, "utf8");
  fs.writeFileSync(clientFile, clientSrc.replace(clientRe, `$1 ${CLIENT_SYMBOL}_removed`));
}

/**
 * Judges the two typecheck runs of `target` (the server by default). Throws
 * LibTypesCheckError unless the unchanged copy passed and the changed copy
 * failed naming every removed symbol the app uses.
 */
export function evaluateRuns(before: TypecheckResult, after: TypecheckResult, target: AppTarget = SERVER_TARGET): void {
  if (!before.ok) {
    throw new LibTypesCheckError(`${target.label} typecheck fails before any change, fix that first:\n${before.output}`);
  }
  if (after.ok) {
    throw new LibTypesCheckError(
      `${target.label} typecheck still passed after the libs changed: it read stale lib/*/dist types.\n` + target.rebuildHint,
    );
  }
  const missing = target.symbols.filter((s) => !after.output.includes(s));
  if (missing.length) {
    throw new LibTypesCheckError(
      `${target.label} typecheck failed, but not for the removed symbol(s) ${missing.join(", ")}:\n${after.output}`,
    );
  }
}

/**
 * Time limit for one app typecheck. A cold `tsc --build` of the libs plus the
 * app takes well under a minute; this only trips when tsc (or a tool the
 * script runs) is stuck.
 */
export const TYPECHECK_TIMEOUT_MS = 10 * 60_000;

/**
 * Runs an app package's own `typecheck` script with the workspace's bin dir on
 * PATH. Throws LibTypesCheckError saying the typecheck stalled when it does not
 * finish within `timeoutMs` (a stall is never mistaken for an expected failure).
 */
export const runAppTypecheck =
  (binRoot: string, timeoutMs = TYPECHECK_TIMEOUT_MS): TypecheckRunner =>
  (appDir, root) => {
    const pkg = JSON.parse(fs.readFileSync(path.join(appDir, "package.json"), "utf8"));
    const script: string | undefined = pkg.scripts?.typecheck;
    const rel = path.relative(root, appDir);
    if (!script) throw new LibTypesCheckError(`${rel}/package.json has no typecheck script`);
    try {
      const r = runCommand(script, [], {
        cwd: appDir,
        shell: true,
        timeoutMs,
        label: `The ${rel} typecheck`,
        env: { ...process.env, PATH: `${path.join(binRoot, "node_modules/.bin")}:${process.env.PATH}` },
      });
      return { ok: r.ok, output: r.ok ? r.stdout : `${r.stdout}${r.stderr}` };
    } catch (err) {
      if (err instanceof CommandStalledError) {
        throw new LibTypesCheckError(`${err.message}\nRun \`${script}\` in ${rel} to see what it is waiting on.`);
      }
      throw err;
    }
  };

/**
 * Full check in a scratch copy of the workspace at `root`. Returns normally
 * when every app's typecheck rebuilds lib types; throws LibTypesCheckError
 * otherwise. The real workspace is never modified.
 */
export function checkLibTypesFresh(
  root: string,
  opts: { typecheck?: TypecheckRunner; log?: Logger } = {},
): void {
  const typecheck = opts.typecheck ?? runAppTypecheck(root);
  const log = opts.log ?? (() => {});
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lib-types-check-"));
  try {
    prepareCopy(root, tmp);
    const n = TARGETS.length * 2;
    let step = 0;

    const before = new Map<AppTarget, TypecheckResult>();
    for (const target of TARGETS) {
      log(`${++step}/${n} ${target.label} typecheck on an unchanged copy…`);
      const result = typecheck(path.join(tmp, target.dir), tmp);
      if (!result.ok) {
        throw new LibTypesCheckError(`${target.label} typecheck fails before any change, fix that first:\n${result.output}`);
      }
      before.set(target, result);
      log("    passes.");
    }

    removeSymbols(tmp);

    for (const target of TARGETS) {
      log(`${++step}/${n} ${target.label} typecheck after removing ${target.symbols.map((s) => `"${s}"`).join(", ")}…`);
      const after = typecheck(path.join(tmp, target.dir), tmp);
      evaluateRuns(before.get(target)!, after, target);
      log("    fails as expected, naming the removed symbol(s).");
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}
