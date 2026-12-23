---
name: Check-script child process time limits
description: Rule for running child processes from validation scripts so a stuck tool cannot hang or leave orphans
---
Every child process started by a validation/check script must go through the shared time-limited runner in the scripts package (it kills the whole process group and reports "<tool> stalled: ..."). The DB drift check has no child process, so it uses its own whole-check timer (SCHEMA_DRIFT_TIMEOUT_MS).

**Why:** Node's execSync/spawnSync `timeout` kills only the direct child; with `sh -c "a && b"` or pnpm wrappers the real tool keeps running as an orphan after the check gives up.

**How to apply:** When adding a new check that shells out, use the shared runner with a generous limit and add a test with a never-exiting fake command.
