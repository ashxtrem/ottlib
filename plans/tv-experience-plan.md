# Ottlib TV experience and cross-client implementation plan

**Revision after [PR #66](https://github.com/ashxtrem/ottlib/pull/66)** — Based on master at [80b7312](https://github.com/ashxtrem/ottlib/commit/80b7312), SQLite schema 26 and native API v1. The stabilization work is merged. The roadmap below proposes the remaining changes. TV leads the interaction design. Mobile and web share viewing behavior.

**Outcome** — From the couch, a viewer can identify the exact episode, resume the right cut, find something new and recover from playback trouble with a remote. Opening the same profile on a phone or browser preserves that intent. Management controls reflect the server’s access policy and destructive actions require deliberate confirmation.

[Architecture, API contracts and migration sequence](tv-experience/architecture.md) · [Release tests, metrics and rollback](tv-experience/verification.md)

## What changed after stabilization

The [stabilization plan](audit-stabilization-plan.md) covered four P0 and nine P1 findings. The merged tree contains those changes. Keep the following as regression coverage and build on their contracts. A merge does not establish which build is running in a household.

| Audit findings | Already on master | Remaining work |
|---|---|---|
| AUD-001–004, 017 | Verified duplicate removal, explicit relink, root reactivation, bounded probe retries, resumed matching, unambiguous filename episode labels | TV Compare parity and safe focus, structured identity, grouped shows and edition-aware checks |
| AUD-005, 006, 014 | Unicode delivery headers, enforced video height cap, forced decoder fallback and web SRT conversion | MP4 audio efficiency, controller and recovery UX, real-device verification |
| AUD-008, 015, 016 | Viewer-scoped Android edits, ordered playback generations, protected Watch Next updates and web pending saves | Android durable recovery, explicit queue policy and edition continuity |
| AUD-012, 013 | Optional server-local maintenance, request-log redaction and expiring PIN-protected media links | Native maintenance status, new route classifications, restricted profiles and cache boundaries |

**Four P2 findings remain in scope.** Address AUD-009 (repeated failed pagination) and AUD-010 (60-result Android search) in phase 1, AUD-011 (Home waits for optional rows) in phase 3 and AUD-007 (MP4 audio changes can encode video) in phase 6. The MP4 change can ship earlier as an independent server patch. Avoid a second stabilization project.

## 1. Delivery decisions

- Keep Fastify, SQLite, TypeScript, React with Tailwind, Kotlin, Compose and Media3. Add server services and read models incrementally. Keep one shared Android implementation of business logic and separate TV and touch screens.
- Keep the current dark TV palette, cyan focus border, focused-card enlargement, seek previews, two-OK resume path and device-local hiding. Keep mobile's adaptive layouts and the web app's library management tools.
- Use a text-first **Standard** TV Home by default. **Cinematic** remains opt-in until measured on the BenQ GP01 or equivalent constrained hardware. Earlier work removed full-screen blending for performance. Never start playback for a hero preview.
- Present one movie or series per browse card. Let viewers choose editions and files inside details. Maintain direct file links, search by filename for administrators, legacy shelves and playback endpoints.
- Treat a browsing order and a request to play a list as different user actions. A movie ends at recommendations by default. Consecutive episodes can advance. An explicit playlist can advance in its declared order.
- Preserve the merged maintenance policy. With localMaintenanceOnly enabled, even the owner profile cannot manage the library from a remote TV. Use server permission and verified copy eligibility together. Default focus to a safe action. Mobile gains no file-deletion surface.
- All new experiences must work without provider credentials. Missing art, absent episode names, an empty library, a single title, a large collection and a sleeping server are normal states.

The earlier [Android browsing](android-browse-polish-plan.md), [web browsing](web-browse-polish-plan.md), [scrubbing](tv-seek-preview-plan.md), [web player](web-player-plan.md), [profile](android-profiles-plan.md) and [copy comparison](compare.md) plans describe existing behavior. This proposal revises automatic queue creation and optional TV artwork, and adds cut identity to the existing copy checks when available. Preserve other shipped behavior unless specified below.

## 2. Delivery map

Each numbered work item is a reviewable change or small series of changes. Ship server support before enabling clients. A phase ends when its exit checks and the corresponding [release tests](tv-experience/verification.md) pass. Estimates are engineering weeks for one experienced contributor covering all clients, including tests. Re-estimate after the baseline and catalogue rehearsal.

| Phase | Outcome | Depends on | Estimate |
|---|---|---|---|
| 0 | Baselines, fixtures and rollout controls | Current mainline | 0.5–1 |
| 1 | Safe TV Compare, maintenance visibility and paging | 0 | 0.5–1 |
| 2 | Explicit queues and Android pending saves | 1 | 1.5–2.5 |
| 3 | Responsive Home, navigation and simpler details | 1, integrate 2 for playback | 2–3 |
| 4 | Grouped catalogue, episodes, editions and My List | 1–2 and 3 for final UI | 4–7 |
| 5 | Search, personalized rows, cache and artwork | 3–4 | 3–5 |
| 6 | Unified TV controls, MP4 audio and recovery | 2, 4 for episodes and editions | 2.5–4.5 |
| 7 | Household controls, companion features and advanced playback | Relevant parts of 4–6 | 5–9 |
| 8 | Hardware validation, staged rollout and cleanup | Required for each enabled feature | 1–2 |

**Estimated remaining effort** — 4.5–7.5 engineering weeks through phase 3, 14–24 through phase 6, or 20–35 including all extensions and final hardening, sequentially. These are cumulative ranges. The reduction from 21.5–37 weeks reflects merged work. Catalogue migration and hardware validation remain the largest uncertainties.

**Release sequence** — Ship TV Compare and paging independently. Start progressive Home as soon as phase 1 is stable, alongside the phase 2 queue work. Integrate both before enabling direct Play on a card. Begin the grouped read model before switching navigation. Ship household features separately after the viewing experience passes its release checks. Phase 8 checks apply to every release.

## 3. Phase 0 — Establish the baseline

- [ ] **0.1 Reproduce the journeys.** Use a disposable library with both real licensed artwork and missing artwork. Capture Home → details → play → Back, server/profile switch, large grid, search, track change, episode completion, recovery and a rescan. Record each client's current behavior and timing. Keep existing dirty working-tree files out of this work.
- [ ] **0.2 Create shared test data.** Add deterministic fixtures for identical series names, mixed provider IDs, two cuts, missing episodes, specials, loose files, multiple profiles, long translations, Unicode paths, disconnected drives and duplicate candidates. Keep generated media out of Git. Use fake clocks and stub external providers in CI.
- [ ] **0.3 Add capability discovery and operational controls.** Record the existing maintenance and playback contracts first. Add per-client rollout switches and privacy-safe timing. Introduce capability discovery with the first feature that needs it, leaving native read-only Compare and paging independent of new server deployment. Preserve the existing default experience when contacting an older server. Add before/after traces for first useful Home row, player first frame and remote response.
- [ ] **0.4 Record a compatibility snapshot.** Preserve the current v1 fixtures. Include a pre-#66 build, a #66-compatible build and a cached web client in the compatibility matrix. Rehearse the existing pre-update SQLite backup and restore on a copy.

**Exit** — The team can repeat the same journeys, compare measurements by client and disable a proposed feature without reverting the database.

## 4. Phase 1 — Close TV Compare and paging gaps

- [ ] **1.1 Ship safe initial focus first.** In [CompareScreen.kt](../apps/android/tv/src/main/kotlin/dev/ottlib/tv/ui/compare/CompareScreen.kt), replace firstDelete with Back or a safe version action. Keep the screen useful in read-only mode. Restore focus after confirmation, refusal, a removed item or a refresh. Keep permanent-delete warnings and Cancel first. Use this change even on older servers.
- [ ] **1.2 Show effective maintenance permission.** Mirror MaintenanceStatus in core/model and add GET /api/maintenance/status to core/network. Refresh on connection, resume and server change. Reflect canMaintain in TV and mobile Sync, metadata, shared profile operations and restricted handoffs. Explain how to use the server PC. Preserve permitted watch and profile changes. Recheck 403 responses even after a successful status read.
- [ ] **1.3 Align native Compare with web.** Use the [detailed comparison](../packages/server/src/routes/library.ts) and confirmed deletion response in CompareViewModel and DetailsViewModel. Keep weak candidates comparison-only. Require both canMaintain and membership in deletableIds. Use survivorId for navigation when the viewed file was removed. Never pick the first remaining candidate. For missing or incompatible status/details, keep Compare read-only. Leave mobile without deletion controls.
- [ ] **1.4 Fix AUD-009.** [LibraryViewModel](../apps/android/core/presentation/src/main/kotlin/dev/ottlib/core/presentation/library/LibraryViewModel.kt) can auto-page after failure while a cursor survives and fewer than 12 visible items remain. Stop both automatic and focus-driven fetches on error. Provide a separate Retry action retaining the cursor and prior cards. Guard repeated cursors and permit one in-flight request per query. Keep WatchViewer checks and request revisions.
- [ ] **1.5 Fix AUD-010.** Replace the single limit=60 request in [SearchViewModel](../apps/android/core/presentation/src/main/kotlin/dev/ottlib/core/presentation/search/SearchViewModel.kt) with cursor paging. Cancel old searches, retain recents, respect device hiding and advance through hidden pages with a bounded budget and Load more. Connect the TV grid and mobile list to near-end fetch and accessible retry. Handle all-hidden, empty query and no-match separately.
- [ ] **1.6 Preserve merged fixes.** Add native fixtures for maintenance status, comparison-only, confirmed survivor and denial. Keep filenameEpisode and existing display titles as the fallback. Add an accessible episode label only if missing. Defer structured catalogue fields to phase 4. Reuse the existing server guard and profile-scoped edits.

**Client impact** — TV and phone share maintenance status and paging state. Only TV needs the new Compare interaction. Web already uses detailed comparison and pending-save recovery. Verify permission changes, keyboard focus, filtered pagination and redirect behavior there. No schema migration is required for this phase.

**Exit** — TV initially focuses a safe control. Selecting an ineligible candidate cannot remove it. A remote owner on a restricted server sees the same restriction as other LAN viewers. Result 61 is reachable. A failed cursor request waits for explicit Retry, even with zero visible cards.

## 5. Phase 2 — Use existing progress ordering for explicit queues and Android recovery

- [ ] **2.1 Preserve API v1.** Use the merged startProgress, progressGeneration and order fields. Keep the existing first-start, fallback, seek, threshold and terminal completion behavior. Add regression cases for identical numeric IDs across servers, late responses and generation replacement. Do not create a parallel session API.
- [ ] **2.2 Make playback intent explicit.** Replace result-list traversal in Android PlaybackSequence and the web shelf inference with single, series, collection and ordered-shelf entry contexts. Extend NextPlaybackService once for preview, threshold, credits and completion. Use the same decision in useUpNext, CreditsController, end screens, Continue Watching and Watch Next. Preserve existing /next behavior for clients omitting the new context.
- [ ] **2.3 Keep the viewer in control.** Show the exact episode, image, runtime, countdown and Cancel. Respect autoplay-off, still-watching, skip-credits and manual completion behavior. Pause early countdowns when paused. Cancel on navigation, supersession, missing content or failed completion. Restore focus when the countdown disappears.
- [ ] **2.4 Add durable Android retries.** ProgressReporter currently launches best-effort saves. Persist the latest ordered payload before dispatch in core/data and retain explicit completion across process death. Expose pending, retry and discard states on TV and phone. Retry for the same viewer before starting a new generation, using the web recovery behavior as the reference. Keep the existing web localStorage queue and test its interaction with explicit queue context. A temporary storage failure must be visible to the viewer.
- [ ] **2.5 Reconcile accepted state.** Reuse PlaybackProgressPublisher and watched-edit revisions. Refresh Home, details, grid and launcher from accepted state only. A rejected stale event must never advance the queue. Preserve the distinction between a rewatch, a manual watched mark, dismissal from Continue Watching and hiding on this device.

| Entry point | On completion |
|---|---|
| Series episode with a known consecutive successor | Offer it and count down when enabled |
| Episode with missing or uncertain successor | Explain the gap and require an explicit choice |
| Movie from Home, search, library or recommendations | End on related titles, no automatic playback |
| Collection opened for browsing | Offer the next owned part, surface gaps |
| User selected Play all on an ordered shelf | Follow that sequence, show when a file is unavailable |
| External player without reliable progress | Record handoff only, never infer completion |

**Client impact** — TV remote Back and Stop, mobile PiP/background/rotation, and web pagehide, reload and duplicate tabs must obey the same session rules. Web keeps its HLS false-end protection. The launcher should show only the current permitted profile.

**Exit** — For generation-aware clients, a late phone update cannot resurrect a movie finished on TV. Document the legacy arrival-order limitation. Pending progress survives a process restart and syncs for the same profile. A search result never silently starts the next unrelated movie. The two-press path still works.

## 6. Phase 3 — Refresh browsing before the catalogue migration

- [ ] **3.1 Fix AUD-011 by loading Home progressively.** Publish Continue Watching and recent titles as each becomes ready. Reserve row order, preserve stable focus and load nearby optional shelves and genres independently. Keep the last good response during refresh. Show row-level errors and Retry. A slow shelf never blocks a playable card.
- [ ] **3.2 Give Home a clear hierarchy.** Add wide Continue Watching cards with a backdrop or episode still, title, episode, time left or Up next and a visible progress bar. Use portrait posters elsewhere. Give missing-art cards an intentional styled fallback with one title, relevant date or episode, and consistent spacing. Handle image errors as well as absent URLs.
- [ ] **3.3 Build the TV hero.** Update title and summary on focus immediately. After roughly 250 ms of settled focus load optional logo, overview and small right-side art from cache or one cancellable request. Keep height stable. Show year, runtime, rating, genre, useful audio/quality hints and a short synopsis within the available space. Reduce detail on long titles. Disable art transitions for reduced motion and Standard mode.
- [ ] **3.4 Simplify details.** Keep a readable left text column with optional backdrop. Put Resume or Play first, Start over when applicable, My List when supported and More. Secondary actions include watch state, versions, tracks, external player, file information, device hiding, Find and permitted metadata actions. Show missing-file alternatives first when Play is disabled. Move cast, episodes, collections and recommendations into full-width rows below.
- [ ] **3.5 Improve navigation.** Retain Home, Library and Search until grouped routes exist. Move Settings, hidden titles, updates and manual Sync under the profile menu, including single-profile installs. Show manual Sync only when permitted. Keep scan progress and errors discoverable. After phase 4 enable Home, Movies, Series, My List, Search and Profile. Preserve access to all files and unmatched items.
- [ ] **3.6 Define the remote contract.** OK opens details, optionally resumes a Continue Watching card in one press. A dedicated Play or Play/Pause key on a playable card starts that item. Hold OK opens quick actions with Resume, Start over, Details, Remove and Mark watched as applicable. Provide the same actions without holding. Consume key release once. Accelerate held directional browsing and stop at boundaries.
- [ ] **3.7 Restore focus deterministically.** Save destination, filters, row ID, item ID and scroll anchor. Scroll until composed, then request focus. If the card disappeared, focus its nearest sibling, adjacent row or navigation. Back dismisses overlays first, then returns to the invoking item from a child, jumps to top in a deep root grid, then Home, then exits. Returning from a child must not jump to top.
- [ ] **3.8 Accessibility pass.** Add large-text and reduced-motion settings, semantic names including progress and selected state, visible focus for every control, non-color status indicators, remote-accessible alternatives to gestures, and predictable text-field Up/Down behavior. Localize new strings. Test bright art, long titles and transient overlays.

**Mobile** — Use the same feed, progress and actions. Preserve the existing picked hero, touch-sized bottom sheets, two-pane layouts and width/posture switching. Keep Library as a compact destination with Movies and Series filters. Use a rail on wider windows. Keep settings reachable and avoid duplicating destinations in a narrow bar.

**Web** — Refactor useHomeRows into independent queries with stable keys. Keep hover preview, keyboard shortcuts, responsive grids, browser Back, URL filters, web-only trailers and owner workflows. Put secondary actions into accessible menus and preserve focus on dismissal. Keep fetching in hooks and styles in Tailwind.

**Exit** — A five-second shelf delay leaves Home interactive. Ten successive Details → Back cycles restore the same card. A rescan or artwork arrival never steals focus. Compare Standard and Cinematic on real hardware before enabling the latter.

## 7. Phase 4 — Group movies, series and versions

- [ ] **4.1 Build a read-only catalogue first.** Reuse the merged filenameEpisode parser, expose structured season, episode and confidence on new browse records, and avoid repeating suffixes already present in display titles. Group accepted matches before pagination. Resolve movies, series, seasons, episodes, candidate editions and individual files. Keep unresolved files accessible separately. Compare grouped counts and next-item choices with the legacy library before switching reads.
- [ ] **4.2 Introduce stable catalogue identities.** Follow the staged migration in the architecture. Reuse migration 025 file identities and explicit relinking. Backfill in resumable batches and maintain projections on scan, confirmed relink, rematch, split, merge, missing, restored and removed files. Preserve generation ordering from migration 026 across the transition. Provide owner-facing mismatch reports and manual confirmation for ambiguous changes.
- [ ] **4.3 Build series details.** Add show art, synopsis, Resume S02 E05, season selector, episode stills, episode titles, times, progress, watched counts, specials and gaps. Support previous/next episode and explicit mark season watched/unwatched with count and confirmation. Do not invent names or list a missing finale without evidence.
- [ ] **4.4 Resolve versions.** Offer a recommended playable version and an explicit picker with cut, resolution, HDR, audio, subtitles and size. Prefer the last selected compatible edition. Respect capability and playback limits. Keep distinct timelines separate. Require equivalent verified cut identity for removal when catalogue editions are enabled. Ask before changing cuts or falling back across uncertain matches.
- [ ] **4.5 Implement My List.** Add a private per-profile list of logical movies and series. Support add/remove from cards and details, stable ordering, pagination, unavailable state and undo. Preserve existing shared shelves and their order. Keep distinct semantics for a collector's list and an explicit Play all queue.
- [ ] **4.6 Connect grouped navigation.** Turn on the new TV tabs, A–Z jump in title order, per-section remembered filters and counts. Route card selection to the correct title, series or exact episode. Use one Continue Watching item per series, prioritizing the most recent deliberate resume before an inferred next episode. Keep other in-progress episodes accessible within the show.
- [ ] **4.7 Preserve identity outside browsing.** Update Watch Next program type, stable keys, episode metadata and deep links. Verify profile, server and access again on launch. Provide compatibility redirects from existing IDs. Keep per-device hidden titles across the transition using alias mappings.

**Mobile** — Add series and edition routes behind shared ViewModels. Use a season selector above a touch episode list on compact screens and side-by-side selection where width permits. Keep the selected episode and playback alive across folding. Add My List without exposing destructive administration.

**Web** — Add bookmarkable series, season and My List routes, grouped filters in Library and an owner file view. Retain /movie/:id, /watch/:id, shelf URLs, metadata review and Compare. Allow desktop bulk correction with a preview of changes. Narrow layouts use sheets and a stacked episode list.

**Exit** — One show with 100 episodes across multiple pages yields one browse card. Cuts remain distinct, missing episodes prompt, library rematches retain attributable history, and old links play the intended file. Every migrated file reconciles before cutover.

## 8. Phase 5 — Discovery, cache and artwork

- [ ] **5.1 Add the Home feed.** Use phase 0/3 traces to compare progressive requests with a bounded server response for the first rows and paged optional row previews. Adopt the feed when it reduces requests or payload without delaying first interaction. Retain the progressive fallback for older servers.
- [ ] **5.2 Personalize rows.** Default order is Continue Watching, Recently Added Movies, New Episodes, My List, Because You Watched, Unwatched Picks, Collections, Short Movies, 4K HDR, custom shelves and genres. Reuse the recommendation service. Explain each personalized pick, deduplicate by logical identity, suppress sparse repeats and provide non-personalized defaults for new profiles. Let each profile reorder, hide and reset rows.
- [ ] **5.3 Add smart collections.** Save validated rules for runtime, language, genre, resolution, HDR, rating and watched status. Keep a short-film threshold configurable. Preview counts and results, then save and reevaluate when library or watch data changes. Keep manually ordered shelves intact.
- [ ] **5.4 Improve search.** Index titles, aliases, episode names, IMDb IDs, cast, directors, year, genre and languages. Add suggestions, exact matches first, bounded typo tolerance and grouped results with independent cursors. Support combinations such as Hindi + action + 4K using editable filters. Keep recents scoped and deletable. Offer system voice entry when available with text fallback.
- [ ] **5.5 Deliver right-sized images.** Produce poster, landscape, episode still, hero and fallback variants. Budget CPU and disk, deprioritize extraction during playback, version cache keys when art changes, and cancel offscreen requests. Preload only adjacent items. Retain usable text when every image request fails.
- [ ] **5.6 Cache safe summaries.** Persist a bounded last-good Home, recent details and library pages for eligible profiles. Show last refresh and reconnect controls. Disable unavailable actions and distinguish cached browsing from offline media playback. Refresh without clearing focus or overwriting current progress.

**Mobile** — Prefer smaller images on compact screens and limit speculative fetches on metered connections. Preserve fold and PiP behavior. Expose row preferences, smart filters and optional voice input using touch controls.

**Web** — Use scoped TanStack Query caches, search parameters, existing recents and shortcuts. Keep the management search precise. Support keyboard selection, smart-collection editing and row reordering without drag-only controls. Persist approved summaries only, never signed media responses.

**Exit** — A small collection avoids cloned rows, a large one pages smoothly, new items become searchable after scanning, and serving old cached data cannot expose a different viewer's library.

## 9. Phase 6 — Unify the TV player and improve recovery

- [ ] **6.1 Fix AUD-007 independently.** Add a validated MP4 keyframe reader to the existing [registry](../packages/server/src/providers/keyframes/keyframeRegistry.ts). A supported H.264 MP4 with two AAC tracks should switch audio with video copy when safe boundaries exist. Fall back to the current encode path on absent or unsafe indexes. Check real FFmpeg output, timestamp alignment, seeking and CPU use. Retain height caps, forced conversion, Unicode and SRT regressions.
- [ ] **6.2 Separate controller state from rendering.** Keep Media3, PlayerView's video surface, progress reporter, track memory, cover and picture pipeline. Expose immutable playback state and commands through shared Android core. Introduce a TV Compose overlay behind a switch. Only one controller receives keys. Preserve the old controller as a fallback until the new one passes parity tests.
- [ ] **6.3 Build the TV controller.** Top-left title and episode, center transport, bottom seek bar with elapsed/remaining time and actions for Audio & subtitles, Picture, Episodes and More. Make Credits, speed where supported, playback diagnostics and external playback discoverable. Show decoder, resolution, bitrate and dropped frames when available.
- [ ] **6.4 Preserve remote muscle memory.** With controls hidden, OK toggles playback, Up/Down reveals controls, Left/Right taps skip, holds open frame previews and hold OK opens Picture. On the focused timeline use the existing scrubber, OK or current idle timeout commits, Back cancels. Back closes the top panel before controls before playback. Restore the invoking control and prevent auto-hide while a panel owns focus.
- [ ] **6.5 Unify tracks.** Combine current and downloadable subtitles, language, channel count, forced and SDH indicators, Off, delay, size, background and position. Respect per-title, per-series and profile language precedence. Save preferences only after selection succeeds. Distinguish native text, embedded, external and burned-in formats. Explain unavailable styling or delay with burned-in captions.
- [ ] **6.6 Add episode browsing in playback.** Preserve position while viewing the episode list, offer previous/next, show gaps, and route through phase 2. Keep Skip credits and Watch credits. Reserve reliable marker support for phase 7.
- [ ] **6.7 Add bounded recovery.** On a supported decoder failure attempt one materially different compatible source when permitted. Prefer audio conversion with video copy when possible. Keep player position, logical session, selected audio, captions and picture settings. Stop obsolete HLS sessions. Explain conversion, busy server, no FFmpeg, offline and unsupported cases with appropriate Retry, server playback, external player and Back choices.

**Mobile** — Reuse existing TrackPanel, touch controls, media session, gestures, PiP, brightness, volume and tabletop split. Share commands and recovery, never mount the TV controller. Restore panels after a posture change only when applicable.

**Web** — Retain the HTML video player, existing shortcuts, fullscreen, scrub previews and HLS guard. Adapt track menus, episode picker, source recovery and diagnostics to browser capabilities. Preserve captions across source changes and report when the browser cannot expose a track or statistic.

**Exit** — Verify all supported controls with a basic remote, keyboard and touch. Test seeking and source replacement on direct, remux and transcode. A refused recovery never loops, starts a second viewing session or marks a title complete.

## 10. Phase 7 — Independently releasable extensions

Each extension has its own switch and acceptance test. Publish partial work as a named release only when its full client and server path works.

| Work item | Implementation and client impact | Release check |
|---|---|---|
| 7.1 History and statistics | Build per-profile history from confirmed sessions. Show recent plays, completion, viewing time and clear-history controls. TV offers a simple row, phone and web offer full history and date filters. Keep external handoffs separate. | Seeks and duplicate saves do not inflate minutes. Clearing history leaves watched state and My List intact. |
| 7.2 Kids profiles | Owner configures rating ceiling, unrated policy, explicit exceptions and protected profile switching. Apply server checks to every browse and delivery path before UI exposure. TV and mobile simplify navigation. Web provides policy management and preview. | Restricted content cannot leak via direct links, art, search suggestions, cast, history, Watch Next, caches, stream keys, remote control or older clients. |
| 7.3 QR pairing and phone remote | Start from mDNS, retain manual entry and PIN. TV displays a short-lived invitation. Phone or web confirms a named TV. A separate scoped grant allows transport, seek, text entry and choosing permitted titles. Display and revoke connected devices. | Expired, replayed, revoked and wrong-household invitations fail. TV remote always works independently. |
| 7.4 Wake-on-LAN | Offer an opt-in saved wake target after a successful connection. Android sends a bounded local wake request and polls with Cancel. Web uses an already-awake authorized helper if configured, otherwise shows manual guidance. | No wake on every browse, no guessing devices, useful timeout and manual recovery. |
| 7.5 Intro and recap markers | Extend credits support with typed time ranges, provenance, confidence and owner corrections. Prefer explicit chapter/provider data. Trial low-priority repeated-segment detection on consenting libraries. Start with manual Skip. TV, mobile and web share marker behavior. | Unsupported or ambiguous ranges never skip story content. A correction survives rescan. |
| 7.6 Frame-rate matching | Add opt-in TV playback preference. Use supported display APIs only, restore display state on exit or error and suppress repeated switches. Keep phone and browser native behavior. | Physical hardware shows stable playback, reasonable mode-switch delay, audio sync and clean fallback. |

## 11. Phase 8 — Release and handover

- [ ] Run the [cross-client verification matrix](tv-experience/verification.md) for each milestone. Attach evidence, unresolved risks, flag defaults and upgrade notes to the release.
- [ ] Deploy additive server support first. Verify old web assets and Android builds. Enable one test household, then expand by client. Expose Cinematic, assisted recovery and experimental extensions separately.
- [ ] Keep safety checks in force if the UI rolls back. Reconcile migrated data and pending saves after rollback. Keep legacy writes available under the existing v1 rules.
- [ ] Update FEATURES.md, README, contract examples, operator backup and restore instructions, remote shortcuts and troubleshooting. Update AGENTS.md only for conventions that actually changed. Document unsupported formats and devices honestly.

**First implementation sequence** — Ship TV Compare’s safe initial focus and read-only fallback, then wire status and detailed comparison with native fixtures. Fix AUD-009 and AUD-010 in separate shared Android changes. Start progressive Home next. None of these requires a replacement progress protocol or a catalogue migration.
