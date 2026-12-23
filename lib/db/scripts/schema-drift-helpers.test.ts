import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  TARGETS,
  canonical,
  jsonbDefaultsEquivalent,
  parseJsonbDefaultStatement,
  parseTarget,
  DEFAULT_DRIFT_TIMEOUT_MS,
  resolveTargetUrl,
  resolveTimeoutMs,
  stalledMessage,
} from "./schema-drift-helpers";

/** What drizzle-kit emits, and what information_schema reports, for a jsonb default. */
const stmt = (json: string) =>
  `ALTER TABLE "users" ALTER COLUMN "notify" SET DEFAULT '${json.replace(/'/g, "''")}'::jsonb;`;
const dbDefault = (json: string) => `'${json.replace(/'/g, "''")}'::jsonb`;

/** Full matcher path: statement → parsed literal → compared to the DB default. */
function ignored(statement: string, current: string | null): boolean {
  const parsed = parseJsonbDefaultStatement(statement);
  return parsed !== null && jsonbDefaultsEquivalent(parsed.literal, current);
}

describe("canonical", () => {
  it("is independent of key order, including nested objects", () => {
    assert.equal(
      canonical({ b: 1, a: { d: [1, { y: 2, x: 1 }], c: null } }),
      canonical({ a: { c: null, d: [1, { x: 1, y: 2 }] }, b: 1 }),
    );
  });

  it("keeps array order significant", () => {
    assert.notEqual(canonical([1, 2]), canonical([2, 1]));
  });

  it("distinguishes values, types and missing keys", () => {
    assert.notEqual(canonical({ a: true }), canonical({ a: false }));
    assert.notEqual(canonical({ a: 1 }), canonical({ a: "1" }));
    assert.notEqual(canonical({ a: null }), canonical({}));
    assert.notEqual(canonical({ a: 1 }), canonical({ a: 1, b: 1 }));
    assert.notEqual(canonical([]), canonical({}));
  });
});

describe("parseJsonbDefaultStatement", () => {
  it("extracts table, column and the raw literal body", () => {
    assert.deepEqual(parseJsonbDefaultStatement(stmt(`{"a":"it's"}`)), {
      table: "users",
      column: "notify",
      literal: `{"a":"it''s"}`,
    });
  });

  it("accepts surrounding whitespace and a missing semicolon", () => {
    assert.ok(parseJsonbDefaultStatement(`  ${stmt("{}").slice(0, -1)}\n`));
  });

  it("does not match non-jsonb statements", () => {
    for (const s of [
      `ALTER TABLE "users" ADD COLUMN "notify" jsonb DEFAULT '{}'::jsonb;`,
      `ALTER TABLE "users" ALTER COLUMN "name" SET DEFAULT 'x';`,
      `ALTER TABLE "users" ALTER COLUMN "meta" SET DEFAULT '{}'::json;`,
      `ALTER TABLE "users" ALTER COLUMN "notify" DROP DEFAULT;`,
      `CREATE TABLE "x" ("id" serial PRIMARY KEY);`,
      `ALTER TABLE "users" ALTER COLUMN "notify" SET DEFAULT '{}'::jsonb; DROP TABLE "users";`,
    ]) {
      assert.equal(parseJsonbDefaultStatement(s), null, s);
    }
  });
});

describe("jsonb default matcher", () => {
  it("ignores the same JSON with keys reordered", () => {
    assert.ok(
      ignored(
        stmt(`{"all":true,"email":false,"push":true}`),
        dbDefault(`{"push": true, "all": true, "email": false}`),
      ),
    );
  });

  it("ignores reordered nested objects and arrays of objects", () => {
    assert.ok(
      ignored(
        stmt(`{"a":{"x":1,"y":[{"p":1,"q":2}]},"b":[]}`),
        dbDefault(`{"b": [], "a": {"y": [{"q": 2, "p": 1}], "x": 1}}`),
      ),
    );
  });

  it("reports a changed value", () => {
    assert.equal(ignored(stmt(`{"all":true}`), dbDefault(`{"all": false}`)), false);
  });

  it("reports a newly added setting", () => {
    assert.equal(
      ignored(stmt(`{"all":true,"sms":true}`), dbDefault(`{"all": true}`)),
      false,
    );
  });

  it("reports a removed setting", () => {
    assert.equal(ignored(stmt(`{"all":true}`), dbDefault(`{"all": true, "sms": true}`)), false);
  });

  it("reports a nested change and reordered arrays", () => {
    assert.equal(ignored(stmt(`{"a":{"x":2}}`), dbDefault(`{"a": {"x": 1}}`)), false);
    assert.equal(ignored(stmt(`{"a":[1,2]}`), dbDefault(`{"a": [2, 1]}`)), false);
  });

  it("unescapes '' in both literals before comparing", () => {
    assert.ok(ignored(stmt(`{"msg":"it's","b":1}`), dbDefault(`{"b": 1, "msg": "it's"}`)));
    assert.equal(
      ignored(stmt(`{"msg":"it's"}`), dbDefault(`{"msg": "its"}`)),
      false,
    );
  });

  it("reports when the database has no default or a non-jsonb default", () => {
    assert.equal(ignored(stmt(`{}`), null), false);
    assert.equal(ignored(stmt(`{}`), `'{}'::json`), false);
    assert.equal(ignored(stmt(`{}`), `'{}'::text`), false);
  });

  it("reports when either side is not valid JSON", () => {
    assert.equal(jsonbDefaultsEquivalent(`{bad`, dbDefault(`{}`)), false);
    assert.equal(jsonbDefaultsEquivalent(`{}`, `'{bad'::jsonb`), false);
  });

  it("reports non-jsonb statements", () => {
    assert.equal(
      ignored(`ALTER TABLE "users" ADD COLUMN "notify" jsonb DEFAULT '{}'::jsonb;`, dbDefault(`{}`)),
      false,
    );
  });
});

describe("parseTarget", () => {
  it("defaults to development", () => {
    assert.deepEqual(parseTarget([]), { ok: true, value: TARGETS.development });
  });

  it("accepts --target=production and --target=development", () => {
    assert.deepEqual(parseTarget(["--target=production"]), { ok: true, value: TARGETS.production });
    assert.deepEqual(parseTarget(["--target=development"]), { ok: true, value: TARGETS.development });
  });

  it("rejects an unknown target", () => {
    const r = parseTarget(["--target=staging"]);
    assert.equal(r.ok, false);
    assert.match(!r.ok ? r.error : "", /Unknown --target "staging"/);
  });

  it("rejects unknown arguments", () => {
    const r = parseTarget(["--prod"]);
    assert.equal(r.ok, false);
    assert.match(!r.ok ? r.error : "", /Unknown argument: --prod/);
  });
});

describe("resolveTargetUrl", () => {
  it("returns the target's URL", () => {
    assert.deepEqual(resolveTargetUrl(TARGETS.development, { DATABASE_URL: "dev" }), {
      ok: true,
      value: "dev",
    });
    assert.deepEqual(
      resolveTargetUrl(TARGETS.production, { DATABASE_URL: "dev", PRODUCTION_DATABASE_URL: "prod" }),
      { ok: true, value: "prod" },
    );
  });

  it("rejects a missing URL, with setup help for production", () => {
    const dev = resolveTargetUrl(TARGETS.development, {});
    assert.equal(dev.ok, false);
    assert.match(!dev.ok ? dev.error : "", /DATABASE_URL is not set/);
    const prod = resolveTargetUrl(TARGETS.production, { DATABASE_URL: "dev" });
    assert.equal(prod.ok, false);
    assert.match(!prod.ok ? prod.error : "", /PRODUCTION_DATABASE_URL is not set[\s\S]*workspace secret/);
  });

  it("rejects a production URL equal to DATABASE_URL", () => {
    const r = resolveTargetUrl(TARGETS.production, { DATABASE_URL: "same", PRODUCTION_DATABASE_URL: "same" });
    assert.equal(r.ok, false);
    assert.match(!r.ok ? r.error : "", /same as DATABASE_URL/);
  });
});

describe("resolveTimeoutMs", () => {
  it("uses the default when unset or empty", () => {
    assert.deepEqual(resolveTimeoutMs({}), { ok: true, value: DEFAULT_DRIFT_TIMEOUT_MS });
    assert.deepEqual(resolveTimeoutMs({ SCHEMA_DRIFT_TIMEOUT_MS: "" }), { ok: true, value: DEFAULT_DRIFT_TIMEOUT_MS });
  });

  it("accepts a positive whole number of ms", () => {
    assert.deepEqual(resolveTimeoutMs({ SCHEMA_DRIFT_TIMEOUT_MS: "300000" }), { ok: true, value: 300000 });
  });

  for (const bad of ["0", "-5", "1.5", "2m", "abc"]) {
    it(`rejects ${JSON.stringify(bad)}`, () => {
      const r = resolveTimeoutMs({ SCHEMA_DRIFT_TIMEOUT_MS: bad });
      assert.equal(r.ok, false);
    });
  }
});

describe("stalledMessage", () => {
  it("names the target, its env var, the limit and how to raise it", () => {
    const msg = stalledMessage(TARGETS.production, 120_000);
    assert.match(msg, /stalled: the production database \(PRODUCTION_DATABASE_URL\) did not answer within 120s/);
    assert.match(msg, /SCHEMA_DRIFT_TIMEOUT_MS/);
  });
});
