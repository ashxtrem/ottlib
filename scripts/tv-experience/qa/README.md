# Local TV experience QA

Run from the repository root on Windows with Node 22 and a matching better-sqlite3 installation after the workspace build. For playback, put FFmpeg and ffprobe on PATH or set FFMPEG_PATH and FFPROBE_PATH. Each invocation starts the built server on a random loopback port, with a new temporary database and private transcode directory. No library path is accepted. Keep the printed Evidence and Generated media directories until review, then discard those temporary directories. Never share raw screenshots or database files without checking for local identifiers.

```powershell
$qa = 'scripts/tv-experience/qa/run.mjs'
node $qa metrics
node $qa source
node $qa artwork
# Optional external Playwright package directory and installed Chrome
$env:QA_PLAYWRIGHT = 'E:/AI/ott-audit1219/tooling/node_modules/playwright'
node $qa web
```

- **metrics** seeds 10,000 unmatched records from the large manifest. No physical videos, shelves, hidden items or artwork are needed for this list and substring search baseline. Each query records a first observation and 30 subsequent sequential GETs. Inspect metrics.json for nearest-rank p95, median, errors, bytes and combined process RSS. Server time uses Fastify's onResponse hook. HTTP time includes reading the body over loopback and excludes client JSON parsing. Neither measures input latency. A wrong result count fails the run.
- **source** checks a new ordered playback source, real ranged MP4 bytes and converted English sidecar WebVTT. This and the web and phone modes use one generated 16-second title with synthetic probe fields and the default single owner. The full generator also produces unrelated media cases in its temporary directory.
- **artwork** requires the same FFmpeg tools as source. It generates a poster and backdrop in temporary app data and requests two copies each of three Home variants concurrently. It repeats the six requests warm and again after closing and reopening Fastify and SQLite in the same Node process. Inspect artwork.json for status, response time, JPEG length, digest and cache file timestamps. A failed response, inconsistent bytes or rewritten cache file fails the run. This checks a small burst and persistent reuse under idle playback conditions. It does not measure TV frame rate or sustained throughput.
- **web** repeats source and uses a fresh headless Chrome session. It tabs to Play, activates with Enter, waits for video motion, pauses with K, selects English, seeks to three seconds and checks active cue and visible text before returning. It also opens Customize Home from the profile menu at 320 pixels wide and checks for page overflow. Inspect web.json and PNGs. The single start time is diagnostic only.
- **serve** leaves the same one-title fixture running for manual exploration until Ctrl+C. All modes record route patterns, status codes and server times in requests.json on normal shutdown.

## Android

Use only unlocked, already booted disposable clones with clean app data, disabled cloud restore and built debug APKs. On mobile, acknowledge the Android full screen tutorial before the run so it cannot intercept Back. Substitute the actual dedicated serial and AVD name for each example. Do not target an everyday emulator or use an unqualified adb command.

```powershell
$env:ADB = 'E:/programs/androidSDK/platform-tools/adb.exe'
& $env:ADB -s emulator-5580 emu avd name
node $qa tv emulator-5580 TVAuditClone
node $qa mobile emulator-5590 OttAuditClone
```

The script installs once, creates a temporary adb reverse mapping without replacing other mappings, launches the app, enters the loopback URL, browses to a generated movie, checks for media delivery and presses Back. It then restarts the app with all fixture titles marked unmatched and resume positions cleared, verifies the empty Home and All files route, and checks that no stream starts. It leaves the app installed and the emulator running. Use a fresh clone for another run. The mapping is removed in finally. A forced interruption can leave that mapping on the disposable clone.

On mobile the script checks for a clean Home, compares the Movies filter with the visible status bar bounds in the display dump, and opens a poster after returning from Library. Inspect device.json, requests.json and PNGs for focus, actual video and the destination after Back. The TV fixture copies the same video into three distinct movies and three series with one episode each. Two rounds of Right, Right, Left, Left, Down, Up check focused card titles across Recently Added Movies and New Episodes before pressing Center. After connecting, the TV test uses only remote keys. Look for a focused Play or Resume action on details or the selected card on Home after Back. Media delivery does not establish a decoded frame. A visible failure, missing focus or wrong Back target must be reported even when the script exits successfully.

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
