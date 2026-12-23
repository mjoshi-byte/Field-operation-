---
name: Gmail rejects undisclosed-recipients
description: Gmail API send/draft returns 400 "Invalid To header" for "To: undisclosed-recipients:;"; failed FO emails are retried automatically
---
Gmail API (via connectors proxy) rejects any message with `To: undisclosed-recipients:;`, even with 2 Bcc addresses. Omit the To header entirely and put everyone in Bcc (folded lines, batches) — that sends fine for 381 recipients (re-verified with a 90-address draft on 2026-12-16).

**Why:** all FO bulk emails failed in production in December 2026 with "Invalid To header". The fix was in code from 15 Dec 3:48 PM IST, but prod kept failing until republished — "emails still failing" usually means prod runs old code.
**How to apply:** any Bcc-only email code; test header variants with drafts.create + delete instead of sending to real people. New-item emails save unreached addresses and retry them every 10 min for 72h; older failed rows (no saved addresses) are never auto-resent — ask the user before resending to real FOs.
