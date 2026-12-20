# Architecture and compatibility design

[Implementation phases](../tv-experience-plan.md) · [Verification](verification.md)

**Baseline** — Master at [80b7312](https://github.com/ashxtrem/ottlib/commit/80b7312), after PR #66. [SQLite schema 26](../../packages/server/src/db/backupFile.ts) and [native API v1](../../packages/shared/src/playback.ts) are independent. Allocate the next unused migration number at implementation time. Safe TV Compare, maintenance status, paging and progressive Home can use the current server. Extend the existing playback protocol in place.

## 1. Boundaries

```text
TV Compose screens         Mobile Compose screens        React pages and controls
         ↘                   ↙                                ↓
        core/presentation ViewModels                    hooks and query cache
               ↓              ↘                               ↓
       core/data stores     core/player Media3           browser player
               ↓                                              ↓
       core/network + core/model                         typed apiClient
               ↘                                              ↙
                   Fastify routes and profile context
                                 ↓
          Catalogue, Home, Search, Progress, Access and Playback services
                                 ↓
                typed repositories and provider interfaces
                                 ↓
              SQLite, local media, artwork and optional providers
```

- Define schemas in dedicated modules under packages/shared/src. Use typed package subpath exports as with subtitles. Do not add an index re-export. Keep query validation, business rules and SQL in their respective layers.
- Route handlers validate inputs, resolve authenticated viewer context and translate domain errors. Services accept plain values and own policy and orchestration. Repositories own prepared statements, transactions and indexes. Use one repository per new table. Keep cross-table reads under the owning repository. Write SQL only in migrations and repositories.
- Separate new catalogue lookup, version selection and search methods from [movieRepository.ts](../../packages/server/src/repositories/movieRepository.ts). Avoid growing that file or [PlayerViewModel.kt](../../apps/android/core/presentation/src/main/kotlin/dev/ottlib/core/presentation/player/PlayerViewModel.kt) toward the line limit. Retain PlaybackProgressPublisher for Watch Next. Keep durable retry logic in core/data and source recovery separate from the screen. Review files around 300–400 lines and split before 700.
- Use the current metadata provider interface for additional metadata providers. Model new external playback handoffs with the existing playback strategy pattern. Keep ranking and screen-specific behavior simple functions until multiple implementations are needed.
- core/model owns serializable Kotlin DTOs. core/network owns calls and error mapping. core/data owns identity, persistence and synchronization. core/presentation owns shared state, paging and intent. core/player owns Media3 commands, track mapping and rendering events. AppContainer wires implementations. TV supplies Watch Next, display switching and remote input. Mobile supplies PiP, gestures, media session and posture.
- Web consumes shared types through hooks and TanStack Query. Pages render view state. Keep browser-only player behavior in existing player hooks and components. Do not duplicate queue, grouping, permissions or version-ranking algorithms on each client.

## 2. Scope, permissions and feature discovery

Use GET /api/maintenance/status for the caller's effective library permissions. Add GET /api/capabilities after profile selection when the first optional contract needs negotiation. Leave the public /api/server-info response sufficient for older discovery flows. Return a stable installation ID, data epoch, selected profile scope, permissions, policy revision, catalogue revision and feature identifiers with individual contract versions. Use opaque IDs, no file paths, secret tokens or owner PIN details. A restore or server clone must establish a new epoch before accepting pending events from old clients.

| Scope | Examples | Boundary |
|---|---|---|
| Installation and data epoch | Catalogue, artwork versions, available encoders | Invalidate after restore or server replacement |
| Server and device | Hidden titles, display preference, cache size, controller mode | Respect device-only hiding and leave the phone unaffected |
| Server, profile and device | Focus keys, recents, watch change overlays, last chosen hardware mode | Never reuse numeric IDs from another installation |
| Server and profile | Continue Watching, watched state, My List, row order, history, language defaults | Derive profile from session on every call |
| Profile and edition or episode | Position, selected cut, override tracks | File-specific track IDs require an exact file match |
| Individual playback | Source, media position, event sequence, queue intent | Discard on completion, supersession or revoked access |

- Treat a missing capability endpoint (404) on a known v1 server as legacy. On 401 reauthenticate, 403 deny, 409 PROFILE_REQUIRED reselect and on temporary failure retry. Never fall back to a weaker permission mode on error. Each feature requires server capability, UI support and a local rollout switch. Sensitive operations always require server checks.
- Preserve [maintenanceGuard.ts](../../packages/server/src/routes/maintenanceGuard.ts) and its trusted-loopback checks. The setting localMaintenanceOnly is off by default. When enabled, only direct trusted local requests may perform shared maintenance. No profile, including the owner, overrides this rule. Preserve stricter PIN reset, restore and cross-profile controls.
- Classify new personal list, private filter, preference, history and season watch-state routes in viewerWrites after checking authenticated scope. Test local-only mode on and off. Keep shared rule edits, manual relinks and policy administration restricted. Protect new sensitive read endpoints as well.
- Android consumes MaintenanceStatus via core/model and core/network. Web retains useMaintenanceStatus. Refresh on reconnect, scope change, resume and denial. Disable destructive controls if status cannot be verified. Keep viewing and personal progress available.
- Reuse WatchViewer, WatchChanges, profile interceptors and request revisions. Extend scoping to persistence, queues, cursors and cached results. Ignore late responses, clear old launcher entries and bind retries to their original viewer. Never persist raw credentials in a queued save.
- Preserve sanitized logging and the existing 24-hour maximum for new PIN-protected media links. Refresh a source through the playback route on expiry without restarting progress. PIN rotation invalidates old links. Keep signed URLs out of browse caches and pairing data.

- Kids mode requires protected adult selection, a server-side allowed-content predicate for all retrieval and delivery paths and an explicit unrated policy. Enforce before counts, suggestions and pagination. Authenticated browser sessions alone and legacy media keys cannot bypass profile restrictions. Bind any restricted playback grants to permitted resources, policy version and expiry. Revoke on policy changes. Disable unsupported handoffs and launcher publishing for restricted profiles. Block offline browsing where policy freshness cannot be established.
- Never log PINs, search terms, session headers, pairing grants, filenames or complete media URLs in metrics. Inspect the existing auth guard, direct streams, thumbnails, subtitle attachments, frames, HLS playlists and segments, static media and desktop handoff separately.

## 3. Domain model and migration

### 3.1 Identity rules

A browse card has an opaque stable key and type. A title is a film or series. An episode belongs to one season. A playable work is a film or an episode. An edition represents a specific timeline of that work. Multiple encodes may belong to an edition. The existing numeric movie ID continues to identify a file for playback, probes, subtitles and old links.

| Evidence | Browse behavior | File action |
|---|---|---|
| Accepted provider movie identity | Group as one film, distinguish editions | Require separate proof of equivalent cut and a live survivor |
| Accepted show identity and reliable season/episode | Group under show and season | Require the same episode set and equivalent cut |
| Filename S/E only | Show a provisional label and preserve the raw name | Keep separate until verified |
| Same title and year, conflicting providers or unknown edition | Offer review, retain separate identities | Never authorize deletion from similarity |
| Special, multi-episode file or conflicting numbering | Keep Specials or an explicit range when known, otherwise Unsorted | Do not infer automatic next or interchangeable files |

Use provider namespace plus media kind and accepted ID, with explicit verified aliases across providers. Do not key by display name, year or poster. Keep a canonical local ID through metadata corrections. Treat empty provider values as absent. Support splits and merges through an audited owner decision. Never silently combine two users' progress or transfer state to an unrelated rematch.

Reuse [migration 025](../../packages/server/src/db/migrations/025_library_file_state.ts) and the existing verified relink workflow. Keep the original movie ID, progress, shelves and history. Refresh the catalogue only after explicit confirmation. A name, size or partial match cannot authorize a move. Preserve root reactivation, pending match recovery and the three-attempt limit for failed probes on unchanged files.

Reuse [filenameEpisode.ts](../../packages/server/src/library/filenameEpisode.ts) and displayMovieTitle. Unmatched, unambiguous S/E labels already exist. Add structured season, episode and provenance in the grouped response. Prefer accepted metadata. Keep ambiguous ranges ungrouped and never infer file identity from display text.

### 3.2 Proposed tables by delivery step

These are logical schema notes. Add foreign keys, uniqueness and indexes in migrations, plus typed CRUD and adjacent tests. Keep the movies table as the physical-file record, avoiding a second writable path store.

| Step | Tables or changes | Required invariants and indexes |
|---|---|---|
| Existing 025 | movies.file_identity, relink_path, relink_folder_id, media_probe_failures | Reuse for reconciliation. Keep physical and film identity separate. |
| Existing 026 | playback_generations | One order record per movie and profile, including terminal completion and watched_recorded. Reuse the protocol below. |
| A · installation | installation_state when persistent client data needs it | Installation ID stable across restart. Rotate data epoch after restore. |
| B · queue intent | Optional context fields on playback_generations and saved resume state | Bind to the generation. Distinguish explicit single from omitted legacy intent. Persist shelf identity and order revision only for Play all. |
| C · catalogue | titles, title_aliases, seasons, episodes, editions, edition_files | Unique provider alias per media kind, unique season per show, episode ordinal per season with explicit variants, edition belongs to exactly one film or episode, file mapping indexed in both directions |
| C · maintenance | catalogue_jobs, identity_changes referencing existing file evidence | Idempotent batch cursor, source revision, pending changes, migration audit and reversible old/new mappings |
| D · viewer data | work_watch_state, edition_progress, profile_list_items, profile_preferences | Unique profile/work watched state, profile/edition position, profile/title membership, ordered list cursor, preference schema version |
| E · discovery | search index and normalized aliases, saved_filters, artwork_variants | Rebuildable index with revision, validated rule definitions and image revision/size keys |
| F · optional features | profile_policy, pairing_grants, media_markers, activity intervals | Expiring revocable grants, bounded ranges and confidence, profile-scoped aggregates, retention and clear semantics |

Use one film or episode per normal file mapping. Represent a combined file with multiple mappings only after confirmation. Share position only for a verified common timeline. Without chapter offsets, treat the combined file as one playback and require manual episode completion. Do not create duplicate progress updates or auto-advance into the same file.

### 3.3 Expand, verify and cut over

1. **Snapshot.** Register idempotent migrations in [db.ts](../../packages/server/src/db/db.ts) and increment SCHEMA_VERSION in [backupFile.ts](../../packages/server/src/db/backupFile.ts). Rehearse pre-update backup, free-space failure and restore. Save counts of files, profiles, progress, histories, watch marks, extras, shelves, subtitle links and missing records by profile where applicable.
2. **Project.** Initially compute grouped reads on the server from existing accepted metadata. Group before LIMIT, counts and cursor formation. Use temporary deterministic keys internally. Publish durable IDs outside the server only after step 3. Keep raw file and owner review views.
3. **Backfill.** Create stable entities incrementally by ascending movie ID with short transactions, checkpoints and restart safety. Write a dirty-ID record in the same transaction as a scan or metadata change. Replay changes since the snapshot and drain outstanding IDs before switching reads. Index by profile, parent, order and availability. Budget database work between stream requests.
4. **Translate.** Preserve file IDs, shelf membership/order, per-file subtitles, credit offsets and direct URLs. Store exact origin for each watch/progress record. Map positive positions to a verified edition and zero positions to queued items. Keep explicit rewatch and completion separate. For a verified common timeline use the latest authoritative event, never the furthest timestamp in the video. Preserve conflicts and unmapped state for review. A merge cannot erase history.
5. **Shadow.** Compare legacy and new reads for every fixture and a representative database copy. Reconcile every file once as mapped or explicitly unresolved, including missing files. Explain all changes in grouped counts. Check every profile and the exact work an old link selects. Keep destructive operations disabled for uncertain mappings.
6. **Switch.** Start with one profile in a test install. Switch grouped reads and then canonical state writes. Maintain legacy projections in the same transaction through a single service. Never let both models independently choose a winner. When migrating active sessions, fence superseded generations and reconcile before accepting queued saves.
7. **Recover.** Disable grouped reads if needed. Continue writing compatible projections, leave new tables and mappings intact, and replay dirty IDs before retrying. Use a verified restore only for corruption, after protecting post-backup changes. Do not run an older binary that ignores access controls against a protected installation. Defer table removal to a separate reviewed migration after legacy usage is measured.

### 3.4 Compare and removal

[LibraryDeletionService](../../packages/server/src/services/libraryDeletionService.ts) already serializes requests and revalidates current file identities, distinct survivors, matched IDs, episode coordinates, canonical roots and file versions. Keep that final server check for both response formats. The existing physical checks do not establish whether two theatrical or extended cuts are interchangeable. Once edition data is available, require the same verified cut and episode coverage before declaring files interchangeable. Reconcile the journal after an interrupted operation. A database restore cannot recreate deleted media.

The [web hook](../../packages/client/src/hooks/useMovies.ts) is the reference for [CompareViewModel](../../apps/android/core/presentation/src/main/kotlin/dev/ottlib/core/presentation/compare/CompareViewModel.kt). The current Android client requests the short list, deletes with no body and navigates to the first remaining card. Introduce the detailed path in Kotlin, keep the short v1 path for older clients and gate destructive actions on a verified response. Reflect restrictions before opening confirmation. Re-fetch on a 403 or 409 without retrying deletion.

## 4. API surface

### Existing endpoints to reuse

| Method and path relative to /api | Current contract | Planned use |
|---|---|---|
| GET /maintenance/status | localOnly and canMaintain, no-store | Drive native controls. Re-evaluate permissions for each connection. |
| GET /movies/:id/duplicates?comparison=details | movies and deletableIds. Default format is an eligible-only array. | Compare all candidates. Offer deletion only for allowed IDs when maintenance is available. |
| DELETE /movies/:id/file?comparison=details | Send JSON {"confirmed":true} after the dialog. Response contains survivorId. Legacy success returns 204. | Navigate by survivorId if the selected copy was removed. Never retry automatically or downgrade to a legacy delete. |
| GET and POST /movies/:id/relink | Verified candidate and confirmation by exact path | Retain web repair workflow and refresh catalogue aliases after confirmation. |
| GET /movies/:id/playback?startProgress=1 | Playback source with optional progressGeneration | Start one ordered embedded play. Keep the file ID and resolve returned paths against the active server. |
| PUT or DELETE /movies/:id/progress and POST /movies/:id/complete | Existing ordered update, clear and completion protocol | Preserve wire format, existing shelfId location and terminal semantics. |
| GET /movies/:id/next | Next movie or null, with optional shelfId | Keep the legacy response. Add a negotiated detailed decision for explicit intent. |

### Proposed additions

All paths below are relative to /api. Preserve v1 response meanings and the server-relative URL convention. Use zod schemas in shared with concrete Kotlin fixtures for new endpoints. Opaque IDs are strings, legacy movie IDs remain numeric, times are integer milliseconds and optional images are nullable relative paths. Scope all results to the authenticated installation and profile.

| Method and path | Contract and consumer |
|---|---|
| GET /capabilities | Installation, epoch, versions, scope, permissions and revisions. Used after profile resolution. |
| GET /catalog?kind=&sort=&cursor=&limit= | Paged BrowseItem records and scoped counts. Accept pinned filters, alphabetic seek in title sort and an explicit unresolved mode. |
| GET /titles/:id and GET /titles/:id/versions | Logical details, authorized actions, compact extras, version candidates and reasons. Resolve an exact file before playback. |
| GET /series/:id and GET /series/:id/seasons/:seasonId | Series summary, resume target, seasons, counts, paged episode items, availability and known gaps |
| PUT /seasons/:id/watch-state | Desired state, expected revision and confirmed count. Return changed counts and new revision. Leave unavailable items alone by default. |
| GET /home and GET /home/rows/:id?cursor= | Ordered row descriptors with a bounded first set of summaries, lazy optional pages, reason labels and expiry |
| GET /search and GET /search/suggest | Search term, structured filters, group and cursor. Return identities and reasons, permit precise IMDb lookup. |
| GET /profiles/current/list and PUT or DELETE /profiles/current/list/:titleId | Paged My List, idempotent add/remove. Return membership and revision on mutation. |
| GET or PATCH /profiles/current/preferences | Versioned row order, personalization, language, subtitles and autoplay policy. Per-device settings stay local. |
| GET or POST /profiles/current/filters and PATCH or DELETE /profiles/current/filters/:id | Named, typed smart collections with bounded complexity. No free-form database expressions. |
| GET /movies/:id/next?decision=details | New response with target, reason, known gap, confirmation requirement and autoplay eligibility. No stream allocation. |
| GET /profiles/current/history and DELETE /profiles/current/history | Paged history, aggregate summaries and confirmed clear with independent retention |

Proposed later resource families are /profiles/:id/policy, /pairings, /remote-sessions and /movies/:id/markers. Define transport, expiry and cancellation tests before enabling each. A plain capability lookup must never open FFmpeg or touch a stream session.

### Shared response rules

- BrowseItem contains a stable key, kind, title, year, optional series/episode labels, artwork variants, metadata summary, availability, watched/rewatch state, progress, selected edition, optional playable movie ID and action permissions. Render a nonplayable show as navigable. The server remains authoritative for every action.
- A page contains items, nextCursor, revision and an optional total. Bind cursors to scope, filters, ordering and a stable key tie-breaker. Reject stale revisions with a typed restart hint. Restore the anchor after reload. Server totals precede device-local hiding, so clients should qualify or omit misleading counts.
- Provide explicit error codes for revision conflict, unavailable title, access denied, unsafe duplicate, expired session, unsupported capability and busy playback. Reuse the profile and PIN flows. A failed optional section can render Retry while the rest stays useful.
- Define cache validators per server, profile, policy and revision. Never allow one viewer's private response to satisfy another's request. Return only permitted people, counts and categories.
- Keep [nativeClient.test.ts](../../packages/server/src/routes/nativeClient.test.ts), contract/fixtures, shared schemas, web callers and Kotlin DTOs synchronized. Include omitted/unknown optional fields, null images and errors. Runtime Kotlin tolerates unknown fields, fixture decoding remains strict. Bump apiVersion and SUPPORTED_API_VERSION together only for a breaking change to a native endpoint. Version new features additively and test legacy restrictions explicitly.

## 5. Viewing state and queue protocol

### Keep the merged generation protocol

The reference implementation is [PlaybackProgressService](../../packages/server/src/services/playbackProgressService.ts), [migration 026](../../packages/server/src/db/migrations/026_playback_generations.ts) and [the shared playback schema](../../packages/shared/src/playback.ts). Keep a single ordering authority.

1. Request startProgress=1 only for an intentional embedded start, restart or accepted next. A source must load before activation. Details, previews, link renewal, audio switches and fallback sources omit this flag. They retain the current generation and increasing sequence. HLS session resources have a separate lifetime.
2. Send order with generation and positive sequence in the existing progress or completion body. A stale ordered PUT returns applied=false with current server state. A superseded completion returns 409 PLAYBACK_SUPERSEDED. Treat both as settled for the obsolete write. Refresh authoritative state and stop local auto-advance. Do not retry unordered.
3. The watched threshold records history and queues a successor once. It allows a later intentional backward seek in the active generation. Explicit completion closes the generation. Repeated terminal completion is acknowledged once without a duplicate history or queue mutation. Clearing progress or a manual watch-state change invalidates the generation.
4. Retain the v1 path for clients omitting order. Their writes use arrival order and can supersede state from another player. Show the mixed-version limitation in upgrade notes. Never promise ordering between old and current clients. Any future mandatory protocol requires a separate migration decision.
5. At edition cutover, map the existing order record to the canonical timeline in the same transaction as progress and watch state. With multiple files sharing a verified timeline, accept one active generation across all of them. Keep old file routes resolving to that authority. If active records conflict, drain or invalidate them and require an explicit restart. Keep individual cut positions distinct. Link history to the existing generation for exact statistics when phase 7 requires it.

### Android pending saves

Use [pendingPlaybackProgress.ts](../../packages/client/src/hooks/pendingPlaybackProgress.ts) and [usePlaybackSource.ts](../../packages/client/src/hooks/usePlaybackSource.ts) as behavioral references. Keep web localStorage with its existing in-memory fallback. Maintain the Android producer in ProgressReporter, persistence under core/data, orchestration in core/presentation and accepted-result updates in PlaybackProgressPublisher.

- Store the highest-sequence pending event by origin, profile, movie and generation. Add installation and restore epoch once negotiated. Never persist the profile token. Queue the exact position, duration, shelf context and order before dispatch. Terminal completion takes precedence. Compare the stored event ID before clearing so a late response cannot erase a newer event.
- Retry transient failures with bounded backoff on reconnect, resume and manual Retry. Before starting the same title, flush pending progress or offer Retry and explicit discard. Reauthenticate only for the same scope. Stop on confirmed missing resources or superseded saves. Never convert an offline retry to a fresh generation.
- Use the existing completion sequence reservation across retries. Only update launcher state for applied writes from the active viewer. When the server lacks generation support, retain best-effort foreground saves and warn on failure. Do not replay unsequenced Android events after restart. Test persistent-store failure separately.

### Explicit playback context

Replace inferred adjacency in [PlaybackSequence.kt](../../apps/android/core/presentation/src/main/kotlin/dev/ottlib/core/presentation/player/PlaybackSequence.kt). A card opened from search, a recommendation or the library carries no implicit result list. A series can continue within itself. An explicit Play all shelf overrides normal episode order. A collection opened for browsing is suggestion-only.

- Advertise queue decisions in the capability response. Add an optional validated intent and shelf reference to the intentional start request, separate from codec capability detection in the playback route. Use single, series, collection or orderedShelf. Capture it on the generation and retain context for resuming a queued item. A missing intent selects legacy behavior. Explicit single clears inherited queue context.
- Details may request a decision preview without issuing a generation. For active playback, use the current generation-bound context on the server. Reuse [NextPlaybackService](../../packages/server/src/services/nextPlaybackService.ts) in previews, the threshold path, explicit completion and credits. Recheck membership, availability and shelf revision. A changed order or episode gap requires a prompt. Do not enqueue a different successor after the viewer accepts or cancels a decision.
- Android and web display the same decision. Preserve independent autoplay preferences. If a server lacks detailed decisions, never synthesize arbitrary adjacency. Suppress automatic advancement when uncertain. Keep legacy /next and Continue Watching compatible until all readers can consume grouped records.

## 6. Feed, search, storage and playback implementation notes

- **Home.** Keep [HomeViewModel.kt](../../apps/android/core/presentation/src/main/kotlin/dev/ottlib/core/presentation/home/HomeViewModel.kt) and [useHomeRows.ts](../../packages/client/src/hooks/useHomeRows.ts) progressive even with the new endpoint. Return at most the initial viewport plus one row in the first response. Never join all optional requests. Batch permissions, artwork, watch and list state. Keep stable row IDs and separate query keys. Avoid inserting a late row above active focus without anchoring.
- **Ranking.** Reuse the recommendation service's genre, cast and collection signals. Weight unique recent profile completions, suppress unavailable items and explain reasons. Avoid spoilers in unseen episode imagery. Give pinned rows precedence. Suppress repeated logical titles across recommendation rows, while preserving deliberate personal lists and Continue Watching. Refill after local hiding with a bounded request count.
- **Search.** Verify FTS5 availability in packaged SQLite. Index normalized title and alternate names, accepted credits, episode metadata and searchable facets. Fall back to existing indexed exact or prefix queries where unavailable. Use parameterized queries, bounded expansion, exact identifier priority and a revisioned rebuild after upgrades. Resolve distinct roles for actor and director. When metadata is missing, label the result incomplete instead of fabricating credits.
- **Cache.** Use Android DataStore for small preferences and a bounded indexed local database for pages and pending events. Keep API models independent from persistence. Use existing Coil and browser caches for permitted image variants. Persist summaries separately from the retry queue so cache eviction cannot drop unsent completion. Never cache playable URLs or credentials in browsing data. Reject stale profile or policy records immediately.
- **Images.** Serve revisioned server-relative size variants through a dedicated artwork service. Start with 240/480 px poster widths, 480/960 px landscapes and a 1280 px hero. Tune from decode, memory and network measurements. Cache generated local fallbacks. Cap background workers, storage and request sizes. Suspend optional extraction while the server is under playback pressure.
- **MP4 audio.** Implement a KeyframeReader in a dedicated provider and register it in [keyframeRegistry.ts](../../packages/server/src/providers/keyframes/keyframeRegistry.ts). Only Matroska is registered today. For supported MP4s convert validated sync samples into sorted media timestamps. Bound reads, validate durations and timeline offsets, and return null for corrupt, incomplete or unsupported indexes. Test long GOPs, edit lists, variable frame rate, fragmented files and seeking. Preserve the planner's safe fallback if segment boundaries cannot be established.
- **Playback.** Keep maxHeight, forceVideoTranscode, missing-probe and FFmpeg refusal checks. An alternate audio track can reuse compatible video only with safe boundaries. Preserve startMs, compatible subtitles, picture-area metadata and the original progress generation. Stop obsolete sessionUrl resources. Avoid repeating a failing plan.

- **Track preferences.** Apply explicit session choice first, then validated file/edition override, series default, profile default and file default. Remember Off distinctly from unknown. Store languages and accessibility traits across encodes, never reuse an incompatible track index. Apply timing changes once relative to media time and reset on file change unless explicitly saved.
- **Companion control.** Use the existing server as a relay for paired devices with a short-lived TV-approved grant. Bind to installation, TV, viewer and allowed commands. Require explicit confirmation, revocation, rate limits, replay protection and a secure transport design before shipping. Pairing confers no administration rights. Do not include reusable tokens or access PINs in QR codes. Retain mDNS and manual connection.
