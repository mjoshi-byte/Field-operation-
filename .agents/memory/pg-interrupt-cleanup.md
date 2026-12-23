---
name: Closing Postgres connections on interrupt
description: Why pg's client.end() is not enough when a check is stopped mid-query, and a test-runner env quirk when spawning test files
---
pg's `client.end()` on a connection with an active query just destroys the socket (no Terminate, no cancel), so the query can keep running on the server. Stopping cleanly means sending a CancelRequest for the backend, then a Terminate, then waiting for the socket to close (bounded).

**Why:** found while making the schema drift check exit cleanly on Ctrl-C/SIGTERM/SIGHUP; a test using a "hold replies after ReadyForQuery" TCP proxy proved client.end() never sent Terminate.

**How to apply:** any script that must release DB sessions on interruption. Also: when a test spawns another *test file* directly, drop `NODE_TEST_CONTEXT` from the env, or the child talks the runner's binary protocol instead of plain text; and once interrupted, refuse to start new child runs, because node:test keeps moving to the next test while the handler cleans up.

drizzle-kit's `pushSchema` runs ~10 introspection queries in parallel over the pool and its progress spinner calls `process.exit(1)` when a query fails, so an interrupt handler that closes connections must take over `process.exit` and swallow the now-expected query errors (including un-awaited ones), and must also close connections that finish signing in after the signal.
