/**
 * Guards against the "stale lib types" regression.
 *
 * lib/db, lib/api-zod and lib/api-client-react are TypeScript composite
 * projects. The API server references the first two and the FO Training web
 * app references lib/api-client-react, so their typechecks read the libs'
 * built `.d.ts` files in `dist/` instead of their source. If those files are
 * not rebuilt first, a schema or API-spec change (e.g. removing a column or
 * an endpoint) goes unnoticed: the app still typechecks against old types.
 *
 * Each app's `typecheck` script rebuilds its libs first
 * (`tsc --build ../../lib/... && tsc -p ...`). This check proves that still
 * works, without touching the real project:
 *
 *   1. Copies the libs, both apps and the shared tsconfig into a temp dir
 *      (keeping the current, possibly already-built `dist/` output).
 *   2. Confirms each app's own `typecheck` script passes on the copy.
 *   3. In the copy only, removes a db column and an api-zod export that the
 *      server uses, and an api-client-react hook the web app uses.
 *   4. Runs each app's `typecheck` script again and requires it to FAIL,
 *      naming its removed symbols. If one passes, that app read stale dist
 *      types and the check fails.
 *
 * The logic lives in ./lib-types-fresh.ts and is tested by
 * ./lib-types-fresh.test.ts (pnpm --filter @workspace/scripts run test).
 *
 * Run: pnpm --filter @workspace/scripts run check:lib-types
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { LibTypesCheckError, checkLibTypesFresh } from "./lib-types-fresh";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

try {
  checkLibTypesFresh(root, { log: (m) => console.log(m) });
} catch (err) {
  if (err instanceof LibTypesCheckError) {
    console.error(`\n✗ ${err.message}`);
    process.exit(1);
  }
  throw err;
}
console.log("\n✓ The server and FO Training typechecks rebuild lib types instead of reading stale dist output.");
