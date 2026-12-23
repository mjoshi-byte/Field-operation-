/**
 * Verifies that the committed generated API client code matches what orval
 * produces from lib/api-spec/openapi.yaml.
 *
 * orval writes into a scratch directory (via ORVAL_OUTPUT_ROOT), never into
 * the workspace, so running this alongside dev servers or other checks is safe.
 * Exits non-zero (listing the differing files) when the spec and the
 * generated code have drifted apart, or when generation itself fails.
 * If the check is stopped (Ctrl-C, SIGTERM, or the terminal being closed) while orval runs, it stops orval,
 * puts back any workspace files orval touched, lists them and exits non-zero.
 *
 * orval is stopped after 5 minutes; set API_CODEGEN_TIMEOUT_MS (milliseconds)
 * to allow longer on a slow machine. After Ctrl-C, orval gets 5 seconds to
 * stop cleanly before it is force-killed; set API_CODEGEN_KILL_GRACE_MS
 * (milliseconds) to give it longer. An invalid value for either fails the check;
 * a time limit under 1 second (likely seconds typed as milliseconds) or a
 * grace period longer than the whole time limit prints a warning.
 *
 * The comparison logic and the reading of both variables live in ./api-codegen.ts and are tested by
 * ./api-codegen.test.ts (pnpm --filter @workspace/scripts run test).
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runApiCodegenCheckFromEnv } from "./api-codegen";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

process.exit(await runApiCodegenCheckFromEnv(root));
