# Local TV experience QA

Run from the repository root on Windows with Node 22 and a matching better-sqlite3 installation after the workspace build. For playback, put FFmpeg and ffprobe on PATH or set FFMPEG_PATH and FFPROBE_PATH. Each invocation starts the built server on a random loopback port, with a new temporary database and private transcode directory. No library path is accepted. Keep the printed Evidence and Generated media directories until review, then discard those temporary directories. Never share raw screenshots or database files without checking for local identifiers.

```powershell
$qa = 'scripts/tv-experience/qa/run.mjs'
node $qa metrics
node $qa source
# Optional external Playwright package directory and installed Chrome
$env:QA_PLAYWRIGHT = 'E:/AI/ott-audit1219/tooling/node_modules/playwright'
node $qa web
```

- **metrics** seeds 10,000 unmatched records from the large manifest. No physical videos, shelves, hidden items or artwork are needed for this list and substring search baseline. Each query records a first observation and 30 subsequent sequential GETs. Inspect metrics.json for nearest-rank p95, median, errors, bytes and combined process RSS. Server time uses Fastify's onResponse hook. HTTP time includes reading the body over loopback and excludes client JSON parsing. Neither measures input latency. A wrong result count fails the run.
- **source** checks a new ordered playback source, real ranged MP4 bytes and converted English sidecar WebVTT. This and the other client modes use one generated 16-second title with synthetic probe fields and the default single owner. The full generator also produces unrelated media cases in its temporary directory.
- **web** repeats source and uses a fresh headless Chrome session. It tabs to Play, activates with Enter, waits for video motion, pauses with K, selects English, seeks to three seconds and checks active cue and visible text before returning. Inspect web.json and PNGs. The single start time is diagnostic only.
- **serve** leaves the same one-title fixture running for manual exploration until Ctrl+C. All modes record route patterns, status codes and server times in requests.json on normal shutdown.

## Android

Use only unlocked, already booted disposable clones with clean app data, disabled cloud restore and built debug APKs. On mobile, acknowledge the Android full screen tutorial before the run so it cannot intercept Back. Substitute the actual dedicated serial and AVD name for each example. Do not target an everyday emulator or use an unqualified adb command.

```powershell
$env:ADB = 'E:/programs/androidSDK/platform-tools/adb.exe'
& $env:ADB -s emulator-5580 emu avd name
node $qa tv emulator-5580 TVAuditClone
node $qa mobile emulator-5590 OttAuditClone
```

The script installs once, creates a temporary adb reverse mapping without replacing other mappings, launches the app, enters the loopback URL, browses to Atlas QA, checks for media delivery and presses Back. It then restarts the app with the same title marked unmatched, verifies the empty Home and All files route, and checks that no stream starts. It leaves the app installed and the emulator running. Use a fresh clone for another run. The mapping is removed in finally. A forced interruption can leave that mapping on the disposable clone.

Inspect device.json, requests.json and PNGs for focus, actual video and the destination after Back. TV navigation sends Right and Left and uses Center for recognized focused controls. A tap fallback does not establish remote-only accessibility. Media delivery does not establish a decoded frame. A visible failure, missing focus or wrong Back target must be reported even when the script exits successfully.

For changed UI, inspect failure.png and the last device.json nodes before adjusting the title, play or Connect selectors in device.mjs. To inspect the same disposable clone manually, start serve and substitute its printed port below. Re-enter the new address in Connect. Never select a discovered server.

```powershell
$serial = 'emulator-5580'
$port = 23456 # replace with serve port
& $env:ADB -s $serial reverse --no-rebind "tcp:$port" "tcp:$port"
# Only after the mapping succeeded
& $env:ADB -s $serial shell uiautomator dump /sdcard/ottlib-check.xml
& $env:ADB -s $serial shell cat /sdcard/ottlib-check.xml
& $env:ADB -s $serial shell input keyevent DPAD_CENTER
& $env:ADB -s $serial shell input keyevent BACK
& $env:ADB -s $serial reverse --remove "tcp:$port"
```

These smoke runs cover a subset of plans/tv-experience/verification.md. They do not qualify release performance, hardware codecs, migration, offline recovery, identity or destructive operations.
