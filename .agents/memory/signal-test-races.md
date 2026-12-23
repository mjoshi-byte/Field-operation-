---
name: Signal tests in child processes
description: How to write reliable tests that send real signals to a spawned check script (avoid false passes)
---

A marker printed from *inside* a signal handler (e.g. a fake generator's abort listener) is not proof the handler has finished. A signal sent the instant the test sees that marker can be queued behind the handler still running in the child, so it never tests what a "late" signal does — the test passes even when the code under test is broken.

**Why:** a test for repeated Ctrl-C passed against a deliberately broken version (handlers removed after the first signal) until the late signals were delayed ~200 ms after the marker.

**How to apply:** after seeing an in-handler marker, wait a short delay before sending the next signal, keep the fake process's "stopping" window well longer than that delay, and assert the window has not closed yet. Always prove such tests by mutating the code under test and watching them fail.

To test a signal arriving *during synchronous code* (e.g. the workspace put-back), have the child script wrap the fs call it uses, print a marker and block with `Atomics.wait` for ~1.5 s; stdout to a pipe is synchronous on Linux, so the test sees the marker and its signals land mid-block. With no JS listener the default action kills the process immediately, so a removed guard shows up as `signal: 'SIGINT'` instead of the exit code.

**Signals only land between event-loop turns.** Node runs `process.on(signal)` handlers as macrotasks, so a signal sent while synchronous work runs (or during an `Atomics.wait` block) is queued until the loop turns. Code that checks "was I aborted?" after a synchronous stretch never sees such a signal unless it yields first (the API codegen check yields two `setImmediate`s for this). To test a "late" signal deterministically, block the child's thread right after the step and send signals during the block, spaced ~100 ms apart so the kernel does not merge identical ones.
