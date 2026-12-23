#!/bin/bash
set -e
pnpm install --frozen-lockfile

# Run `db push` non-interactively. When a schema change is ambiguous (e.g. a
# column rename vs. drop/add, or a data-loss warning), drizzle-kit wants an
# interactive answer. With stdin closed (</dev/null) it fails right away
# instead of waiting, and the timeout is a backstop so this unattended setup
# can never hang on a prompt.
DB_PUSH_TIMEOUT_SECONDS="${DB_PUSH_TIMEOUT_SECONDS:-180}"
push_log="$(mktemp)"
trap 'rm -f "$push_log"' EXIT
push_status=0
CI=1 timeout --kill-after=10 "$DB_PUSH_TIMEOUT_SECONDS" \
  pnpm --filter db push </dev/null 2>&1 | tee "$push_log" || true
push_status=${PIPESTATUS[0]}

# drizzle-kit 0.31 prints the "needs a TTY" error but still exits 0, so check
# its output as well as the exit code.
if grep -q "Interactive prompts require a TTY" "$push_log"; then
  echo "✗ Post-merge setup: 'db push' stopped because the schema change needs an interactive decision (such as a column rename or a data-loss confirmation)." >&2
  echo "  Run 'pnpm --filter @workspace/db run push' by hand in a terminal, answer the prompt, then re-run this setup." >&2
  exit 1
fi

if [ "$push_status" -ne 0 ]; then
  if [ "$push_status" -eq 124 ] || [ "$push_status" -eq 137 ]; then
    echo "✗ Post-merge setup: 'db push' did not finish within ${DB_PUSH_TIMEOUT_SECONDS}s (it was most likely waiting for an answer to a prompt)." >&2
  else
    echo "✗ Post-merge setup: 'db push' failed (exit code ${push_status}). This usually means the schema change needs a decision, such as a column rename or a data-loss confirmation." >&2
  fi
  echo "  Run 'pnpm --filter @workspace/db run push' by hand in a terminal, answer the prompt, then re-run this setup." >&2
  exit 1
fi

# `push` can prompt or apply only part of a change. Fail the setup now if
# anything is still pending, instead of the server later crashing with
# "column does not exist".
if ! pnpm --filter @workspace/db run check-drift; then
  echo "✗ Post-merge setup: the database still has pending schema changes after 'db push'." >&2
  echo "  Run 'pnpm --filter @workspace/db run push' and resolve any prompts, then re-run this setup." >&2
  exit 1
fi
