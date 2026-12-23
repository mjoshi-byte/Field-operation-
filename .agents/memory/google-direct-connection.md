---
name: Google direct connection
description: Why Gmail/Drive/Sheets go through the app's own Google OAuth token instead of Replit connectors
---
All three Replit Google connections (Gmail, Drive, Sheets) went "Token validation failed" at once on 2026-12-17 and reconnect showed "Connection Failed" repeatedly. The user approved connecting directly with the app's own Google sign-in keys.

**Why:** reconnect could not be fixed from code; the company-approved OAuth client was the only path left.
**How to apply:** any new Google API call must go through googleFetch so it uses the admin-connected token. Connecting only works on the live app (dev preview URL is not a registered redirect URI). If Google says "API not enabled", the Gmail/Drive/Sheets APIs must be enabled in the Google Cloud project that owns the client keys.
Company Workspace returned "access_not_configured / Account Restricted" for the sign-in OAuth client, so the user created a separate Google API client (own secrets) for the Gmail/Drive/Sheets connection; sign-in keeps the old client. If it is still restricted, IT must mark that client ID Trusted.

2026-12-22: the in-app connect kept landing on the blocked company account, so the user connected a personal Gmail (testinstawork1@gmail.com) through the Replit Gmail/Drive/Sheets integrations instead; googleFetch now falls back to the connectors proxy when no in-app account is connected. Verified in dev: Gmail send, Drive folder/Sheet setup, resumable upload (start via proxy, PUT straight to session URL) all work.
**How to apply:** a personal account through the integration only has drive.file scope, so it can only see folders/files the app itself created; never point it at the company folder ids.
