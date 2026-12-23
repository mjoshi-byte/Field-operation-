---
name: Background work on the live app
description: Why long jobs (Drive copies) must run inside the request and never be reset at server startup
---
The published app (autoscale) can start extra server copies or restart at any time. Work started "in the background" after a response can be cut off, and a startup step that resets every in-flight row wipes jobs another copy is still doing.

**Why:** rig media approvals failed with "Saving to Google Drive was interrupted" when QA approved 10 items quickly (December 2026); parallel copies also created duplicate Drive folders.

**How to apply:** do long Drive work inside the request that triggers it; only treat a job as stuck after a generous age (30 min); serialize find-or-create of Drive folders.
