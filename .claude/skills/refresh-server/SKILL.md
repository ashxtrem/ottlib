---
name: refresh-server
description: Pull the latest master into the OttLib root checkout (E:\AI\lib) and restart the local production server on it. Use when the user says "/refresh-server", "pull master in root and restart the server", "update and restart the local server", or "restart the server".
---

# Refresh server

Updates the root checkout (not a worktree) and restarts the local OTTLib server (port from `config/config.json`, default 8081).

1. **Pull in the root checkout** (`E:\AI\lib`, never in a worktree). Root may hold uncommitted local edits (e.g. `package-lock.json`); leave them alone.
   ```bash
   cd /e/AI/lib && git status -sb | head -3 && git pull --ff-only origin master
   ```
   If the root is not on `master`, or the pull would overwrite local edits, stop and tell the user. Never push from root; master is PR-only.
2. **Stop the server** (kills only the `node` process listening on the configured port):
   ```bash
   powershell -NoProfile -ExecutionPolicy Bypass -File scripts/stop-server.ps1
   ```
3. **Start it hidden** (`npm start` = build, then `node packages/server/dist/index.js`; output goes to `data/logs/server-startup.log`):
   ```bash
   wscript //nologo scripts/start-server-hidden.vbs
   ```
4. **Verify.** The build takes about a minute. Wait, then check the log shows `Server listening` and the port answers:
   ```bash
   sleep 60; tail -5 data/logs/server-startup.log; curl -s -o /dev/null -w "%{http_code}\n" http://localhost:8081/
   ```
   Expect `200`. If not, read the log for the build error and report it.

Run steps 2–4 from `E:\AI\lib` (the scripts resolve the project root from their own location). Report the pulled commits and the HTTP status.
