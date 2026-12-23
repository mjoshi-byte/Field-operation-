import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";
import {
  CLIENT_DIR,
  CLIENT_SYMBOL,
  DB_FILE,
  DB_SYMBOL,
  LibTypesCheckError,
  ZOD_DIR,
  WEB_TARGET,
  ZOD_SYMBOL,
  checkLibTypesFresh,
  evaluateRuns,
  runAppTypecheck,
  type TypecheckRunner,
} from "./lib-types-fresh";

// ---- Fixture helpers --------------------------------------------------------

const tmpRoots: string[] = [];
after(() => tmpRoots.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));

const USERS_SRC = `export const users = table({\n  id: serial(),\n  ${DB_SYMBOL}: timestamp(),\n});\n`;
const ZOD_SRC = `export const ${ZOD_SYMBOL} = z.object({});\nexport const Other = 1;\n`;
// Overloaded hook, like the generated react-query hooks.
const CLIENT_SRC =
  `export function ${CLIENT_SYMBOL}(): void;\nexport function ${CLIENT_SYMBOL}(o?: unknown): void {}\n` +
  `export function ${CLIENT_SYMBOL}Extra() {}\nexport const getOther = 1;\n`;

/** Writes a minimal fake workspace (libs, server, dist output) and returns its root. */
function makeWorkspace(opts: { usersSrc?: string; zodSrc?: string; clientSrc?: string } = {}): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "lib-types-test-"));
  tmpRoots.push(root);
  const write = (rel: string, content: string) => {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), content);
  };
  write("tsconfig.base.json", "{}");
  write(DB_FILE, opts.usersSrc ?? USERS_SRC);
  write("lib/db/dist/schema/users.d.ts", `export declare const users: { ${DB_SYMBOL}: Date };\n`);
  write(`${ZOD_DIR}/api.ts`, opts.zodSrc ?? ZOD_SRC);
  write("lib/api-zod/dist/generated/api.d.ts", `export declare const ${ZOD_SYMBOL}: unknown;\n`);
  write("artifacts/api-server/package.json", JSON.stringify({ scripts: { typecheck: "tsc" } }));
  write("artifacts/api-server/src/index.ts", `use(${DB_SYMBOL}, ${ZOD_SYMBOL});\n`);
  // Installed deps: a third-party package and @workspace links to the real libs.
  write("artifacts/api-server/node_modules/zod/index.js", "");
  fs.mkdirSync(path.join(root, "artifacts/api-server/node_modules/@workspace"), { recursive: true });
  fs.symlinkSync(path.join(root, "lib/db"), path.join(root, "artifacts/api-server/node_modules/@workspace/db"));
  fs.symlinkSync(path.join(root, "lib/api-zod"), path.join(root, "artifacts/api-server/node_modules/@workspace/api-zod"));
  // FO Training web app and the api-client-react lib it uses.
  write(`${CLIENT_DIR}/api.ts`, opts.clientSrc ?? CLIENT_SRC);
  write("lib/api-client-react/dist/generated/api.d.ts", `export declare function ${CLIENT_SYMBOL}(): void;\n`);
  write("artifacts/fo-training/package.json", JSON.stringify({ scripts: { typecheck: "tsc" } }));
  write("artifacts/fo-training/src/shell.tsx", `${CLIENT_SYMBOL}();\n`);
  write("artifacts/fo-training/node_modules/react/index.js", "");
  fs.mkdirSync(path.join(root, "artifacts/fo-training/node_modules/@workspace"), { recursive: true });
  fs.symlinkSync(
    path.join(root, "lib/api-client-react"),
    path.join(root, "artifacts/fo-training/node_modules/@workspace/api-client-react"),
  );
  return root;
}

type Mode = "fresh" | "stale";

/**
 * Fake app typecheck that reports each symbol the app uses but its libs no
 * longer export. `fresh` reads lib source (as if libs were rebuilt); stale
 * reads the old dist output, like the regression this check guards. Pass a
 * single mode for both apps or one per app.
 */
function fakeTypecheck(mode: Mode | { server: Mode; web: Mode }, calls: string[] = []): TypecheckRunner {
  const modes = typeof mode === "string" ? { server: mode, web: mode } : mode;
  return (appDir, tmpRoot) => {
    calls.push(appDir);
    assert.ok(appDir.startsWith(tmpRoot), "typecheck must run on the scratch copy");
    const libs = (rel: string) => {
      // Resolve through the app's @workspace links, as tsc would.
      const p = path.join(appDir, "node_modules/@workspace", rel);
      return fs.readFileSync(p, "utf8");
    };
    const errors: string[] = [];
    if (path.basename(appDir) === "fo-training") {
      const client =
        modes.web === "fresh" ? libs("api-client-react/src/generated/api.ts") : libs("api-client-react/dist/generated/api.d.ts");
      if (!new RegExp(`export (declare )?function ${CLIENT_SYMBOL}\\b`).test(client)) {
        errors.push(`error TS2305: Module has no exported member '${CLIENT_SYMBOL}'`);
      }
    } else {
      const fresh = modes.server === "fresh";
      const db = fresh ? libs("db/src/schema/users.ts") : libs("db/dist/schema/users.d.ts");
      const zod = fresh ? libs("api-zod/src/generated/api.ts") : libs("api-zod/dist/generated/api.d.ts");
      if (!db.includes(`${DB_SYMBOL}:`)) errors.push(`error TS2339: Property '${DB_SYMBOL}' does not exist`);
      if (!new RegExp(`export (declare )?const ${ZOD_SYMBOL}\\b`).test(zod)) {
        errors.push(`error TS2305: Module has no exported member '${ZOD_SYMBOL}'`);
      }
    }
    return { ok: errors.length === 0, output: errors.join("\n") };
  };
}

// ---- End-to-end against fixture workspaces ---------------------------------

describe("checkLibTypesFresh", () => {
  it("passes when both app typechecks rebuild lib types (fresh)", () => {
    const root = makeWorkspace();
    const calls: string[] = [];
    checkLibTypesFresh(root, { typecheck: fakeTypecheck("fresh", calls) });
    assert.deepEqual(
      calls.map((c) => path.basename(c)),
      ["api-server", "fo-training", "api-server", "fo-training"],
    );
    // The real workspace is untouched.
    assert.equal(fs.readFileSync(path.join(root, DB_FILE), "utf8"), USERS_SRC);
    assert.equal(fs.readFileSync(path.join(root, ZOD_DIR, "api.ts"), "utf8"), ZOD_SRC);
    assert.equal(fs.readFileSync(path.join(root, CLIENT_DIR, "api.ts"), "utf8"), CLIENT_SRC);
    // The scratch copy is cleaned up.
    assert.equal(fs.existsSync(calls[0]), false);
  });

  it("fails when the server typecheck reads stale dist types", () => {
    const root = makeWorkspace();
    assert.throws(() => checkLibTypesFresh(root, { typecheck: fakeTypecheck("stale") }), (err) => {
      assert.ok(err instanceof LibTypesCheckError);
      assert.match(err.message, /read stale lib\/\*\/dist types/);
      return true;
    });
  });

  it("fails when only the FO Training typecheck reads stale dist types", () => {
    const root = makeWorkspace();
    assert.throws(
      () => checkLibTypesFresh(root, { typecheck: fakeTypecheck({ server: "fresh", web: "stale" }) }),
      (err) => {
        assert.ok(err instanceof LibTypesCheckError);
        assert.match(err.message, /^FO Training typecheck still passed[\s\S]*read stale lib\/\*\/dist types/);
        assert.match(err.message, /rebuild lib\/api-client-react first/);
        return true;
      },
    );
  });

  it("fails when only the server typecheck reads stale dist types", () => {
    const root = makeWorkspace();
    assert.throws(
      () => checkLibTypesFresh(root, { typecheck: fakeTypecheck({ server: "stale", web: "fresh" }) }),
      /^Error: Server typecheck still passed/,
    );
  });

  it("fails when the FO Training typecheck fails before any change", () => {
    const root = makeWorkspace();
    const webBroken: TypecheckRunner = (appDir, tmp) =>
      path.basename(appDir) === "fo-training" ? { ok: false, output: "error TS2322: web" } : fakeTypecheck("fresh")(appDir, tmp);
    assert.throws(() => checkLibTypesFresh(root, { typecheck: webBroken }), /^Error: FO Training typecheck fails before any change[\s\S]*TS2322/);
  });

  it("fails when the unchanged copy already fails to typecheck", () => {
    const root = makeWorkspace();
    const broken: TypecheckRunner = () => ({ ok: false, output: "error TS1005: ';' expected" });
    assert.throws(() => checkLibTypesFresh(root, { typecheck: broken }), /fails before any change[\s\S]*TS1005/);
  });

  it("fails when the db column it removes no longer exists", () => {
    const root = makeWorkspace({ usersSrc: "export const users = table({ id: serial() });\n" });
    assert.throws(
      () => checkLibTypesFresh(root, { typecheck: () => ({ ok: true, output: "" }) }),
      new RegExp(`no longer has "${DB_SYMBOL}"`),
    );
  });

  it("fails when the api-zod export it removes no longer exists", () => {
    const root = makeWorkspace({ zodSrc: "export const Other = 1;\n" });
    assert.throws(
      () => checkLibTypesFresh(root, { typecheck: () => ({ ok: true, output: "" }) }),
      new RegExp(`No "export const ${ZOD_SYMBOL}"`),
    );
  });

  it("fails when the api-client-react export it removes no longer exists", () => {
    const root = makeWorkspace({ clientSrc: "export const getOther = 1;\n" });
    assert.throws(
      () => checkLibTypesFresh(root, { typecheck: () => ({ ok: true, output: "" }) }),
      new RegExp(`No "export function ${CLIENT_SYMBOL}"`),
    );
  });

  it("removes exactly the three symbols in the copy before the second runs", () => {
    const root = makeWorkspace();
    const seen: string[] = [];
    const spy: TypecheckRunner = (appDir, tmp) => {
      seen.push(
        fs.readFileSync(path.join(tmp, DB_FILE), "utf8") +
          fs.readFileSync(path.join(tmp, ZOD_DIR, "api.ts"), "utf8") +
          fs.readFileSync(path.join(tmp, CLIENT_DIR, "api.ts"), "utf8"),
      );
      return fakeTypecheck("fresh")(appDir, tmp);
    };
    checkLibTypesFresh(root, { typecheck: spy });
    assert.equal(seen.length, 4);
    assert.ok(seen[0].includes(`${DB_SYMBOL}:`) && seen[0].includes(`export const ${ZOD_SYMBOL} `));
    assert.ok(seen[0].includes(`export function ${CLIENT_SYMBOL}(`));
    for (const after of seen.slice(2)) {
      assert.ok(!after.includes(`${DB_SYMBOL}:`));
      assert.ok(!after.includes(`export const ${ZOD_SYMBOL} `));
      // Every overload is un-exported, consistently renamed; similar names stay.
      assert.ok(!new RegExp(`export function ${CLIENT_SYMBOL}\\b`).test(after));
      assert.equal(after.split(`function ${CLIENT_SYMBOL}_removed(`).length - 1, 2);
      assert.ok(after.includes(`export function ${CLIENT_SYMBOL}Extra()`));
      assert.ok(after.includes("export const Other = 1;") && after.includes("export const getOther = 1;"));
    }
  });
});

describe("evaluateRuns", () => {
  const ok = { ok: true, output: "" };

  it("accepts a second run that fails naming both removed symbols", () => {
    assert.doesNotThrow(() => evaluateRuns(ok, { ok: false, output: `${DB_SYMBOL} ... ${ZOD_SYMBOL}` }));
  });

  it("rejects a second run that fails for an unrelated reason", () => {
    assert.throws(
      () => evaluateRuns(ok, { ok: false, output: "error TS2307: Cannot find module 'x'" }),
      new RegExp(`not for the removed symbol\\(s\\) ${DB_SYMBOL}, ${ZOD_SYMBOL}`),
    );
  });

  it("rejects a second run that names only one removed symbol", () => {
    assert.throws(
      () => evaluateRuns(ok, { ok: false, output: `Property '${DB_SYMBOL}' does not exist` }),
      (err) => err instanceof LibTypesCheckError && err.message.includes(ZOD_SYMBOL) && !err.message.includes(`${DB_SYMBOL},`),
    );
  });

  it("rejects a second run that passes (stale types)", () => {
    assert.throws(() => evaluateRuns(ok, ok), /stale/);
  });

  it("judges the FO Training app by its own removed export", () => {
    assert.doesNotThrow(() => evaluateRuns(ok, { ok: false, output: `no exported member '${CLIENT_SYMBOL}'` }, WEB_TARGET));
    assert.throws(
      () => evaluateRuns(ok, { ok: false, output: `${DB_SYMBOL} ${ZOD_SYMBOL}` }, WEB_TARGET),
      new RegExp(`^Error: FO Training typecheck failed, but not for the removed symbol\\(s\\) ${CLIENT_SYMBOL}`),
    );
    assert.throws(() => evaluateRuns(ok, ok, WEB_TARGET), /^Error: FO Training typecheck still passed[\s\S]*api-client-react/);
  });
});

describe("runAppTypecheck", () => {
  function appWithScript(script: string): { root: string; appDir: string } {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "lib-types-run-"));
    tmpRoots.push(root);
    const appDir = path.join(root, "artifacts/app");
    fs.mkdirSync(appDir, { recursive: true });
    fs.writeFileSync(path.join(appDir, "package.json"), JSON.stringify({ scripts: { typecheck: script } }));
    return { root, appDir };
  }
  const node = JSON.stringify(process.execPath);

  it("reports a passing and a failing typecheck script with their output", () => {
    const pass = appWithScript(`${node} -e "console.log('clean')"`);
    assert.deepEqual(runAppTypecheck(pass.root)(pass.appDir, pass.root), { ok: true, output: "clean\n" });
    const fail = appWithScript(`${node} -e "console.log('error TS2305'); process.exit(2)"`);
    const r = runAppTypecheck(fail.root)(fail.appDir, fail.root);
    assert.equal(r.ok, false);
    assert.match(r.output, /error TS2305/);
  });

  it("stops a typecheck that never exits and says it stalled", () => {
    const { root, appDir } = appWithScript(`${node} -e "console.log('building'); setInterval(() => {}, 1000)" && echo done`);
    const started = Date.now();
    assert.throws(() => runAppTypecheck(root, 500)(appDir, root), (err) => {
      assert.ok(err instanceof LibTypesCheckError);
      assert.match(err.message, /The artifacts\/app typecheck stalled: it did not finish within 0\.5s and was stopped\./);
      assert.match(err.message, /building/);
      return true;
    });
    assert.ok(Date.now() - started < 10_000);
  });
});
