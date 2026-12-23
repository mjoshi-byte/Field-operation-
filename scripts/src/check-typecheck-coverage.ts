/**
 * Guards against a workspace package silently skipping the automatic type
 * checks.
 *
 * Type checks run as validation steps (the workflows marked
 * `isValidation = true` in `.replit`). They are registered per package, so a
 * newly added package under lib/, artifacts/ or scripts/ would not be type
 * checked unless someone remembered to add it. This check:
 *
 *   1. Lists every workspace package (from pnpm-workspace.yaml) that has a
 *      `typecheck` script or a tsconfig.json.
 *   2. Works out which packages the validation commands type check:
 *      - `pnpm --filter <pkg> run typecheck` covers that package;
 *      - `pnpm -r --filter <glob> ... run typecheck` covers the matches;
 *      - `pnpm run <root script>` is expanded from the root package.json;
 *      - a bare `tsc --build` at the root (e.g. `typecheck:libs`) covers the
 *        packages listed in the root tsconfig.json `references`.
 *   3. Fails if any package is neither covered nor listed in EXEMPT below.
 *      An EXEMPT entry for a package that is now covered (or gone) only
 *      prints a warning, so merging a new typecheck step never turns this
 *      check red; remove the stale entry when you see it.
 *
 * The parsing / coverage logic lives in ./typecheck-coverage.ts and is tested
 * by ./typecheck-coverage.test.ts (pnpm --filter @workspace/scripts run test).
 *
 * Run: pnpm --filter @workspace/scripts run check:typecheck-coverage
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CoverageConfigError, checkWorkspace, type CoverageReport } from "./typecheck-coverage";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

/**
 * Packages knowingly left out of the validation steps, with the reason.
 * Remove an entry as soon as the package gets a typecheck validation step
 * (this check warns while a covered package is still listed here).
 */
const EXEMPT: Record<string, string> = {
  "artifacts/fo-training":
    "Typecheck validation step not added yet (tracked as its own task: catch type errors in the FO Training app).",
  "artifacts/fo-guide-video":
    "The FO how-to video's scaffold typecheck reports browser type errors from its shared base config that do not affect the video; it is checked by its own recording validation script instead.",
};

function fail(msg: string): never {
  console.error(`\n✗ ${msg}`);
  process.exit(1);
}

let report: CoverageReport;
try {
  report = checkWorkspace(root, EXEMPT);
} catch (err) {
  if (err instanceof CoverageConfigError) fail(err.message);
  throw err;
}

console.log("Workspace packages with TypeScript:");
for (const row of report.rows) {
  const dir = row.pkg.dir;
  if (row.status === "stale-exempt") console.log(`  ✓ ${dir}  ← ${row.coveredBy.join(", ")}  (stale EXEMPT entry)`);
  else if (row.status === "covered") console.log(`  ✓ ${dir}  ← ${row.coveredBy.join(", ")}`);
  else if (row.status === "exempt") console.log(`  – ${dir}  (exempt: ${row.exemptReason})`);
  else console.log(`  ✗ ${dir}  (not covered)`);
}

for (const w of report.warnings) console.warn(`\n⚠ ${w}`);
if (report.problems.length) fail(report.problems.join("\n  "));
console.log("\n✓ Every TypeScript workspace package is type checked by a validation step (or explicitly exempt).");
