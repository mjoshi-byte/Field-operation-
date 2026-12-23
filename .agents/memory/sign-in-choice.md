---
name: Sign-in choice
description: Why this app uses its own email + password sign-in gated by the admin-managed People list (no Replit sign-in, no Instawork OAuth)
---
People an admin adds on the People page sign in with email + password (admin-issued temporary password, changed at first sign-in). This replaced the earlier email-only sign-in at the user's request (December 2026). Email codes remain as the forgot / no-password path.
**Why:** The user does not want anyone sent to a Replit page or needing a Replit account. Instawork OAuth (org standard for outside users) was offered but the user never provided keys.
**How to apply:** Never re-add a Replit sign-in redirect. The published app must be Public visibility; the People list is the real gate. Never send hashes in person rows — they live in a separate table.

Google sign-in was added in December 2026 after the user confirmed their company approved it (the org auth guide lists Google as out of scope by default). Keep it gated by the People list; do not remove it or re-question it.

2026-12-18: user switched back to **email-only sign-in for everyone, admins too** (no code, no password, no email sent), after being warned that anyone knowing a listed email can sign in as that person. Google sign-in stays. Don't re-add the password/code screens unless the user asks.
