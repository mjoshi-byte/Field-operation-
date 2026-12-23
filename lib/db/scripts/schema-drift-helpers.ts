/**
 * Pure helpers for check-schema-drift.ts. No database access, so they can be
 * unit-tested directly (see schema-drift-helpers.test.ts).
 */

export type Target = {
  name: "development" | "production";
  envVar: string;
  fix: string[];
};

export const TARGETS: Record<Target["name"], Target> = {
  development: {
    name: "development",
    envVar: "DATABASE_URL",
    fix: ["Apply them with: pnpm --filter @workspace/db run push"],
  },
  production: {
    name: "production",
    envVar: "PRODUCTION_DATABASE_URL",
    fix: [
      "The live database is behind the code. Do not deploy code that needs these",
      "changes until they are applied: Publish applies them (review the schema",
      "changes it shows, especially renames), then re-run this check to confirm",
      "it prints ✓. Never run `push` against the production database.",
    ],
  },
};

export type Result<T> = { ok: true; value: T } | { ok: false; error: string };

/**
 * Default time limit for the whole drift check. Comparing the schema takes a
 * few seconds; this only trips when the database never answers.
 */
export const DEFAULT_DRIFT_TIMEOUT_MS = 2 * 60_000;

/** Reads SCHEMA_DRIFT_TIMEOUT_MS (a positive whole number of ms) or the default. */
export function resolveTimeoutMs(env: Record<string, string | undefined>): Result<number> {
  const raw = env.SCHEMA_DRIFT_TIMEOUT_MS;
  if (raw === undefined || raw === "") return { ok: true, value: DEFAULT_DRIFT_TIMEOUT_MS };
  const n = Number(raw);
  if (!/^\d+$/.test(raw.trim()) || !Number.isSafeInteger(n) || n <= 0) {
    return { ok: false, error: `✗ SCHEMA_DRIFT_TIMEOUT_MS must be a positive whole number of milliseconds, got "${raw}".` };
  }
  return { ok: true, value: n };
}

/** The message printed when the check is stopped for taking too long. */
export function stalledMessage(target: Target, timeoutMs: number): string {
  return (
    `✗ Schema drift check stalled: the ${target.name} database (${target.envVar}) did not answer within ${timeoutMs / 1000}s, so the check was stopped.\n` +
    "  Check that the database is running and reachable. To allow longer, set SCHEMA_DRIFT_TIMEOUT_MS (milliseconds)."
  );
}

/** Parses `--target=development|production` (default development). */
export function parseTarget(argv: string[]): Result<Target> {
  let name = "development";
  for (const arg of argv) {
    const m = /^--target=(.+)$/.exec(arg);
    if (m) name = m[1];
    else return { ok: false, error: `✗ Unknown argument: ${arg}` };
  }
  if (name !== "development" && name !== "production") {
    return {
      ok: false,
      error: `✗ Unknown --target "${name}" (use development or production).`,
    };
  }
  return { ok: true, value: TARGETS[name] };
}

/**
 * Picks the connection string for `target` from `env`. Refuses a missing URL,
 * and a production URL that is really the development database.
 */
export function resolveTargetUrl(
  target: Target,
  env: Record<string, string | undefined>,
): Result<string> {
  const url = env[target.envVar];
  if (!url) {
    let error = `✗ ${target.envVar} is not set; cannot compare the ${target.name} database to the schema.`;
    if (target.name === "production") {
      error +=
        "\n  Copy the connection string from Database → Production database → Settings\n" +
        "  and save it as the workspace secret PRODUCTION_DATABASE_URL.";
    }
    return { ok: false, error };
  }
  if (target.name === "production" && url === env.DATABASE_URL) {
    return {
      ok: false,
      error:
        "✗ PRODUCTION_DATABASE_URL is the same as DATABASE_URL (the development database).\n" +
        "  Set it to the production connection string from Database → Production database → Settings.",
    };
  }
  return { ok: true, value: url };
}

const JSONB_DEFAULT =
  /^ALTER TABLE "([^"]+)" ALTER COLUMN "([^"]+)" SET DEFAULT '((?:[^']|'')*)'::jsonb;?$/;
const JSONB_LITERAL = /^'((?:[^']|'')*)'::jsonb$/;

/** Key-order-independent JSON form, for comparing jsonb values. */
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) =>
      a < b ? -1 : a > b ? 1 : 0,
    );
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

/** Table, column and SQL literal body of a drizzle-kit "SET DEFAULT '…'::jsonb" statement. */
export function parseJsonbDefaultStatement(
  stmt: string,
): { table: string; column: string; literal: string } | null {
  const m = JSONB_DEFAULT.exec(stmt.trim());
  if (!m) return null;
  return { table: m[1], column: m[2], literal: m[3] };
}

/**
 * True only when `literal` (a SQL string body, quotes doubled) and the
 * column's current default (`'…'::jsonb` as information_schema reports it)
 * hold the same JSON value. Anything unparseable counts as different, so a
 * real change is never hidden.
 */
export function jsonbDefaultsEquivalent(literal: string, currentDefault: string | null | undefined): boolean {
  const cm = currentDefault ? JSONB_LITERAL.exec(currentDefault) : null;
  if (!cm) return false;
  try {
    const want = JSON.parse(literal.replace(/''/g, "'"));
    const have = JSON.parse(cm[1].replace(/''/g, "'"));
    return canonical(want) === canonical(have);
  } catch {
    return false;
  }
}

/** Signals that stop the check; exit codes follow the shell's 128 + signal number. */
// SIGHUP is sent when the terminal running the check is closed.
export const INTERRUPT_EXIT_CODES = { SIGHUP: 129, SIGINT: 130, SIGTERM: 143 } as const;
export type InterruptSignal = keyof typeof INTERRUPT_EXIT_CODES;

/** How long closing the database connections may take after an interruption. */
export const INTERRUPT_CLOSE_GRACE_MS = 3_000;

export function interruptedMessage(target: Target, signal: InterruptSignal): string {
  return (
    `Schema drift check stopped (${signal}); its read-only connections to the ` +
    `${target.name} database (${target.envVar}) were closed and nothing was changed.`
  );
}
