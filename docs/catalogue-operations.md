# Catalogue operations

See [viewing and remote controls](viewing.md) for playback help. These switches describe the source tree. Check the deployed server and client versions before relying on a feature.

## Deployment

Set environment variables in the process that starts OttLib and restart the server. For example, in PowerShell use `$env:OTTLIB_VERIFIED_EDITIONS = '1'` before launching the server from that shell. A service needs the setting in its own environment. Record each change. Leave optional services disabled until the corresponding [release checks](experience-release.md) pass for your clients.

| Environment variable | Default | Effect |
| --- | --- | --- |
| `OTTLIB_CATALOG` | On | Set to `0` to withdraw grouped browse, artwork variants, search, Home, lists, filters, preferences and identity routes. Capability discovery and queue decisions remain. |
| `OTTLIB_VERIFIED_EDITIONS` | Off | Set to `1` to advertise the editions capability. Every removal requires a confirmed shared timeline regardless of this switch or the catalogue setting. |
| `OTTLIB_HISTORY` | Off | Set to `1` to enable the history API for viewing, clearing and activity reporting. Ordinary playback history collection continues when off. |
| `OTTLIB_KIDS` | Off | Set to `1` for owner management of classifications and policies. Saved restrictions remain enforced with this switch off. |
| `OTTLIB_PAIRING` | Off | Set to `1` for the temporary remote command relay. |
| `OTTLIB_MARKERS` | Off | Set to `1` for per-file intro, recap and credits ranges. |
| `OTTLIB_MARKER_ANALYSIS` | Off | Set to `1` with markers enabled for experimental intro analysis. |

**Android grouped browse** defaults to enabled in both apps when the server supports it. From `apps/android`, build the TV app with `./gradlew :tv:assembleDebug -Pottlib.tv.groupedBrowse=false` or the phone app with `./gradlew :mobile:assembleDebug -Pottlib.mobile.groupedBrowse=false` to use legacy browsing for unrestricted viewers. Install the rebuilt APK. Each Gradle property also works for release builds. Omit it or set it to `true` to re-enable grouped browse. Restricted viewers always require compatible grouped browsing and remain blocked if it is unavailable.

**Artwork variants** use a memory cache of up to 32 MiB or 256 entries and a persistent cache under `artwork-cache-v1/` in app data of up to 256 MiB or 2,048 entries. The server evicts older entries as it reaches either limit. Keep this directory private with the rest of app data. A restart can reuse generated variants. Playback pressure or a full queue can return HTTP 503 with `Retry-After`. Retry after the indicated delay. For a disposable burst and restart check, see [local QA](../scripts/tv-experience/qa/README.md).

**Android hidden titles** stay local to the app and are shared across profiles on the same installation and data epoch. Legacy servers use the server origin instead. An origin alone cannot distinguish a replacement at the same address. Earlier unscoped lists remain saved separately. The Hidden titles screen flags them so you can hide titles again on the correct server. No entry from an unknown server is automatically applied or opened.

**Maintenance** is a separate setting. Set `"localMaintenanceOnly": true` in `config/config.json` and restart to keep shared changes on the server computer. It defaults to false. Use direct `http://localhost:8081` with the configured port. A remote owner still cannot scan, change shared settings, manage files or edit policies in local-only mode. Personal progress and list changes remain available to authorized viewers. Restore and local PIN reset always require loopback. See [proxy precautions](../README.md#server-local-maintenance).

**Compare** can show candidates even when removal is unavailable. Require current maintenance permission and explicit server eligibility. Check which physical file will survive, including its root and edition. Cancel if uncertain. A confirmed deletion removes a file from disk. Refresh after a refusal or lost response before taking any further action. Older TV/server combinations may offer read-only Compare. Use the web app or an authorized TV for eligible removal. Mobile has no file deletion control.

## Catalogue corrections

Use an owner profile with maintenance permission. Back up before editing. Inspect the source and target file IDs, episode, runtime and existing progress. Splitting separates a file from a title. Grouping files changes how they appear. Confirm a shared timeline only after checking that scenes align throughout both encodes. Both files need matching positive measured durations, matched metadata and the same title and episode coverage. Unprobed copies remain ineligible. Equal duration alone cannot establish equivalence.

Use `GET /api/catalog/review` for current files and recent changes. Submit corrections to `POST /api/catalog/identity` with the expected revision. For example, after reviewing files 1 and 2, send `{"movieId":1,"targetId":2,"action":"timeline","expectedRevision":"<revision>","confirmed":true}` with the revision from that review. Enable the catalogue to perform this step. On conflict, reload and inspect the affected files again. Recheck membership, progress and old links after a correction. For a replaced file, review the current viewer's archived state at `/api/movies/:id/displaced-state` before confirming recovery. Leave unrelated progress archived.

## Optional household services

**Restricted profiles.** Test with synthetic profiles and disposable media before household use. Keep the catalogue enabled. Apply a profile PIN to every unrestricted viewer including the owner. Select a non-owner for restrictions. The owner can set a minimum viewing age per file and a profile ceiling from 0 to 18, decide whether unrated files are allowed and set explicit exceptions. Deny wins over allow. Review every alternate copy and newly added file. Avoid allowing unrated titles until reviewed. Restricted playback, grant requests and media delivery require a live file matching the scanned identity, size and modification time. After a replacement, rescan and review the classification and exceptions. A filesystem without stable file identities cannot support restricted playback. Restricted profiles can use embedded subtitles. The server withholds downloaded and neighboring subtitle files because their association with the current cut cannot be verified.

Policy and classification endpoints use `/api/profiles/:id/policy` and `/api/movies/:id/classification`. To lift a restriction deliberately, PIN-protect the target first, then use the owner session to PUT JSON `null` to that policy while management is enabled. Disabling management alone preserves enforcement. After a local PIN reset, restore the owner's PIN directly on the server computer. Keep unsupported clients disconnected. Verify old sessions, launcher suggestions, cached art, search, direct media and external handoffs before allowing a child to use the device. Server filtering cannot retract material already downloaded.

**Two kinds of media links.** With a library access PIN and no saved restrictions, signed playback links last up to 24 hours. Changing the access PIN invalidates outstanding links. While any restriction is active, a legacy stream key is refused even for adults. Use authenticated requests or a supported client that obtains a file-specific grant via `POST /api/movies/:id/media-grant`. If the access PIN is enabled, each media request also needs a valid library access session, even with a grant. Grants depend on the issuing profile session and expire within two hours. A server restart, policy revision, session invalidation or eviction can end them sooner. Reopen playback for fresh authorization. Keep URLs, invitation codes and tokens out of logs and screenshots.

**History.** Read the current profile's history at `GET /api/profiles/current/history`. Activity reports measure reported viewing time. Handoffs and clients without reports cannot prove minutes watched. Clearing via `DELETE /api/profiles/current/history?confirm=true` removes that profile's history. Check watched marks and My List separately. Turning off `OTTLIB_HISTORY` disables API access and activity reporting. The server keeps existing records and continues recording ordinary playback history when it saves progress.

**Remote pairing.** Requires two distinct active sessions on the same profile and compatible clients. Confirm the exact TV name and single-use invitation within 90 seconds. Pairings last up to one hour. Either participant can revoke through `/api/remote-sessions/:id` using DELETE. Restart, sign-out or a policy change can end a pairing early. The TV must poll for play, pause, stop, seek, text or title selection. Uncollected commands expire after five seconds. Acceptance does not prove execution. Keep the physical remote handy. The relay alone provides neither a QR scanner nor Wake-on-LAN.

**Media markers.** Check a probed file's duration and chapter suggestions at `/api/movies/:id/markers`. The owner can PUT up to 12 non-overlapping ranges in milliseconds inside the duration. Only credits can reach the end. Owner ranges replace chapter suggestions. Saving an empty list suppresses suggestions. Recheck after replacing a file. The optional analysis route (`POST /api/movies/:id/markers/analyze`) compares the opening audio of three eligible episodes with FFmpeg while idle. A busy server can return 429. Silence, differing edits or incomplete probes can produce no candidate. Preview both boundaries and save only reviewed ranges. Analysis alone never confirms a skip.

## API v1 compatibility

After selecting a profile, request `GET /api/capabilities`. Check individual numeric feature versions and `permissions.canMaintain`. Scope saved data to installation, data epoch and viewer. Refresh on policy changes. Restart paging on a catalogue revision conflict. If an older server lacks discovery, retain authorized legacy reads and avoid assuming maintenance rights. Treat access refusals as final for the current session.

| Request example | Contract |
| --- | --- |
| `GET /api/catalog?kind=series&limit=12` | Follow the opaque next cursor with unchanged filters. Resolve a legacy file via `GET /api/catalog/file/42`. |
| `GET /api/movies/42/playback?startProgress=1&intent=orderedShelf&shelfId=7` | Use the returned source paths and progress generation. Resolve relative paths against the active server. Keep the generation during track changes. |
| `GET /api/movies/42/next?decision=details&intent=series` | Preview the decision. Supply the active generation for an existing session. Respect confirmation and autoplay fields. The legacy next endpoint without details returns a movie or null. |
| `PUT /api/movies/42/progress` and `POST /api/movies/42/complete` | Include an order with the issued generation and an increasing positive sequence. A stale save can return `applied=false` and a superseded completion can return 409. Never strip ordering to force a retry. |

Old file IDs still select individual files subject to authorization. Unordered v1 writes remain arrival-ordered. Update all players before depending on cross-device ordering. See [catalogue schemas](../packages/shared/src/catalog.ts), [household schemas](../packages/shared/src/household.ts) and [native fixtures](../contract/fixtures).

## Offline migration rehearsal

From a development checkout with dependencies installed and the shared workspace built, run `npx tsx scripts/tv-experience/reconcile.mts`. This creates a disposable schema 24 library with 260 files, restores a backup into isolation, upgrades through 26 and checks the pre-update backup before comparing current catalogue reads. It never starts the server, scans roots or opens media.

For a representative rehearsal use `npx tsx scripts/tv-experience/reconcile.mts --snapshot E:\offline\manual.sqlite` with a trusted standalone schema 24 or 26 backup. Keep it offline and private. The command copies the input before opening SQLite and rejects adjacent WAL, shared-memory and journal files. Allow space in the OS temporary directory for multiple copies. A failed run exits nonzero. After an abnormal process exit, protect and remove any leftover `ottlib-shadow-*` temporary directory.

Keep the JSON output private. It includes counts by profile, file IDs for missing and unresolved entries, grouped totals and the next pending ID after a batch. The command closes and reopens SQLite, requeues a committed file, drains pending work, compares legacy rows and viewer state, then checks another startup for changes. Require zero remaining IDs and `rerunStable` before proceeding. Missing IDs can also be unresolved. For each profile the mapped count plus unresolved count must equal the file count. The rehearsal checks stored file references. Verify physical relinks, root reactivation and playback separately on disposable media.

Schema 30 records the highest existing movie ID on upgrade. New scans allocate above that value even after deleting the last copy in ID order. IDs deleted before upgrade cannot be reconstructed from the remaining rows.

Schema 29 rebuilds search data on demand, including display, provider and parsed titles, years and track language codes. Unseen episodes omit extracted stills. Optional image work pauses while direct streams or HLS sessions are active. Cached images remain available.

## Upgrade, restore and rollback

1. Pause scans and playback. Let clients sync pending saves under the original profiles. Record the release, flags, permissions, file and profile counts and a few known resumes. In **Settings → Backups**, choose **Back up now** and verify the entry.
2. Stop the server. Keep an untouched copy of the old bundle, configuration and entire configured app-data directory including SQLite side files. Protect these copies as private data. Back up videos separately. Follow the [upgrade steps](install.md#upgrading).
3. Start one server on the working copy. Startup applies schema 27 catalogue changes, schema 28 household changes, schema 29 search refreshes and schema 30 movie ID tracking even when optional routes are off. Initial catalogue requests may spend time building groups. Compare file totals separately from grouped titles. Verify roots, unmatched episodes, shelves, progress, profile PINs, restrictions and legacy links before resuming writes.
4. For a UI regression, turn off the affected TV option or optional service first. Revoke remote sessions before disabling pairing. For grouped browse issues, test catalogue-off fallback in isolation first. Restricted clients may lose navigation. Preserve enforcement, ordering and verified deletion checks. Suspend destructive maintenance while investigating.
5. For database recovery, stop writers and preserve the failed state and newer history separately. Rehearse recovery in isolation. On a compatible server use **Settings → Backups → Restore** directly on localhost, confirm and restart. The server stages the selected copy, keeps the previous database under `backups/before-restore-*.sqlite` and refreshes the catalogue epoch for supported snapshots. Restores and detected changes of installation location revoke device and profile sessions, rotate the stream secret and invalidate ordered playback. Pairings and media grants expire on restart. Reauthenticate and reconcile newer saves manually against the correct title and viewer.
6. For a binary downgrade, use the old bundle with its matching untouched pre-upgrade data in isolation. Never point an older server at the migrated database. A prior snapshot can restore older permissions, PINs and policies. Keep clients disconnected until permissions and outstanding changes are reconciled. If the old release cannot enforce required restrictions, keep it offline. Database restore cannot recover deleted videos.
