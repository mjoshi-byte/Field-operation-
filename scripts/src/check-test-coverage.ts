/**
 * Guards against a workspace package's tests silently never running.
 *
 * Tests run as validation steps (the workflows marked `isValidation = true`
 * in `.replit`). They are registered per package, so a package that gains a
 * `test` script or its first *.test.ts file would not have its tests run
 * unless someone remembered to add a step. This check:
 *
 *   1. Lists every workspace package (from pnpm-workspace.yaml) that has a
 *      `test` script or any *.test.* / *.spec.* files.
 *   2. Works out which packages' `test` scripts the validation commands run:
 *      - `pnpm --filter <pkg> run test` (or `pnpm --filter <pkg> test`);
 *      - `pnpm -r [--filter <glob>] run test`;
 *      - `pnpm run <root script>` is expanded from the root package.json.
 *   3. Fails if a package's tests are not run and it is not listed in EXEMPT
 *      below — including a package with test files but no `test` script.
 *      An EXEMPT entry for a package that is now covered (or gone) only prints
 *      a warning; remove the stale entry when you see it.
 *
 * The logic lives in ./test-coverage.ts and is tested by ./test-coverage.test.ts.
 *
 * Run: pnpm --filter @workspace/scripts run check:test-coverage
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { checkTestWorkspace, type TestCoverageReport } from "./test-coverage";
import { CoverageConfigError } from "./typecheck-coverage";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

/**
 * Packages whose tests are knowingly not run by a validation step, with the
 * reason. Remove an entry as soon as the package gets a test validation step.
 */
const EXEMPT: Record<string, string> = {};

function fail(msg: string): never {
  console.error(`\n✗ ${msg}`);
  process.exit(1);
}

let report: TestCoverageReport;
try {
  report = checkTestWorkspace(root, EXEMPT);
} catch (err) {
  if (err instanceof CoverageConfigError) fail(err.message);
  throw err;
}

console.log("Workspace packages with tests:");
for (const row of report.rows) {
  const dir = row.pkg.dir;
  if (row.status === "stale-exempt") console.log(`  ✓ ${dir}  ← ${row.coveredBy.join(", ")}  (stale EXEMPT entry)`);
  else if (row.status === "covered") console.log(`  ✓ ${dir}  ← ${row.coveredBy.join(", ")}`);
  else if (row.status === "exempt") console.log(`  – ${dir}  (exempt: ${row.exemptReason})`);
  else if (row.status === "no-test-script") console.log(`  ✗ ${dir}  (test files but no test script)`);
  else console.log(`  ✗ ${dir}  (tests not run)`);
}

for (const w of report.warnings) console.warn(`\n⚠ ${w}`);
if (report.problems.length) fail(report.problems.join("\n  "));
console.log("\n✓ Every workspace package with tests has them run by a validation step (or is explicitly exempt).");
