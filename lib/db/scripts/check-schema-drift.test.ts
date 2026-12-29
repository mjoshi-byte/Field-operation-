/**
 * Proves check-schema-drift.ts actually fails when the database is behind the
 * Drizzle schema, and that its jsonb-default filter only hides true no-ops.
 *
 * Each run creates a throwaway database next to DATABASE_URL, pushes the full
 * schema into it, then breaks it in specific ways and runs the real script
 * against it as a child process (checking exit code and printed SQL).
 * The throwaway database is dropped afterwards; DATABASE_URL itself is never
 * modified. If this test run is itself stopped (Ctrl-C, SIGTERM, closed
 * terminal) it stops the check it is running and still drops the throwaway
 * database before exiting with 128 + signal (see check-schema-drift-cleanup.test.ts).
 *
 * Run: pnpm --filter @workspace/db run test
 */
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pushSchema } from "drizzle-kit/api";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "../src/schema";

const here = path.dirname(fileURLToPath(import.meta.url));
const pkgDir = path.resolve(here, "..");
const script = path.join(here, "check-schema-drift.ts");

const baseUrl = process.env.DATABASE_URL;
if (!baseUrl) throw new Error("DATABASE_URL must be set to run the schema drift tests");

// DRIFT_TEST_DB_NAME lets check-schema-drift-cleanup.test.ts know which database to watch.
const dbName = process.env.DRIFT_TEST_DB_NAME ?? `drift_test_${randomBytes(6).toString("hex")}`;
if (!/^drift_test_[a-z0-9_]+$/.test(dbName)) throw new Error(`Unsafe scratch database name: ${dbName}`);
const testUrl = (() => {
  const u = new URL(baseUrl);
  u.pathname = `/${dbName}`;
  return u.toString();
})();

let admin: pg.Client;
let db: pg.Client; // single connection, so closing it is deterministic

/** Generous limit for one run of the script; it normally takes a few seconds. */
const RUN_TIMEOUT_MS = 3 * 60_000;

/** Check runs currently in flight, so an interrupted test run can stop them. */
const runningChecks = new Set<ChildProcess>();
/** Set once this test run is stopped by a signal; no new checks start after that. */
let interrupted = false;

/** Starts the real script; resolves with its exit code, signal and output. */
function startCheck(env: NodeJS.ProcessEnv = {}): {
  child: ChildProcess;
  done: Promise<{ code: number | null; signal: NodeJS.Signals | null; out: string; stderr: string }>;
} {
  if (interrupted) throw new Error("The test run was stopped; not starting another drift check.");
  // Runs node directly (not the tsx CLI) so a signal sent to `child` reaches the script itself.
  const child = spawn(process.execPath, ["--import", "tsx", script], {
    cwd: pkgDir,
    env: { ...process.env, DATABASE_URL: testUrl, PGAPPNAME: "drift-test-child", ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  runningChecks.add(child);
  let stdout = "";
  let stderr = "";
  child.stdout!.setEncoding("utf8").on("data", (d: string) => (stdout += d));
  child.stderr!.setEncoding("utf8").on("data", (d: string) => (stderr += d));
  const done = new Promise<{ code: number | null; signal: NodeJS.Signals | null; out: string; stderr: string }>(
    (resolve, reject) => {
      const timer = setTimeout(() => {
        child.kill("SIGKILL");
        reject(
          new Error(
            `check-schema-drift.ts stalled: it did not finish within ${RUN_TIMEOUT_MS / 1000}s and was stopped.\n${stdout}\n${stderr}`,
          ),
        );
      }, RUN_TIMEOUT_MS);
      child.on("error", reject);
      child.on("close", (code, signal) => {
        clearTimeout(timer);
        runningChecks.delete(child);
        resolve({ code, signal, out: `${stdout}\n${stderr}`, stderr });
      });
    },
  );
  return { child, done };
}

async function runCheck(env: NodeJS.ProcessEnv = {}): Promise<{ code: number | null; out: string }> {
  const { code, out } = await startCheck(env).done;
  return { code, out };
}

async function dropScratchDatabase(): Promise<void> {
  const c = new pg.Client({ connectionString: baseUrl });
  await c.connect();
  try {
    await c.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
  } finally {
    await c.end();
  }
}

// If this test run is stopped, the after() hooks never run: stop the checks
// still running and drop the throwaway database here instead.
const INTERRUPT_EXIT_CODES = { SIGHUP: 129, SIGINT: 130, SIGTERM: 143 } as const;
for (const sig of Object.keys(INTERRUPT_EXIT_CODES) as (keyof typeof INTERRUPT_EXIT_CODES)[]) {
  process.on(sig, async () => {
    if (interrupted) return;
    interrupted = true;
    console.error(`\nReceived ${sig}: stopping the running drift checks and dropping ${dbName}…`);
    const bail = setTimeout(() => {
      console.error(`Gave up cleaning up after 20s; ${dbName} may need dropping by hand.`);
      process.exit(INTERRUPT_EXIT_CODES[sig]);
    }, 20_000);
    await Promise.all(
      [...runningChecks].map(
        (child) =>
          new Promise<void>((resolve) => {
            child.once("close", () => resolve());
            child.kill(sig);
          }),
      ),
    );
    // Close our own connection to the scratch database first: the forced drop
    // would otherwise end it with an error nothing is listening for.
    db?.on("error", () => {});
    await Promise.race([db?.end().catch(() => {}), new Promise((r) => setTimeout(r, 2_000))]);
    try {
      await dropScratchDatabase();
      console.error(`Dropped the throwaway database ${dbName}.`);
    } catch (err) {
      console.error(`Could not drop the throwaway database ${dbName}:`, err);
    }
    clearTimeout(bail);
    process.exit(INTERRUPT_EXIT_CODES[sig]);
  });
}

async function sql(text: string): Promise<void> {
  await db.query(text);
}

describe("check-schema-drift", () => {
  before(async () => {
    admin = new pg.Client({ connectionString: baseUrl });
    await admin.connect();
    await admin.query(`CREATE DATABASE "${dbName}"`);
    db = new pg.Client({ connectionString: testUrl });
    await db.connect();
    const { apply } = await pushSchema(schema, drizzle(db) as never);
    await apply();
  });

  after(async () => {
    if (interrupted) return; // the signal handler is dropping the database
    await db?.end();
    if (admin) {
      await admin.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
      await admin.end();
    }
  });

  it("passes on a freshly pushed database, ignoring jsonb defaults that only differ in key order", async () => {
    // drizzle-kit itself still wants to re-set the jsonb `audience` default
    // (Postgres re-orders the keys); the script must filter that out.
    const { statementsToExecute } = await pushSchema(schema, drizzle(db) as never);
    assert.ok(
      statementsToExecute.some((s) =>
        /ALTER TABLE "quizzes" ALTER COLUMN "audience" SET DEFAULT .*::jsonb/.test(s),
      ),
      `expected drizzle-kit to report the key-reordered jsonb default; got:\n${statementsToExecute.join("\n")}`,
    );

    const { code, out } = await runCheck();
    assert.equal(code, 0, out);
    assert.match(out, /database matches the Drizzle schema/i);
    assert.doesNotMatch(out, /SET DEFAULT/);
  });

  it("reports a jsonb default whose value really changed", async () => {
    await sql(
      `ALTER TABLE "quizzes" ALTER COLUMN "audience" SET DEFAULT '{"all": false, "icIds": [], "cities": [], "userIds": []}'::jsonb`,
    );
    try {
      const { code, out } = await runCheck();
      assert.equal(code, 1, out);
      assert.match(out, /ALTER TABLE "quizzes" ALTER COLUMN "audience" SET DEFAULT '\{"all":true/);
      // The untouched twin column must still be filtered out.
      assert.doesNotMatch(out, /ALTER TABLE "updates" ALTER COLUMN "audience"/);
    } finally {
      await sql(
        `ALTER TABLE "quizzes" ALTER COLUMN "audience" SET DEFAULT '{"all": true, "icIds": [], "cities": [], "userIds": []}'::jsonb`,
      );
    }
    assert.equal((await runCheck()).code, 0, "database should match again after restoring the default");
  });

  // The check talks to the scratch database through a proxy that stops
  // passing on the server's replies after sign-in, so it is reliably stuck in
  // the middle of a query when the signal arrives. drizzle-kit runs its
  // introspection queries in parallel over ~10 pooled connections: holding
  // all of them leaves every connection busy; holding only the 6th leaves
  // the others answered and back in the pool, idle, when the signal lands.
  const scenarios = [
    { when: "with every connection busy", holdConn: () => true, settleMs: 0 },
    { when: "with idle connections in the pool", holdConn: (i: number) => i === 5, settleMs: 500 },
  ];
  for (const { when, holdConn, settleMs } of scenarios)
  for (const [sig, code] of [["SIGINT", 130], ["SIGTERM", 143], ["SIGHUP", 129]] as const) {
    it(`closes its database connections and exits ${code} when stopped with ${sig} mid-check ${when}`, async () => {
      const appName = `drift_interrupt_${randomBytes(4).toString("hex")}`;
      const proxy = await startHoldingProxy(new URL(testUrl), holdConn);
      try {
        const viaProxy = new URL(testUrl);
        viaProxy.hostname = "127.0.0.1";
        viaProxy.port = String(proxy.port);
        viaProxy.searchParams.set("application_name", appName);
        const { child, done } = startCheck({ DATABASE_URL: viaProxy.toString() });

        await waitFor(() => proxy.conns.some((c) => c.queriesWhileHeld > 0), 60_000, "the check to send a query");
        await new Promise((r) => setTimeout(r, settleMs)); // let the other connections' replies arrive
        assert.ok((await backendCount(appName)) > 0, "the check should have an open session before the signal");
        child.kill(sig);
        const r = await done;

        assert.equal(r.code, code, r.out);
        assert.match(r.stderr, new RegExp(`Received ${sig}: cancelling the running query and closing the database connections`));
        assert.match(r.stderr, new RegExp(`Schema drift check stopped \\(${sig}\\); its read-only connections`));
        assert.doesNotMatch(r.stderr, /failed to run|stalled|Error/);
        const sessions = proxy.conns.filter((c) => !c.cancelRequest);
        assert.ok(sessions.length > 0);
        for (const conn of sessions) {
          assert.ok(conn.sawTerminate, "every connection should be closed with a proper Terminate message");
        }
        // The query the check was stuck in is cancelled on the server, not left running.
        assert.ok(proxy.conns.some((c) => c.cancelRequest), "the running query should be cancelled");
        // No session is left behind on the database.
        await waitFor(async () => (await backendCount(appName)) === 0, 10_000, "the check's sessions to end");
      } finally {
        await proxy.close();
      }
    });
  }

  it("fails and lists the pending SQL when a column is missing", async () => {
    await sql(`ALTER TABLE "quizzes" DROP COLUMN "recipient_ids"`);
    try {
      const { code, out } = await runCheck();
      assert.equal(code, 1, out);
      assert.match(out, /database is out of date: \d+ pending schema change/i);
      assert.match(out, /ALTER TABLE "quizzes" ADD COLUMN "recipient_ids" jsonb/);
      assert.match(out, /pnpm --filter @workspace\/db run push/);
    } finally {
      await sql(`ALTER TABLE "quizzes" ADD COLUMN "recipient_ids" jsonb`);
    }
  });

  it("fails and lists the pending SQL when a table is missing", async () => {
    await sql(`DROP TABLE "activity_log"`);
    const { code, out } = await runCheck();
    assert.equal(code, 1, out);
    assert.match(out, /CREATE TABLE "activity_log"/);
  });
});

describe("check-schema-drift against a database that never answers", () => {
  // Accepts connections but never replies, like a hung database or proxy.
  let server: net.Server;
  const sockets: net.Socket[] = [];
  let port = 0;

  before(async () => {
    server = net.createServer((sock) => sockets.push(sock));
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    port = (server.address() as net.AddressInfo).port;
  });

  after(async () => {
    sockets.forEach((s) => s.destroy());
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it("stops after the time limit and says it stalled", async () => {
    const started = Date.now();
    const { code, out } = await runCheck({
      DATABASE_URL: `postgres://user:pass@127.0.0.1:${port}/db`,
      SCHEMA_DRIFT_TIMEOUT_MS: "1000",
    });
    assert.equal(code, 1, out);
    assert.match(out, /Schema drift check stalled: the development database \(DATABASE_URL\) did not answer within 1s/);
    assert.match(out, /SCHEMA_DRIFT_TIMEOUT_MS/);
    assert.ok(Date.now() - started < 60_000);
  });

  it("refuses a time limit that is not a positive number", async () => {
    const { code, out } = await runCheck({ SCHEMA_DRIFT_TIMEOUT_MS: "soon" });
    assert.equal(code, 2, out);
    assert.match(out, /SCHEMA_DRIFT_TIMEOUT_MS must be a positive whole number/);
  });
});

/** Sessions on the server opened with this application_name. */
async function backendCount(appName: string): Promise<number> {
  const { rows } = await admin.query<{ n: number }>(
    "SELECT count(*)::int AS n FROM pg_stat_activity WHERE application_name = $1",
    [appName],
  );
  return rows[0]!.n;
}

async function waitFor(cond: () => boolean | Promise<boolean>, timeoutMs: number, what: string): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await cond())) {
    if (Date.now() > deadline) throw new Error(`Timed out after ${timeoutMs / 1000}s waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 50));
  }
}

type ProxyConn = { queriesWhileHeld: number; sawTerminate: boolean; cancelRequest: boolean };

/**
 * A TCP proxy to Postgres (plain protocol, no SSL) that passes everything on
 * until the server first says it is ready for queries, then drops the
 * server's replies, so the client hangs mid-query. Client messages are still
 * forwarded and recorded, so a proper Terminate ('X') or a CancelRequest
 * (a separate connection) reaches the server.
 */
async function startHoldingProxy(
  target: URL,
  /** Which connections (0-based, in order opened) get their replies held. */
  holdConn: (index: number) => boolean = () => true,
): Promise<{ port: number; conns: ProxyConn[]; close(): Promise<void> }> {
  const conns: ProxyConn[] = [];
  const sockets = new Set<net.Socket>();
  const server = net.createServer((client) => {
    const conn: ProxyConn = { queriesWhileHeld: 0, sawTerminate: false, cancelRequest: false };
    conns.push(conn);
    const upstream = net.connect(Number(target.port || 5432), target.hostname);
    sockets.add(client).add(upstream);
    let held = false;
    const holds = holdConn(conns.length - 1);
    let fromServer = Buffer.alloc(0);
    let fromClient = Buffer.alloc(0);
    let startupDone = false;

    upstream.on("data", (chunk: Buffer) => {
      if (held) return;
      fromServer = Buffer.concat([fromServer, chunk]);
      let off = 0;
      while (!held && fromServer.length - off >= 5) {
        const len = fromServer.readInt32BE(off + 1);
        if (fromServer.length - off < 1 + len) break;
        const type = String.fromCharCode(fromServer[off]!);
        client.write(fromServer.subarray(off, off + 1 + len));
        off += 1 + len;
        if (type === "Z" && holds) held = true; // ReadyForQuery: from here on, stay silent
      }
      fromServer = fromServer.subarray(off);
    });
    client.on("data", (chunk: Buffer) => {
      upstream.write(chunk);
      fromClient = Buffer.concat([fromClient, chunk]);
      let off = 0;
      for (;;) {
        if (!startupDone) {
          if (fromClient.length - off < 4) break;
          const len = fromClient.readInt32BE(off);
          if (fromClient.length - off < len) break;
          if (len === 16 && fromClient.readInt32BE(off + 4) === 80877102) conn.cancelRequest = true;
          off += len;
          startupDone = true;
          continue;
        }
        if (fromClient.length - off < 5) break;
        const len = fromClient.readInt32BE(off + 1);
        if (fromClient.length - off < 1 + len) break;
        const type = String.fromCharCode(fromClient[off]!);
        if (type === "X") conn.sawTerminate = true;
        else if (held && (type === "Q" || type === "P")) conn.queriesWhileHeld++;
        off += 1 + len;
      }
      fromClient = fromClient.subarray(off);
    });
    client.on("end", () => upstream.end());
    upstream.on("end", () => client.end());
    client.on("error", () => upstream.destroy());
    upstream.on("error", () => client.destroy());
    client.on("close", () => sockets.delete(client));
    upstream.on("close", () => sockets.delete(upstream));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    port: (server.address() as net.AddressInfo).port,
    conns,
    close: async () => {
      sockets.forEach((s) => s.destroy());
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
