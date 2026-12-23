---
name: Drive resumable uploads through the connector
description: How to push large files to Google Drive from the API server with the Replit connector
---
Start the resumable session through the connectors proxy (POST /upload/drive/v3/files?uploadType=resumable), then PUT each chunk directly to the returned Location URL with plain fetch and a Content-Range header; no auth header is needed. Chunks must be multiples of 256 KB except the last; 308 means "keep going".

**Why:** sending the chunk PUTs through the connectors proxy returned 403 in testing, while direct PUTs to the session URL worked.
**How to apply:** any server code that copies big files (rig media videos up to 1 GB) into Drive.

Also: the old Rig Media Portal wrote rows into the same Sheet, so a Sheet rewrite must keep rows for ICs this app has no uploads for.
