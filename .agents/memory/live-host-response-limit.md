---
name: Live host 32 MB response limit
description: Why large file responses (videos) must be sent in pieces on the published app
---
The published app runs behind Google Frontend (Cloud Run style), which rejects any single response with a Content-Length over 32 MB. Videos played fine in dev but failed instantly on the live app ("This video couldn't play here").

**Why:** dev has no such limit, so the bug only shows after publishing.
**How to apply:** any route that streams stored files must cap Range responses (we use 8 MB pieces) and send whole-file answers over the cap without Content-Length (chunked). Keep this when touching file serving.
