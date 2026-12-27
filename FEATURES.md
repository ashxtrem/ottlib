# Features

Current source features. See [viewing](docs/viewing.md) and [rollout settings](docs/catalogue-operations.md) for availability and limitations.

## Core Library
- [x] Folder scanning — one or more root folders, recursive, respects a configurable ignore-list (junk dirs, sample/extras folders)
- [x] Configurable file extensions — which extensions count as "movies" (default mp4/mkv/avi/mov/m4v/wmv/flv/webm)
- [x] Filename/title parsing — strips resolution/codec/source/group tags, extracts year, falls back to folder name
- [x] Metadata matching — TMDb primary, OMDb fallback, confidence-scored, Hollywood + Bollywood coverage
- [x] Poster/backdrop caching — downloaded once to local disk, served locally (works offline after first fetch)
- [x] Manual title override + re-match — fix a bad auto-match from the movie detail page
- [x] Unmatched movies still listed — never hidden just because metadata lookup failed
- [x] Missing-file detection — soft-marks movies whose files disappear from disk, without deleting history; a failed/disconnected scan root doesn't wipe existing records
- [x] Duplicate copy comparison — counts other copies of a title and provides a read-only technical comparison table

## Scanning & Automation
- [x] Manual "rescan now" trigger
- [x] Scheduled rescans — cron-based, configurable, enable/disable toggle
- [x] Scan status/progress — live progress banner, scan history log
- [x] No overlapping scans — a second trigger just returns the in-progress run

## Browsing UI
- [x] Library grid — poster wall, responsive (desktop → phone)
- [x] Search by title
- [x] [Ask OttLib](docs/ask-ottlib.md) on web, Android TV and mobile with editable voice input, streaming library and discovery results, per-profile memory, history and private search. Codex is the live-tested provider. Claude and Antigravity have separate readiness checks.
- [x] Filter by watched/unwatched, genre, actor, and minimum rating
- [x] Sort (title/year/date added)
- [x] Movie detail page — backdrop, poster, plot, cast, genres, rating, runtime, and IMDb link
- [x] Watched marks and resume positions follow the selected profile across devices.
- [x] Dark mode (Tailwind `dark:` variants)
- [x] Hidden titles follow the profile on the web and stay on the individual Android device.
- [x] Recommendations ("More like this" on the title page, web and Android) — scores the matched library by weighted genre overlap, shared top-billed cast, franchise/sequel match and (when a TMDb key is set) TMDb's own recommendations, with a one-line reason per title. Pick one to jump straight to it; hidden titles are left out
- [x] Compare copies on web and TV. Permanent deletion requires server permission, an eligible surviving copy and confirmation. Mobile has no deletion control.

## Catalogue and profiles
- [x] Grouped catalogue API with series, seasons, episodes, versions, unresolved files and legacy file lookup
- [x] Profile My List, Home preferences, search, saved filters and season watch updates
- [x] Owner review and correction of title grouping and shared timelines
- [x] Optional server services for viewing history, restricted profiles, remote pairing and reviewed markers. Client support varies.

## Playback
- [x] Built-in web player, local PC player handoff and direct streaming
- [x] FFmpeg remux and transcoding for supported sources and clients
- [x] Ordered progress, pending saves and explicit series and shelf playback decisions
- [x] "Show in folder" — highlight the file in Explorer as an alternative to auto-launch
- [x] LAN playback (PC-to-PC) — `.m3u` handoff so another computer's browser opens it in a registered player
- [x] Android native playback — `intent://` link opens the file straight into VLC/MX Player's app chooser, with an in-browser fallback if no player claims it
- [x] Byte-range streaming — real seeking/scrubbing support, `HEAD` support, proper `206`/`416` handling

## Android TV App (`apps/android`)
- [x] Server discovery over mDNS (`_ottlib._tcp`) with manual address fallback; reconnects to the last server on launch
- [x] Remote-first browsing — Home rows (Continue watching, Recently added, Unwatched, shelves, genres), Library grid with sort/show/genre/type filters, Search
- [x] Movie details — artwork, metadata, cast, video/audio/subtitle track summary, mark watched
- [x] Built-in Media3 player — direct play of the existing byte-range stream, FFmpeg audio fallback (DTS/TrueHD), side-loaded external SRT/ASS/VTT subtitles, audio/subtitle track switching, ←/→ seek shortcuts
- [x] Resume position — profile progress saved while playing, "Continue watching" on Home and in the Android TV Watch Next row
- [x] Preferred audio and subtitle language
- [x] Remote skip controls — adjustable skip back/forward (default 10s/10s), quick taps add up into one seek, holding → / ← accelerates, ⏩/⏪ media keys
- [x] Picture modes — Fit, Zoom (pan & scan), Stretch, Smart fill (half trim, half stretch), forced 16:9 / 4:3 / 2.39:1; hold OK during playback, live preview, remembered per title; subtitles stay on screen in Zoom
- [x] "Play in another app" escape hatch for formats the built-in player can't handle
- [x] Optional unified TV controls, decoder recovery and display refresh matching

## Android phones and foldables
- [x] Adaptive layouts, touch gestures, picture-in-picture and tabletop playback

## Settings
- [x] Library access PIN, profile PINs, local-only maintenance and database backups
- [x] Scan folder management — add/remove roots
- [x] Extension & ignore-pattern management
- [x] TMDb/OMDb API key management — masked on read, safe partial updates
- [x] Rescan schedule (cron) configuration
- [x] Server info panel — shows LAN IP:port to type into your phone
- [x] Port/app-data path config (bootstrap-level, restart required)

## Torrent Search (optional, off by default)
- [x] Settings toggle — hidden everywhere and torrent routes answer 404 until switched on
- [x] qBittorrent WebUI connection settings — masked password, connection test, and Python/search-plugin health guidance
- [x] Search enabled qBittorrent movie plugins — release quality tags, engine-aware deduplication, library ownership/missing-file badges, and result sorting
- [x] One-click qBittorrent handoff — supports magnet and HTTP(S) torrent URLs with configurable category and save path

## Limits
- Designed for a trusted home LAN. Profiles share one library.
- iOS uses the browser. Codec support and display switching depend on the hardware.
- Older clients can send unordered saves and may lack support for restricted profiles.
