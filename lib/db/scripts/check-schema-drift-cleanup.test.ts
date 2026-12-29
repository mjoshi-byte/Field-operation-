/**
 * Proves that stopping the schema drift tests (check-schema-drift.test.ts)
 * part-way through — Ctrl-C, SIGTERM, or a closed terminal — stops the drift
 * check they are running and drops their throwaway database, instead of
 * leaving a `drift_test_*` database and stray processes behind.
 *
 * Each case runs that test file as a child process, waits until it has its
 * throwaway database and a drift check connected to it, interrupts it, and
 * then checks the exit code, that the database is gone, and that none of its
 * processes are still running.
 *
 * Run: pnpm --filter @workspace/db run test
 */
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const here = path.dirname(fileURLToPath(import.meta.url));
const pkgDir = path.resolve(here, "..");
const driftTests = path.join(here, "check-schema-drift.test.ts");

const baseUrl = process.env.DATABASE_URL;
if (!baseUrl) throw new Error("DATABASE_URL must be set to run the schema drift tests");

let admin: pg.Client;

async function count(sql: string, params: unknown[]): Promise<number> {
  const { rows } = await admin.query<{ n: number }>(sql, params);
  return rows[0]!.n;
}

async function waitFor(cond: () => Promise<boolean>, timeoutMs: number, what: string): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await cond())) {
    if (Date.now() > deadline) throw new Error(`Timed out after ${timeoutMs / 1000}s waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 50));
  }
}

function groupAlive(pgid: number): boolean {
  try {
    process.kill(-pgid, 0);
    return true;
  } catch {
    return false;
  }
}

describe("interrupting the schema drift tests", () => {
  const created: string[] = [];

  before(async () => {
    admin = new pg.Client({ connectionString: baseUrl });
    await admin.connect();
  });

  after(async () => {
    // Only reached if a case failed: never leave a database behind ourselves.
    for (const name of created) await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await admin?.end();
  });

  const cases = [
    { sig: "SIGINT", code: 130, how: "Ctrl-C (sent to the whole process group)", toGroup: true },
    { sig: "SIGTERM", code: 143, how: "SIGTERM to the test process only", toGroup: false },
    { sig: "SIGHUP", code: 129, how: "a closed terminal (SIGHUP to the whole process group)", toGroup: true },
  ] as const;

  for (const { sig, code, how, toGroup } of cases) {
    it(`drops the throwaway database and stops the running check on ${how}`, async () => {
      const dbName = `drift_test_cleanup_${randomBytes(4).toString("hex")}`;
      created.push(dbName);
      // Run the file directly (not under --test) so the signal reaches the file's own process.
      const child = spawn(process.execPath, ["--import", "tsx", driftTests], {
        cwd: pkgDir,
        // Without NODE_TEST_CONTEXT the file reports in plain text, as if run by hand.
        env: { ...process.env, NODE_TEST_CONTEXT: undefined, DRIFT_TEST_DB_NAME: dbName },
        stdio: ["ignore", "pipe", "pipe"],
        detached: true, // own process group, like a terminal job
      });
      let out = "";
      child.stdout.setEncoding("utf8").on("data", (d: string) => (out += d));
      child.stderr.setEncoding("utf8").on("data", (d: string) => (out += d));
      const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) =>
        child.on("close", (c, s) => resolve({ code: c, signal: s })),
      );
      const pgid = child.pid!;
      try {
        // Schema setup can itself have multiple backends. Wait for the actual
        // child check before interrupting, not just a second connection.
        await waitFor(
          async () => (await count(
            "SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = $1 AND application_name = 'drift-test-child'",
            [dbName],
          )) >= 1,
          120_000,
          `a drift check connected to ${dbName}`,
        );

        if (toGroup) process.kill(-pgid, sig);
        else child.kill(sig);
        const r = await exited;

        assert.equal(r.code, code, out);
        assert.match(out, new RegExp(`Received ${sig}: stopping the running drift checks and dropping ${dbName}`));
        assert.match(out, new RegExp(`Dropped the throwaway database ${dbName}`));
        assert.equal(
          await count("SELECT count(*)::int AS n FROM pg_database WHERE datname = $1", [dbName]),
          0,
          `${dbName} was left behind\n${out}`,
        );
        if (groupAlive(pgid)) {
          const ps = execSync(`ps -o pid,stat,args -g ${pgid} || true`, { encoding: "utf8" });
          assert.fail(`processes from the interrupted run are still running:\n${ps}\n${out}`);
        }
      } finally {
        if (groupAlive(pgid)) process.kill(-pgid, "SIGKILL");
      }
    });
  }
});
