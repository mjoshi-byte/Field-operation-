/**
 * Read-only check: does the database at DATABASE_URL match the Drizzle schema?
 *
 * Asks drizzle-kit what `push` WOULD run (without running it) and prints the
 * pending SQL. Exits 1 when anything is pending, so a skipped or failed
 * `pnpm --filter @workspace/db run push` is caught before the server hits
 * "column does not exist" at runtime.
 *
 * Nothing is written: the connection is opened read-only, drizzle-kit only
 * introspects the database, and the returned `apply()` is never called.
 *
 * Known false positive filtered out: drizzle-kit compares jsonb column
 * defaults as text, but Postgres stores jsonb with its keys re-ordered, so
 * `push` always "re-sets" defaults like `{"all":true,...}`. Such a statement
 * is ignored when the database's current default is the same JSON value.
 *
 * The whole check is stopped with a "stalled" message after 2 minutes
 * (override with SCHEMA_DRIFT_TIMEOUT_MS, in ms) if the database never answers.
 *
 * The check starts no child processes and writes no files or databases; the
 * only things it holds are its database connections. If it is stopped
 * (Ctrl-C, SIGTERM, or the terminal being closed) it closes those
 * connections properly (cancelling any running query, then ending the
 * session), so nothing is left running on the database, and
 * exits with the shell's 128 + signal code (130, 143, 129).
 *
 * Targets:
 *   (default)             DATABASE_URL — the development database.
 *                         Run: pnpm --filter @workspace/db run check-drift
 *                         Fix: pnpm --filter @workspace/db run push
 *   --target=production   PRODUCTION_DATABASE_URL — the live database. A secret
 *                         the user copies from Database → Production → Settings.
 *                         Run: pnpm --filter @workspace/db run check-drift:prod
 *                         Fix: Publish (Replit applies the schema diff to the
 *                         production database). Never `push` at production.
 */
import { pushSchema } from "drizzle-kit/api";
import { drizzle } from "drizzle-orm/node-postgres";
import net from "node:net";
import pg from "pg";
import * as schema from "../src/schema";
import {
  INTERRUPT_CLOSE_GRACE_MS,
  INTERRUPT_EXIT_CODES,
  type InterruptSignal,
  type Target,
  interruptedMessage,
  jsonbDefaultsEquivalent,
  parseJsonbDefaultStatement,
  parseTarget,
  resolveTargetUrl,
  resolveTimeoutMs,
  stalledMessage,
} from "./schema-drift-helpers";

/** The check's connection pool, and every connection it has open (busy or idle). */
let activePool: pg.Pool | undefined;
const openClients = new Set<pg.ClientBase>();
/** Connections being closed after an interruption, each closed once. */
const closing = new Map<pg.ClientBase, Promise<void>>();
/** Set once a signal arrived; from then on the signal handler decides the exit. */
let stopping = false;

/** The parts of a pg client needed to stop it properly (`_ending` and `connection` are internal to pg). */
type ClosableClient = pg.ClientBase & {
  host: string;
  port: number;
  processID: number | null;
  secretKey: number | null;
  _ending: boolean;
  connection: { end(): void; stream: net.Socket };
};

/** How long the separate cancel connection may take before it is dropped. */
const CANCEL_REQUEST_TIMEOUT_MS = 1_000;

/** Asks the server to cancel whatever query this connection is running (Postgres CancelRequest). */
function sendCancelRequest(c: ClosableClient): Promise<void> {
  return new Promise((resolve) => {
    if (c.processID == null || c.secretKey == null) return resolve();
    const sock = c.host.startsWith("/") ? net.connect(`${c.host}/.s.PGSQL.${c.port}`) : net.connect(c.port, c.host);
    const msg = Buffer.alloc(16);
    msg.writeInt32BE(16, 0);
    msg.writeInt32BE(80877102, 4); // CancelRequest code
    msg.writeInt32BE(c.processID, 8);
    msg.writeInt32BE(c.secretKey, 12);
    // A server that never closes the cancel connection must not hold up the rest.
    const timer = setTimeout(() => sock.destroy(), CANCEL_REQUEST_TIMEOUT_MS);
    sock.on("connect", () => sock.end(msg));
    sock.on("close", () => {
      clearTimeout(timer);
      resolve();
    });
    sock.on("error", () => {});
  });
}

/**
 * Cancels the connection's running query on the server and says goodbye
 * (Terminate) so the server ends the session, then waits for it to close.
 * pg's own client.end() just drops a busy connection, which can leave its
 * query running on the server.
 */
function closeOnce(c: pg.ClientBase): void {
  if (!closing.has(c)) closing.set(c, closeConnection(c as ClosableClient).catch(() => {}));
}

async function closeConnection(c: ClosableClient): Promise<void> {
  const closed = new Promise<void>((resolve) => {
    if (c.connection.stream.destroyed) return resolve();
    c.connection.stream.once("close", () => resolve());
  });
  // Marks the client as ending, as client.end() does, so the server closing
  // the socket is not reported as "Connection terminated unexpectedly".
  c._ending = true;
  // The Terminate is sent straight away; the server reads it once the cancel
  // (sent alongside on its own connection) has stopped any running query.
  const cancelled = sendCancelRequest(c);
  c.connection.end();
  await Promise.all([cancelled, closed]);
}

/**
 * Makes SIGINT/SIGTERM/SIGHUP close the database connections before exiting
 * with 128 + signal. Later signals are ignored while the connections close
 * (bounded by INTERRUPT_CLOSE_GRACE_MS), so a second Ctrl-C cannot skip it.
 */
function handleInterrupts(target: Target): void {
  const onSignal = async (sig: InterruptSignal) => {
    if (stopping) return;
    stopping = true;
    // Closing the connections fails drizzle-kit's in-flight queries, and its
    // progress spinner then calls process.exit(1) itself. From here on only
    // this handler decides when and with which code the check exits.
    // Queries started after that fail on the closed clients, sometimes in
    // promises drizzle-kit does not await; those failures are expected now.
    const exit = process.exit.bind(process);
    process.exit = (() => undefined) as unknown as typeof process.exit;
    process.on("unhandledRejection", () => {});
    process.on("uncaughtException", () => {});
    console.error(`\nReceived ${sig}: cancelling the running query and closing the database connections…`);
    // No new connections from now on (pg-pool's own flag, as set by pool.end()).
    if (activePool) (activePool as unknown as { ending: boolean }).ending = true;
    for (const c of openClients) closeOnce(c);
    // Connections still signing in when the signal came are closed as soon as
    // they are ready (see the pool's "connect" listener), so keep waiting
    // while new ones join, up to the grace period.
    const deadline = Date.now() + INTERRUPT_CLOSE_GRACE_MS;
    for (let seen = -1; seen !== closing.size && Date.now() < deadline; ) {
      seen = closing.size;
      await Promise.race([
        Promise.all(closing.values()),
        new Promise((r) => setTimeout(r, Math.max(0, deadline - Date.now()))),
      ]);
    }
    console.error(interruptedMessage(target, sig));
    exit(INTERRUPT_EXIT_CODES[sig]);
  };
  for (const sig of Object.keys(INTERRUPT_EXIT_CODES) as InterruptSignal[]) {
    process.on(sig, () => void onSignal(sig));
  }
}

async function main(): Promise<number> {
  const parsed = parseTarget(process.argv.slice(2));
  if (!parsed.ok) {
    console.error(parsed.error);
    return 2;
  }
  const target = parsed.value;

  const resolved = resolveTargetUrl(target, process.env);
  if (!resolved.ok) {
    console.error(resolved.error);
    return 2;
  }
  const url = resolved.value;
  const timeout = resolveTimeoutMs(process.env);
  if (!timeout.ok) {
    console.error(timeout.error);
    return 2;
  }
  // pg and drizzle-kit wait forever on a database that accepts the connection
  // but never answers, so the whole check gets a time limit.
  setTimeout(() => {
    if (stopping) return;
    console.error(stalledMessage(target, timeout.value));
    process.exit(1);
  }, timeout.value).unref();
  handleInterrupts(target);
  console.log(`Checking the ${target.name} database (${target.envVar}) against the Drizzle schema…`);

  // Read-only session: any accidental write fails instead of changing the DB.
  const pool = new pg.Pool({
    connectionString: url,
    options: "-c default_transaction_read_only=on",
  });
  activePool = pool;
  pool.on("connect", (client) => {
    openClients.add(client);
    if (stopping) closeOnce(client);
  });
  pool.on("remove", (client) => openClients.delete(client));
  // Idle pooled connections report errors here. Once interrupted, connections
  // closing is expected; before that, an error is a real failure.
  pool.on("error", (err) => {
    if (!stopping) throw err;
  });
  try {
    const db = drizzle(pool);
    const { statementsToExecute: all, warnings } = await pushSchema(schema, db as never);

    const statementsToExecute: string[] = [];
    for (const stmt of all) {
      if (!(await isEquivalentJsonbDefault(pool, stmt))) statementsToExecute.push(stmt);
    }

    if (statementsToExecute.length === 0) {
      console.log(`✓ The ${target.name} database matches the Drizzle schema (no pending changes).`);
      return 0;
    }

    console.error(
      `✗ The ${target.name} database is out of date: ${statementsToExecute.length} pending schema change(s).\n`,
    );
    for (const stmt of statementsToExecute) console.error(`  ${stmt.trim()}`);
    if (warnings.length > 0) {
      console.error("\nWarnings (possible data loss if pushed):");
      for (const w of warnings) console.error(`  - ${w}`);
    }
    console.error("");
    for (const line of target.fix) console.error(line);
    return 1;
  } finally {
    await pool.end();
  }
}

/** True when `stmt` only re-sets a jsonb default the DB already has (same JSON). */
async function isEquivalentJsonbDefault(pool: pg.Pool, stmt: string): Promise<boolean> {
  const parsed = parseJsonbDefaultStatement(stmt);
  if (!parsed) return false;
  const { rows } = await pool.query<{ column_default: string | null }>(
    `SELECT column_default FROM information_schema.columns
      WHERE table_schema = current_schema() AND table_name = $1 AND column_name = $2`,
    [parsed.table, parsed.column],
  );
  return jsonbDefaultsEquivalent(parsed.literal, rows[0]?.column_default);
}

// Once interrupted, closing the connections makes the in-flight queries fail;
// the signal handler reports that and picks the exit code instead.
main().then(
  (code) => {
    if (!stopping) process.exit(code);
  },
  (err) => {
    if (stopping) return;
    console.error("✗ Schema drift check failed to run:", err);
    process.exit(2);
  },
);
