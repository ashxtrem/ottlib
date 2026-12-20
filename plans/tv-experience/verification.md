# Cross-client verification and release checklist

[Implementation phases](../tv-experience-plan.md) · [Architecture and migrations](architecture.md)

**Baseline at [80b7312](https://github.com/ashxtrem/ottlib/commit/80b7312)** — Tests of existing behavior and acceptance checks for future changes are separate. The following focused checks passed during the post-merge review using the current checkout and its installed dependencies. This was not a clean CI or physical-device run.

| Area | Evidence from this review |
|---|---|
| Git | Fast-forward pull reported up to date. Master and the stabilization branch had identical committed trees. |
| Server | 114 passed across 12 targeted suites including deletion, scan, progress, playback planning, WebVTT, maintenance, logging, stream grants and native contracts |
| Web | 18 passed across pendingPlaybackProgress, subtitleReadiness, subtitleTrack and TrackMenu |
| Android | 230 tests in core/model, network, player and presentation result files, zero failures or skips. Gradle debug Kotlin compilation succeeded for TV and mobile. Some Gradle tasks used the cache. |

All targets and new behavior below remain to be validated. Preserve the existing safeguards while adding UX coverage. Record device and baseline measurements before enabling features.

## 1. Fixtures and devices

- Create disposable, independently restorable libraries. Never exercise deletion, backup restore, permissions changes or mass rematches on a household library. Use generated or licensed clips, mock metadata providers and synthetic profiles.
- **Small** — Empty, single film, four items with no art, a newly scanned unmatched pair Atlas.S01E01 and Atlas.S01E02 sharing a display title, a missing file and all items hidden.
- **Mixed** — Two remakes, alternate provider aliases, conflicting identifiers, title override, theatrical and longer cuts, two equivalent encodes, 100 episodes spanning pages, a special, combined episodes, missing S01E03, absent season finale metadata, renamed file, detached root and restored file.
- **Large** — 10,000 records, 20 shelves, one very large shelf, long names, Unicode and right-to-left labels, more than 60 matches, a fully hidden first page, personalized rows and mixed artwork. Inject a five-second optional shelf delay and one failing row.
- **Playback** — Direct MP4, MKV remux, HLS transcode, unsupported audio, two audio languages, 4K HDR with a 1080p cap, SDR, no keyframes, Unicode paths, missing probe data, external SRT, embedded text, image subtitles, forced and SDH tracks, credits and verified intro ranges.
- **Identity** — Two installations with a repeated movie ID, single unpinned owner, protected owner, adult viewer and restricted child. Two devices on the same profile. Include a pre-#66 APK without ordering, a generation-aware build, expired token, old web tab, changed server address, restored database epoch and both values of localMaintenanceOnly.
- **Hardware** — TV emulator for repeatability and physical low-powered TV/projector plus a second capable device for frame timing, remote key repeat, HDMI, decoder, HDR and sleep tests. Phone at compact width, foldable or posture emulator, split screen and PiP. Web on desktop and narrow layouts, keyboard, touch and available Chrome, Firefox and Safari/WebKit targets. Record unavailable combinations as unverified.
- **Network** — Normal LAN, high latency, client offline, server restart, server asleep, changed server address, interrupted image requests, saturated encoder and missing FFmpeg. Keep these separate from normal performance runs.

## 2. Automated and manual coverage by release

Add tests beside the code they cover. Use Fastify injection and a throwaway database for server contracts, JVM unit tests for shared Android logic, instrumentation for TV and mobile behavior, and component plus browser tests for the web. Reuse the same expected decisions across clients.

| ID | Scenario | Required result |
|---|---|---|
| 0A | Restore a disposable schema 24 snapshot into 26, then rehearse the proposed migrations from 26 and interrupt backfill | Stable file IDs, verified relinks, root reactivation, probe retry limits, playback_generations, shelves and history survive. Running migrations twice makes no further changes. |
| 0B | Pre-#66 and current APKs, cached web build, current and future servers | Preserve v1 file links and authorized playback. Missing detailed status or comparison means read-only native Compare. Old UI cannot bypass server refusals. |
| 1A | Unmatched episodes, stale survivor, disabled folder, concurrent deletion and unverified relink | Existing server regression suites stay green. Weak candidates are comparison-only. Verify original disposable files remain after refusal. Test different cuts separately once edition checks ship. |
| 1B | TV Compare with three candidates, current item removed, non-first survivor, rejected or cancelled removal | Safe initial focus, no activation on key release, only eligible buttons, explicit confirmation, redirect using survivorId, no automatic retry. Web retains Cancel first. |
| 1C | Local-only on and off, TV, phone and web changing profiles or origin during requests | In restricted mode even remote owners cannot maintain. Local management and authorized personal actions still work. In default mode preserve existing LAN behavior. Late requests do not change a new viewer's UI. |
| 1D | AUD-009, failed next page after 0 or 11 visible cards, repeated cursor and rapid focus | Request count stays fixed after failure until deliberate Retry. Exactly one retry, same cursor, stable cards and focus. |
| 1E | AUD-010, 61+ matches, fully hidden first page, altered query mid-fetch | Later matches reachable once on TV and phone. Only latest query wins. No premature no-match action. |
| 2A | Finish on TV, send late ordered phone save, replay and seek backward across the watched threshold | Stale PUT reports applied=false, superseded completion returns 409. Threshold permits backseek. Explicit completion is terminal. One history and queue effect per confirmed completion. |
| 2B | Drop network on pause, stop, pagehide or credits, restart app, retry and switch viewer | Web recovery remains functional. Android persists the newest event, respects generation, does not erase it on late acknowledgement, and never retries as another viewer. |
| 2C | Finish a movie, explicit shelf, episode, gap and collection, including a movie previously played in a shelf | Preview, completion, Watch Next and Continue Watching agree. Explicit single ignores remembered shelf order. Cancel or failed completion prevents automatic advancement. |
| 2D | Mix pre-#66 unordered writes with current ordered saves | Preserve legacy arrival-order behavior and document its limits. An updated player never silently retries a rejected ordered event without order. |
| 2E | Replace source for track change, recovery or expiring grant, then rotate PIN | Source switch retains generation. New play gets a new generation. Protected grants expire within 24 hours, old links fail after rotation and logs contain no credentials. |
| 3A | AUD-011, delay shelves, remove a focused title, refresh during navigation and return from cast | Core cards remain usable. Never steal focus. Restore the nearest valid card even after scroll or cold recomposition. |
| 3B | TV remote without Menu, media keys or long press, then with key repeat enabled | All actions remain accessible. No double activation. Holding a direction stops on release. Back closes only the top layer. |
| 3C | Screen reader, large text, high-contrast focus, reduced motion, bright image, absent art | Correct spoken identity and action, readable controls, visible selection, no clipping, no color-only state |
| 4A | Group large series spanning pages, choose a season, click an exact episode and reopen from Watch Next | Single series card, stable counts, correct episode and resume point. Specials and gaps are explicit. |
| 4B | Switch cuts, change selected encode, rematch, split, merge, rename and reconnect | Preserve compatible timelines and raw history. Never silently transfer an unrelated position. Legacy movie link selects its original file. |
| 4C | Mark season watched, undo membership, hide on TV, use another profile and phone | Confirm affected count. My List follows the profile. Device hiding stays on that TV. Shared shelves stay intact. |
| 5A | Search by IMDb ID, typo, actor, director, alias and language + genre + quality | Exact results rank first. Group cursor, filters, links and Back survive. New scans and corrections update the index. |
| 5B | Small library, repetitive recommendations, hidden items, large shelves, cache eviction | No redundant rows. Empty state is actionable. Cache limits hold. Pending events survive eviction. |
| 5C | Warm cache while server sleeps, then reconnect under a different owner or policy | Only eligible summaries appear. No stale stream opens or unauthorized preview appears. Refresh restores focus. |
| 6A | TV tap skip, hold scrub, timeline, idle commit, Back cancel, hold OK, captions and credits | Preview never seeks playback until commit. No lost event or accidental jump. Panel restores original focus. |
| 6B | Mobile fold, PiP entry/exit, brightness/volume gesture, task switch and OS media controls | No duplicate player, reporting session or audio. Correct posture, controls and episode remain active. |
| 6C | Web fullscreen, browser Back, shortcuts, HLS early end and external subtitles | No false completion. Confirm visible caption text at a known time. No shortcuts while editing text. |
| 6D | Unsupported audio, 4K → 1080p recovery, encoder busy, source replacement and cancellation | Inspect actual encoded resolution and selected codecs. One recovery maximum, correct start position, no abandoned encoder or stale video surface. |
| 6E | AUD-007, compatible H.264 MP4 with two AAC tracks, then an unsupported or damaged index | With a valid index observe actual video copy, chosen audio, segment timestamps and successful seek. With unsafe boundaries verify a controlled fallback. Measure encoder use before and after. |
| 6F | Track delay, Off, language preference, picture modes, subtitle download and burn-in | Selected tracks actually play. Delay applies once. Unavailable formatting is explained. Changes persist only in the chosen scope. |
| 7A | History on two devices, scrub, pause, replay, clear history | No inflated viewing duration or cross-profile disclosure. List and watched state remain intact. |
| 7B | Restricted profile using browse, direct URL, old session, media grant or external handoff | No restricted title or metadata leakage. Policy revision invalidates caches, grants, paired remote access and launcher data. |
| 7C | Pair by QR, revoke, reuse expired code, switch profile and disconnect remote | Only the intended TV accepts allowed commands during the grant. Local physical input still works. |
| 7D | Wake a registered device, invalid target and timeout | One bounded effort, clear Cancel and manual entry. Unsupported browsers do not promise a wake action. |
| 7E | Recap, incorrect marker, manual correction, rescan and display-rate switch | Skip only confirmed ranges. Restored display mode and audio sync on normal exit, error and input switch. |

## 3. Journeys to inspect on each platform

**TV** — Connect by discovery or manual text, select a protected profile, reach Home, select a card, open More, dismiss, Resume, scrub, select subtitles, choose another episode and press Back through the original row. Repeat on a missing title with no Find integration. Verify Watch Next cold launch, refresh, D-pad navigation during a scan and return after sleep. Test with a physical remote without injected text.

**Mobile** — Resume a TV episode on the phone. Fold during playback, enter PiP, reopen, choose another subtitle, dismiss a sheet, finish the episode and inspect Home on TV. Verify the series list in both compact and expanded layouts. Confirm an interruption does not override a newer desktop completion.

**Web** — Open a saved movie URL, inspect a season, choose an edition, return to a filtered grid, refresh with a search query, tab through menus, preview smart-collection results and adjust My List. Test track switching and closing a tab during network loss. Reload an older cached app against the new server.

**Owner** — Review unmatched, uncertain and conflicting identities. Confirm a safe rematch or split and preview its consequences. Run a new scan during backfill. Validate correction, restore and backup behavior. Repeat sensitive operations as a viewer and verify the server refuses them even if stale controls remain visible.

## 4. Performance and release targets

Measure release builds under a documented device, library size, refresh rate, network and cache condition. Capture cold process start, warm navigation and authenticated Home independently. Collect at least 30 observations for common flows and use longer runs before treating a tail percentile as stable. Report sample size, median, p95, errors and memory. Preserve raw traces locally with identifiers removed.

| Metric | Initial target | How to measure |
|---|---|---|
| Home ready for input | Warm p95 ≤ 1 s, cold authenticated p95 ≤ 2.5 s on reference LAN | From Home request to first focused usable card. Report boot and profile picker separately. |
| Optional row isolation | Adding 5 s shelf latency increases first-row time by < 200 ms | Compare paired trials, no request per offscreen shelf on first render |
| Remote response | p95 key-down to visible focus ≤ 100 ms | Trace input and presented frames on real hardware during 200 key moves |
| Scroll and artwork | Standard meets or improves baseline. Cinematic adds ≤ 2 percentage points of missed frames | Compare same rows at native refresh, with image cache cold and warm |
| Playback | Direct first-frame p95 ≤ 2.5 s on reference LAN, no > 10% regression on remux or transcode | From Play to drawn frame, excluding cover. Separate direct, remux, cold transcode and seek. |
| Search | Local server p95 ≤ 250 ms at 10k items, excluding deliberate debounce | Record query, serialization and visible response timing separately |
| Memory and sessions | No persistent growth across 20 browse/play/back cycles or accumulating idle encoders | Compare settled memory, image cache size, decoder count, open requests and server sessions |
| Correctness | Zero unsafe deletions, restricted leaks, ordered completion reversals or wrong-file resumes in supported configurations | Block release on any reproduction regardless of speed |

Use stronger evidence if existing hardware cannot meet an initial speed target. Investigate the cause, record an agreed adjustment or keep the slower feature off. Never relax correctness checks.

## 5. Commands and evidence

To repeat the focused post-merge checks in an existing development checkout, build shared first. This selection leaves snapshot updates off. Run the release checks below on a separate clean checkout with the CI toolchain before publishing.

```powershell
npm run build --workspace @ottlib/shared
npm run test --workspace @ottlib/server -- libraryDeletionService.test.ts playbackProgressService.test.ts nextPlaybackService.test.ts playbackDecider.test.ts playbackPlanner.test.ts streamService.test.ts scanService.test.ts subripWebVtt.test.ts maintenanceGuard.test.ts requestLogging.test.ts streamGrant.test.ts nativeClient.test.ts
npm run test --workspace @ottlib/client -- pendingPlaybackProgress.test.ts subtitleReadiness.test.ts subtitleTrack.test.ts TrackMenu.test.tsx
Push-Location apps/android
try {
    .\gradlew.bat :core:model:test :core:network:test :core:presentation:testDebugUnitTest :core:player:testDebugUnitTest :tv:compileDebugKotlin :mobile:compileDebugKotlin --console plain
} finally {
    Pop-Location
}
```

### Release checks

Run from the repository root in PowerShell during implementation. These commands are planned release checks. Regenerate snapshots only for intentional native contract changes and inspect the diff.

```powershell
npm run build --workspace @ottlib/shared
Push-Location packages/server
try {
    npx vitest run src/routes/nativeClient.test.ts -u
} finally {
    Pop-Location
}
git diff -- contract/fixtures
npm run build
npm test
Push-Location apps/android
try {
    .\gradlew.bat test :tv:assembleDebug :mobile:assembleDebug
} finally {
    Pop-Location
}
```

Run Android instrumentation separately on matching connected targets after adding the suites. Run the browser journeys against a temporary server with an isolated database and media root. Use actual encoded streams for playback validation. Unit tests and APK builds alone cannot establish input behavior, visual performance or codec compatibility.

For each milestone attach the commit, flags, server and client versions, schema version, fixture revision, devices, permissions, trace summary, screenshots with and without artwork, failing cases, unresolved risks and rollback result. Include which tests were simulated or unavailable.

## 6. Rollout and recovery

| Stage | Enable when | Recovery |
|---|---|---|
| Native Compare and paging | 1A–1E pass, policy and survivor handling verified | Force Compare read-only. Keep server checks, verified relinks and profile isolation. Retain bounded paging retries. |
| Explicit queues and Android retries | 2A–2E pass, including mixed clients | Disable detailed decisions and automatic advancement. Preserve generation checks and drain pending ordered writes for their original viewer. |
| Browse refresh | 3A–3C pass and focus timing measured | Disable Cinematic first, then new rows independently. Preserve safe actions and previously stored focus. |
| Catalogue and lists | Migration totals reconcile, 4A–4C pass, legacy projections verified | Switch reads to compatible projections, stop destructive operations, retain mappings and inspect the change journal. |
| Discovery and caching | 5A–5C pass with current policy | Fall back to progressive rows and basic search. Purge affected summaries and indexes without deleting pending progress. |
| Player | 6A–6F pass for each enabled device class | Switch off auto-recovery or restore previous controller separately. Keep session ordering and compatible stream decisions. |
| Household features | Applicable 7A–7E pass | Disable individually, revoke pairing grants, retain parental enforcement and fall back to restricted access if policy is unavailable. |

For corruption, quiesce writers, preserve the current database and event journal, restore a tested compatible backup into isolation and reconcile any newer history before serving. Rotate data epoch and reauthenticate affected clients. A database restore cannot recover deleted video files. Keep backups and rollback artifacts until the migrated release has completed an agreed observation period.
