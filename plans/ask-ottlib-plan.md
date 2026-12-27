# Ask OttLib implementation plan

Approved for implementation on 27 December 2026. Baseline `6514d78` on `master`. This plan covers the OttLib server, web app, Android TV and Android mobile. See [setup and current provider readiness](../docs/ask-ottlib.md).

**First release target** — A viewer speaks into the TV remote, corrects the transcript, presses Send and opens a verified movie while the rest of the recommendations arrive. The same profile can follow up from a phone after the server restarts. Codex is the only CLI expected to work on the current machine.

Jump to [CLI adapters](#4-cli-support-and-settings) · [Memory](#5-profile-memory-and-conversation-recall) · [Streaming API](#7-api-and-streaming-contract) · [Screens](#8-screens-and-interaction) · [Acceptance tests](#9-tests-and-release-evidence) · [Task dependencies](#10-implementation-tasks).

## 1. Decisions and scope

### What the user requested

- Configure the installed CLI on the server. Its existing login supplies authentication. Changing that login outside OttLib must work on the next request. No AI login, API key field or provider session on any client.
- Support **Codex, Claude Code and Google Antigravity** behind the same interface. Deliver the full experience first with Codex. Claude is currently unavailable for use here. Antigravity is not installed. Neither blocks the Codex release.
- Start a fresh, hidden process and conversation for each recommendation request. Pass the active profile's `MEMORY.md` each time. Keep learning in OttLib across devices, provider changes and server restarts. Never resume a coding conversation.
- Let viewers speak or type, inspect and edit the whole draft, then explicitly send it. Stream individual movies and shows, keep a visible busy indicator, announce completion and let viewers open details immediately.
- Separate playable titles from suggestions outside the library. Reuse existing details and the explicit Find in Hashlark handoff. The assistant cannot download, launch, play, change files or start a Find search.
- Let authorized users discover models, choose model/version and supported effort, save settings and receive a warning if a model retires. Keep inference within included usage. No automatic paid API fallback.

### Starting defaults

| Decision | Starting choice | Reason |
|---|---|---|
| Entry | Dedicated Ask screen from Home and Search on all clients | Easy to find on TV without adding a sixth phone tab |
| Results | Up to 10 in the library and 5 outside, with separate toggles and an Unwatched option | Start with the most useful matches. Never pad a short list |
| Recall | Editable memory plus the last 20 normal exchanges per profile, at most 90 days old | Answer “the third one yesterday” without an ever-growing prompt |
| Privacy | Offer a per-request Private switch and separate controls for history, memory and watch signals | One-off requests should not alter future picks |
| Availability | Off until configured. Keep ordinary search, recommendations and playback independent | A missing executable must never block startup or browsing |

**Account boundary.** A server login and a viewer profile serve different purposes. All permitted profiles use the same configured executable. Determine who may trigger it before sending any data. A personal login alone does not establish household-wide entitlement. [OpenAI's individual account policy](https://help.openai.com/en/articles/10471989-openai-account-sharing-policy), [ChatGPT plan usage terms §3.1](https://openai.com/policies/sign-in-with-chatgpt-terms/), [Claude Code credential rules](https://code.claude.com/docs/en/legal-and-compliance) and [Antigravity's headless FAQ](https://antigravity.google/docs/faq/) distinguish individual use from serving other users.

For the personal-account pilot, bind live access to the authorized subscriber's OttLib profile. A deployment with permission for more viewers can enable those profiles against the same adapter. Other viewers keep normal OttLib browsing and local picks. Treat support for independent household use on a single personal plan as an unresolved entitlement constraint. No additional provider sign-in flow is part of this plan.

## 2. Where this fits today

Paths below use `S` for `packages/server/src`, `W` for `packages/client/src` and `Q` for `packages/shared/src`. Android roots are `apps/android/{tv,mobile}/src/main/kotlin/dev/ottlib/{tv,mobile}` (TV, Mobile) and `apps/android/core/<module>/src/main/kotlin/dev/ottlib/core/<module>` (Core model, network, data or presentation).

| Existing behavior | Implementation consequence |
|---|---|
| `S/app.ts:196–224` constructs catalogue services, registers authentication, maintenance, profile and household guards in order. `S/routes/catalog.ts:24–30` exposes capabilities even with grouped browsing off. | Register Ask after the guards. Advertise it independently of grouped browsing. Reuse the internal projection for both browsing modes. |
| `S/services/catalogService.ts:35–82` scopes groups to viewer policy and refreshes personal data. `S/services/catalogGrouping.ts:50–112` computes playable versions, episode gaps and filters. | Start from authorized groups. Check a single available version against all hard requirements. Avoid a second inventory or a raw folder scan. |
| `S/services/recommendations/recommendationService.ts:14–33` ranks from a seed movie. `S/services/catalogFeed.ts:40–55` uses watched anchors and preferences. | Reuse signals for open-ended requests. Keep the existing movie recommendations endpoint unchanged. |
| `S/services/suggestions/suggestionService.ts:60–66` filters related titles. `S/repositories/ownedTitleRepository.ts:11–13` includes unavailable owned copies. `S/routes/find.ts:5–16` hands off a structured request. | Extend verified discovery to free-form requests. Keep offline copies out of Discover more and leave Find permissions intact. |
| `W/catalog/VoiceSearch.tsx:12–40` and both apps' `ui/catalog/CatalogMenu.kt:55–67` limit speech to 128 characters. `W/catalog/Discover.tsx:53–76` immediately changes the query. | Reuse recognizers with a separate draft and a longer limit. Preserve the behavior of ordinary search. |
| `W/hooks/apiClient.ts:24–36` and Core network `HttpCalls.kt:18–36` buffer JSON. Core presentation `AppContainer.kt:77–93` configures interceptors and a 30-second read timeout. | Retain auth and error handling while adding an incremental response reader. Test that an open response renders before EOF. |

Preserve [the external-title decisions](not-in-library-suggestions-plan.md), [Hashlark handoff](hashlark-handoff-plan.md) and [TV focus and profile conventions](tv-experience-plan.md). Changes are additive. No separate assistant service to install, new port, persistent agent daemon, hosted database or model download.

## 3. Request lifetime and responsibilities

1. The client edits a local draft. On Send it creates a unique request ID, displays **Looking through your library…** and posts once. A duplicate button press reuses the same ID.
2. The server resolves the viewer through OttLib authentication, validates access and limits, captures the current settings and creates a short-lived run. Return its opaque ID immediately. Buffer events from the first transition to avoid a race with subscription.
3. The client opens an authenticated event stream. The server loads the permitted memory snapshot, relevant prior picks and a bounded set of eligible catalogue candidates. Only the selected CLI receives that data.
4. The provider starts a fresh conversation, emits structured records and exits. OttLib validates every record, resolves real identities and emits complete cards individually. The viewer can open details during generation.
5. The server finishes outstanding title checks, applies eligible memory changes, records the ordered results and emits exactly one terminal event. The client clears the spinner and reports visible counts once.
6. Stop, expiry, revoked access and server shutdown close work and reap the process tree. Abort active streams in Fastify `preClose` so `app.close()` at `S/index.ts:19` cannot wait on itself. Use `onClose` for final cleanup. A brief interruption can reattach to the same run. A user-requested retry starts a new run.

| Layer | New responsibility |
|---|---|
| `Q/ask.ts` and focused schema modules | Strict request, response and client event types shared with web. Define the CLI output grammar separately inside the server. |
| `S/routes/ask*.ts` | Parse, validate, bind viewer and cancellation, map safe HTTP errors and encode the stream. Never access SQLite or launch processes. |
| `S/services/ask/` | Split run lifetime, access checks, catalogue selection, discovery, record validation, settings, memory and history into small services. Keep Fastify objects at the route boundary. |
| `S/repositories/` and `S/db/migrations/` | One typed repository per new table, transaction boundary for related writes, no SQL in other layers. |
| `S/providers/recommendations/` | One provider per CLI, an explicit registry, process host and version-specific protocol readers. No provider sees an HTTP request, another profile or a database handle. |
| `S/config/ask.ts` and `S/app.ts` | Centralize budgets and trusted executable discovery. Compose dependencies in a small Ask factory, inject fakes in tests and dispose runs on app close. |

## 4. CLI support and settings

### Provider contract

Define `RecommendationProvider` with a stable `id`, `probe(signal)`, `listModels(signal)` and `stream(input, signal): AsyncIterable<ProviderEvent>`. The input holds the approved model, effort and bounded prompt. Events represent output fragments, safe warnings and completion or typed failure. Registration is the only shared edit for another provider.

Use a process per run so cancellation, an external login change and one profile's conversation stay isolated. Do not drive an interactive terminal, scrape terminal menus, attach to a user's running session, or expose the CLI protocol to LAN clients.

| Provider | Discovery and selection | Streaming and termination |
|---|---|---|
| **Codex, first release** | Launch `codex app-server --listen stdio://` with private pipes. Send `initialize` then `initialized`. Inspect `account/read`, `account/rateLimits/read` when supported and paginated `model/list`. Use the returned visible model ID, display label, wire model, default and supported reasoning efforts. | Create `thread/start` with `ephemeral: true` and a fresh safe working directory. Use `turn/start` with the chosen effort and text input. Match thread, turn and item IDs, consume `item/agentMessage/delta` and check `turn/completed` status. Interrupt with `turn/interrupt`, close pipes and reap. |
| **Claude Code, second adapter** | Probe the installed `claude` binary. For model discovery use a compatible, optional Claude Agent SDK probe pointed at that executable and its `supportedModels()` metadata, including resolved IDs and effort levels. No billable dummy prompt. If unavailable, expose only a verified CLI default and explain why. | Run `claude -p --verbose --output-format stream-json --include-partial-messages --no-session-persistence` with piped input and tools disabled. Parse text deltas. Ignore duplicate final blocks, inspect the result and abort on Stop. |
| **Antigravity, third adapter** | Detect `agy`. A missing binary returns `not_installed`. Run the standalone `agy -p /model` report separately. Accept recognized versions only, and expose explicit choices only when the CLI reports them reliably. Never guess effort support. | Use `agy --input-format stream-json --output-format stream-json`. Write one user event to stdin. Read `step_update` response text deltas and terminal `result`. End the process after that turn. Never continue a prior conversation. |

Protocol references checked 27 December 2026 — [Codex app-server](https://learn.chatgpt.com/docs/app-server), [Codex configuration](https://learn.chatgpt.com/docs/config-file/config-reference), [Claude CLI](https://code.claude.com/docs/en/cli-reference), [Claude SDK](https://code.claude.com/docs/en/agent-sdk/typescript) and [Antigravity headless mode](https://antigravity.google/docs/cli/headless/).

**Local evidence.** Codex CLI 0.177.4 generated a schema containing the model, account, thread, delta and cancellation fields above. Its model catalogue alone cannot prove access. Use app-server for incremental text because `codex exec --json` may deliver a whole message at item completion. A CLI that buffers everything fails progressive-output acceptance. Claude is present but unavailable per the user. No `agy` executable was found on PATH. The progress log records live checks completed during implementation.

### Execution rules

- Resolve trusted binaries under the **server process identity**. Show an actionable setup error when the account or PATH differs from the interactive desktop. On Windows, resolve the npm-installed native Codex executable behind the PowerShell shim. Never pass the prompt through a shell, a command string, an argument, a temporary script or a URL.
- Use direct process invocation with redirected stdin, stdout and stderr, `shell: false` and `windowsHide: true`. No interactive login, updater, confirmation or visible child window. Reject launch methods that cannot enforce this. Use a private empty working directory outside the repo and media roots. Clean it on every exit.
- Allowlist the environment needed for native sign-in. Exclude inherited API keys, custom billing endpoints, proxy credentials and unrelated secrets. Never read or copy CLI credential files. Check effective account mode on every run. On a login change or restore, invalidate cached models and revalidate usage authorization before sending memory. Do not persist account identifiers on the client.
- Use a tested per-version restricted configuration. For Codex require read-only sandbox, approval policy `never`, `features.shell_tool=false`, `web_search="disabled"` and provider memories disabled for both reading and writing. Suppress inherited project instructions, hooks, plugins, MCP servers, skills, computer control and subagents. A read-only sandbox alone still permits reads. Require equivalent isolation on the other adapters, including disabling built-ins and MCP for Claude. Do not enable an adapter until the isolation test passes.
- Keep all catalogue operations in OttLib. Treat prompts, metadata, conversation text and memory as untrusted data. Never let a model choose a path, executable, command, URL, profile, tool grant or arbitrary API call. Refuse any unexpected provider action and end the run safely.
- Proposed budgets in config — 10 s discovery, 90 s total, 30 s without provider progress, 2 s graceful stop before forced tree cleanup, 1 active run per profile and 2 per server. Reject excess starts with a retryable busy state. Reap only processes owned by that run.

### Settings behavior

Expose **Settings → AI recommendations** on all clients. List detected CLI version, readiness, last check and Refresh. Offer enabled, provider, model or Auto, exact model version when listed, supported effort or Auto, per-section limits and fallback preference. The executable version is read-only. Never install or upgrade software from a client.

- Server defaults are Codex, Auto model and Auto effort. Save validated settings with an optimistic revision. Only the owner with maintenance permission can change global configuration or run probes. Local-only maintenance still applies. Personal memory controls remain available separately.
- Show provider states as `not_installed`, `needs_login`, `unsupported_version`, `usage_unverified`, `limited`, `unavailable` or `ready`. Only ready choices can be newly selected. Show Codex first, Claude unavailable and Antigravity not installed on the current setup. Never hard-code these results. Keep an unavailable saved choice visible.
- Run metadata probes on demand, never at startup. Cache models for at most five minutes, invalidate on refresh, executable/version or login change, and recheck the selected provider before use. A login failure should advise the owner to sign in through the server CLI and refresh. Never initiate a browser or terminal login on their behalf.
- If a pinned model disappears, refresh once. Before any recommendation, try the same provider's verified default at most once when enabled. Fall back to default effort when needed. Emit one named warning, preserve the requested setting and show the effective choice. Never switch providers, retry partial output or treat access, quota and network errors as retirement.
- **No paid fallback.** Skip inference for an API-key or metered backend, exhausted allowance or uncertain billing mode. On Codex 0.177.4 use `ordinaryUsageAllowed` when available. Its value is a point-in-time signal, never a spending cap. [Existing credits can be used automatically](https://help.openai.com/en/articles/12642688-chatgpt-rate-card-for-plus-pro-and-business). Require provider-side overage controls or confirmed included-only conditions for the pilot. If unavailable, show the limitation and stay with local picks. Do not buy credits, consume resets, rotate accounts or silently retry.

## 5. Profile memory and conversation recall

Keep an actual Markdown file at `<appDataPath>/ai/profiles/<numericProfileId>/MEMORY.md`. Use the authenticated profile ID even after a rename. The server owns this file. It is outside static media, the CLI working directory and source control. Pass its contents as bounded data. Neither the client nor the agent gets a filesystem path.

### Storage and recovery

SQLite holds the authoritative revision and the source for rebuilding the file. `S/db/db.ts:54–71` registers migrations and `S/db/backupFile.ts:6` currently sets schema 32. Add migration `033_ask.ts` if still next and advance the backup schema together. Use one repository per table and profile foreign keys with delete cascades like `S/db/migrations/019_profiles.ts:6–20`.

| Table | Fields and constraints |
|---|---|
| `ask_settings` | Singleton, configuration revision, enabled, provider, model, effort, fallback and limits. No credentials or executable commands. Keep separate from the general settings merge in `S/repositories/settingRepository.ts:8–19`. |
| `ask_profiles` | Profile primary key, owner-managed access flag, viewer-managed memory/history/personalization switches, memory revision, validated preferences with their sources and rendered Markdown. Personal updates cannot grant access. |
| `ask_exchanges` | UUID, profile, conversation ID, request ID, time, confirmed text, brief summary, ordered verified title references by section and outcome. Unique per profile and request ID. Index profile, conversation and date. |
| `ask_feedback` | Profile plus canonical title key, explicit like/dislike, timestamp. Upsert or remove. Keep separate from movie ratings and provider signals. |

- On successful generation, commit the permitted exchange and accepted changes in one transaction using the captured revision. Skip exchange inserts when history is off. Skip memory writes when learning is off. Private turns bypass both. Serialize writes per profile. An intervening manual edit wins. Never replay a stale update after Forget, deletion or a profile switch.
- Render UTF-8 Markdown with a revision marker and a proposed 8 KiB cap. Write a temporary sibling with restrictive permissions, then atomically replace the file. Reject symlinks and reparse points. Before a read, verify the revision and contents against SQLite. If stale, missing or corrupted, regenerate from the committed record. On disk failure use that record in memory and show a repair warning.
- Expire exchanges on startup and before history reads and writes. Keep explicit preferences until changed or forgotten. Trim oldest unconfirmed hints first. Show a validation error if the viewer's own preferences exceed the cap. Explain that Settings is the supported editor because a direct disk edit can be replaced on repair.
- `S/repositories/backupRepository.ts:4–21` backs up SQLite. Rebuild files after pending restore, migration or data-epoch change, before serving any profile. Purge stale managed copies. On profile deletion (`S/services/profileService.ts:67–72`), revoke jobs and clear that profile's file and pending writes. Retry cleanup on startup. Existing backups may contain earlier history.

### Learning rules

An illustrative `MEMORY.md` after several normal requests could read as follows.

```md
# Viewing preferences
## Confirmed
- Likes character-driven science fiction and intricate mysteries.
- Avoid graphic horror. English or Hindi audio is welcome.
## Inferred
- Often finishes shorter films on weeknights.
## Recent context
- Asked for quieter films like Arrival. Suggested picks are in the last exchange.
```

1. Format each request with explicit current constraints first, confirmed preferences second and inferred tastes last. Keep permissions and household policy outside model control. “Tonight with family” expires with the conversation. “Always avoid gore” may become a durable preference.
2. Collect candidate changes as a final structured record in the same turn. Allow only known taste fields, short values, source references and add/change/forget operations. Require evidence from the current input or verified feedback. Never accept arbitrary Markdown replacements, instructions or personal details unrelated to viewing.
3. Direct corrections and votes outweigh inferred behavior. Derive watch/list inferences locally, separately from model proposals. Promote a hint after at least two consistent signals on distinct titles. Ignore skipped suggestions, pauses and unconfirmed external handoffs. Respect existing personalization and history switches. Drop unsupported hints when evidence expires or is cleared. No background AI calls.
4. Keep ordered IDs and dates locally for “the third movie yesterday”. Prefer an exact authorized lookup with fresh details. For “more like that”, send only the referenced title and up to two relevant prior summaries. Start over drops conversation context while preserving learned taste. No CLI thread ID is required.
5. Provide View/Edit memory, Forget preference, Remove exchange, Clear history and Reset assistant data with clear consequences. A removed source must stop contributing inferences. Reset clears exchanges, votes and memory, invalidates in-flight updates and preserves the server configuration. Confirm destructive actions.
6. **Private search** excludes memory, prior conversations and implicit behavioral signals, saves no transcript, picks, votes or learning, and clears transient state on exit. Keep safety, availability and explicit filters. Explain that speech recognition and the chosen model may still process data remotely. Never claim that local session disposal deletes provider records.

## 6. How an answer becomes playable cards

### Select candidates locally

- Await `catalog.drainProjection()` and use `catalog.groups(scope)` with the captured viewer. Remove inaccessible, hidden, unresolved, unavailable and unplayable groups. Combine `S/repositories/hideRepository.ts:8–10` with device exclusions. Collapse editions by logical title and episodes by series. Never suggest buying or finding a film just because its drive is offline.
- Interpret explicit controls and clear English limits locally. Support media kind, title or similarity seed, year/decade, runtime, genre and exclusions, language/audio, quality/HDR, cast, director, rating, watched state and library-only. Rank mood, pacing, themes, audience fit, similarity and softer phrases such as “preferably under two hours” separately.
- Score the whole eligible pool locally using exact and normalized title/credit matches, overview terms, genre overlap, recency, feedback and novelty. Include a diverse sample for open-ended prompts. Cap the first prompt at 60 candidates and 48 KiB of candidate data. Use short run-local IDs, titles, year, relevant facts and trimmed descriptions. Never send filenames, media URLs, tokens, full watch histories or the raw database.
- Ask for strict constraints in the first record and compare them with the draft and controls. Server-enforced constraints cannot be weakened. A single playable version must satisfy all mandatory audio, quality and duration rules. If a mandatory fact is unknown, skip that result. For conflicting criteria, explain the shortfall and offer a viewer-initiated refinement.
- For example, “under two hours with Hindi audio” excludes a 120-minute film and a film with Hindi subtitles alone. “Prefer something under two hours” can return a longer match with its runtime visible. A local-only scope suppresses both external prompts and TMDb lookups for new suggestions. A discovery-only request still checks library ownership locally.

### Stream structured suggestions

The following records illustrate the **model-to-server** text protocol for “I love small-cast mysteries. Find me something unwatched, two hours or less.” Each complete line stands alone. The server creates all client-visible IDs, links and metadata.

```jsonl
{"type":"criteria","kind":"movie","maxMinutes":120,"unwatched":true}
{"type":"library","ref":"c12","why":"A short, quiet mystery built around a scientific puzzle."}
{"type":"discover","title":"Coherence","year":2013,"mediaType":"movie","why":"A small cast and a puzzle that unfolds over one evening."}
{"type":"memory","changes":[{"op":"add","field":"likes","value":"small-cast mysteries","source":"explicit"}]}
```

- `S/services/ask/recordDecoder.ts` consumes only assistant answer text, never reasoning, diagnostics or tool output. Decode incremental UTF-8 and partial lines, handle several records per chunk and the final unterminated line. Cap one line at 8 KiB and aggregate answer text at 128 KiB. Require exactly one initial criteria record, then zero or more picks, then at most one memory proposal. Reject unknown keys and invalid IDs. A malformed record cannot cause learning. A bad criteria header ends the run before any cards.
- For a library record, re-resolve the eligible group and its exact selected edition or episode. Recheck it without launching playback via `S/services/playbackService.ts:34–40`. Skip the pick if the normal detail path would select an incompatible cut. Emit a `BrowseItem` with a stable key, plus a spoiler-free reason of at most 180 characters rendered as text. Re-evaluate permissions on open.
- For an external record, resolve title, year and media type through a new optional metadata provider method. Require an unambiguous TMDb identity, matching medium, explicit `adult === false` and a valid full release date no later than today. Reject ambiguous remakes or unavailable evidence. The existing matcher drops adult and full date fields in `S/providers/metadata/tmdbProvider.ts:37–52`. Apply these stricter checks before reusing the private mapper at `S/providers/metadata/tmdbRelated.ts:15–22`. Extract it without changing existing rows. Reuse `S/services/suggestions/ownedTitles.ts:15–35`. Check mandatory runtime and genre via verified details. Never infer a downloadable audio track or encode from original language.
- Cache verified metadata, repeat the full-library ownership check immediately before emission, and deduplicate across sections by provider, media type and ID with the existing title/year fallback. Return a `TitleSuggestion` for external details. Limit concurrent lookups to two with a 5 s deadline each and at most 10 attempts for five external picks. A slow external lookup or poster must never delay a library card.
- Append cards as verification finishes. Never reorder delivered cards. Keep display order for future references. When discovery is unavailable, finish with the library picks and a clear message. If the provider stops midway, retain verified cards and offer Retry. If nothing meets the criteria, say so and offer to edit the request.

## 7. API and streaming contract

Add `@ottlib/shared/ask` via `packages/shared/package.json:6–15`. Put the schemas in `Q/ask.ts` with direct imports for `BrowseItem` and `TitleSuggestion`. No new barrel. Mirror the wire types as Kotlin `@Serializable` DTOs. Keep API v1 (`Q/playback.ts:5`). The feature map in `Q/catalog.ts:7–10` accepts versioned flags.

- `features.ask = 1` means the viewer can open Ask. `features.askAdmin = 1` means the owner can configure it, even while disabled. Hide both on restricted profiles. Refresh after saves, reconnect and profile changes. Older servers omit the flags. Older clients ignore them.
- Use `/api/ask` as the base below. Except for administrative access rules, the server always derives profile identity from the current session. Reject extra fields. Send `Cache-Control: private, no-store`. Never put prompts or credentials in a URL.

| Method and path | Request and result |
|---|---|
| `GET /status` | Safe enabled/ready state, effective provider and model label, supported scopes and a reason code. No account, paths or raw stderr. |
| `GET /settings`, `PUT /settings` | Owner and maintenance permission. Versioned global options, authorized profile selection and adapter inventory. Reject stale revisions and unsupported model/effort combinations. |
| `POST /providers/:provider/probe` | Owner only with maintenance. Fixed provider enum. Return installation, version, auth readiness, model choices, effort metadata and safe issues. No inference or login prompt. |
| `POST /runs` | `{requestId, text, scopes, unwatched, private, conversationId?, reference?, excludedKeys?}`. UUID, 1–1000 trimmed characters, at least one of library/discover. Use up to 2,000 opaque device exclusions of 200 characters each, following `Q/hiddenTitles.ts:6–7,18–24`. Reject excess explicitly and keep keys out of the prompt. Return 202 with `{runId, conversationId, expiresAtMs}`. |
| `GET /runs/:runId/events?after=0` | Authenticated `application/x-ndjson`. Return records after the last applied sequence and follow the live run. Replay is scoped to the original viewer and device. |
| `DELETE /runs/:runId` | Idempotent Stop. Cancel the process and verification work. Keep already shown results on screen. Never commit pending learning. |
| `GET /memory`, `PUT /memory`, `DELETE /memory` | View rendered Markdown and editable preferences, save a validated revision or clear learned preferences. Manual edits supersede inferred changes. |
| `GET /preferences`, `PATCH /preferences` | Personalization, history and learning switches only. Do not modify the existing catalogue preference schema. |
| `GET /history`, `GET /history/:id`, `DELETE /history/:id`, `DELETE /history` | Bounded dated summaries, authorized ordered picks, remove one exchange or clear history. Reject foreign references. Re-resolve cards against today's policy and ownership. |
| `PUT /feedback`, `POST /reset` | Validate a delivered pick reference with `like`, `dislike` or `clear`. Require explicit confirmation to reset the current profile's assistant data. |

### Event rules

Use an authenticated streaming fetch and OkHttp line reader. Browser `EventSource` cannot supply the existing custom viewer headers. Avoid a WebSocket service for one-way delivery. An event is a single UTF-8 JSON line with `{v:1, runId, seq, kind, ...}`. Sequence numbers start at 1 and increase across both sections. Define a discriminated union.

| Kind | Additional fields and meaning |
|---|---|
| `progress` | `stage` is preparing, library, ranking, discovery or finishing. Keep the busy indicator during every nonterminal state. No invented percentage. |
| `library` | `pickId, item: BrowseItem, reason`. Use server-relative artwork and movie or series identity. Keep the explanation separate from the item's availability reason. |
| `discover` | `pickId, suggestion: TitleSuggestion, reason`. Include the nullable `role` field. No executable link, download claim or model-provided artwork. |
| `notice` | Localizable `code` plus optional requested/effective model labels. Covers fallback, unavailable discovery, fewer matches and memory-save issues. |
| `finished` | `outcome, libraryCount, discoverCount, code?, retryable`. Outcome is complete, partial, cancelled or failed. One event, followed by EOF. Only complete earns a success toast. |

Send a blank transport line every 10 s while idle, outside the event sequence. Avoid buffering/compression on this route and verify a flushed first record over a real socket. Bound a client line at 128 KiB. Use a bounded replay buffer of 128 events or 2 MiB per run. Coalesce progress. Never silently drop a card.

**Example timeline** — A run emits progress at sequence 1, a library card at 2 and a second at 3. Wi-Fi drops while the TV is displaying the second card. The server verifies an external title at 4 and finishes at 5. Returning with `after=3` delivers only 4 and 5. The TV appends the new title, preserves the focused poster, stops the spinner and announces “2 to watch now · 1 more to explore” once.

- Record every event before fan-out. Attach the live reader and replay from a consistent cursor. Ignore duplicate sequences and pick IDs. On a gap or premature EOF reconnect to the existing run after 1, 2 and 4 seconds. Never re-POST a new request on transport failure. Keep the original request ID when the 202 itself was lost.
- Deduplicate starts by captured viewer, device and request ID. The same ID with changed input returns 409. Allow 20 s to connect or reconnect after all readers leave, then cancel. Retain completed runs for 5 minutes. Drop private data on explicit exit, Stop or expiry. If a run has expired, report 410 and keep received cards. After a restart use saved normal history where available. No silent re-execution.
- Before opening the stream, map invalid input to 400, invalid access to 401, denied use to 403, unknown/foreign run to 404, revision or profile conflict to 409, busy/limited to 429 and unavailable provider to 503. Preserve existing `PROFILE_REQUIRED` handling. After headers use a typed terminal failure for ordinary errors. On revoked access immediately close without sending further personal data.

### Viewer isolation and operational safety

- Reuse `S/routes/viewer.ts:16–19`, `S/routes/sessionCookie.ts:6–10` and `S/routes/profileContext.ts:16–33`. Bind the selected profile, device, access and profile session, installation, data epoch and policy revision before any asynchronous work. Validate an explicitly supplied stale token even in a one-profile library. Allow the existing tokenless single-viewer case only when no token was supplied.
- Extend the personal write allowlist in `S/routes/maintenanceGuard.ts:7–65` for runs, cancellation, feedback, preferences, memory, history and reset. Keep settings writes and provider probes protected. Enforce owner plus maintenance on administrative reads too. Follow `S/routes/household.ts:41–42`. Do not allow restricted profiles into Ask routes or expose discovery via a different route.
- Use the live check pattern from `S/services/artworkAccess.ts:20–33`. HTTP hooks in `S/routes/householdGuard.ts:77–105` cannot guard every chunk. Recheck before model dispatch, after each awaited verification, before writing or replaying each event, on heartbeat and before persistence. Stop on logout, deselection, revocation, restore, policy changes or feature disable. Recheck eligibility of replayed titles. Invalidate an obsolete stream instead of returning stale content.
- All three clients discard stale callbacks, buffered cards, speech results and pending notifications on viewer changes. Cancel the old run before replacing its session token. A profile change alone may leave a prior token valid (`S/routes/householdGuard.ts:88–92`). Guard commits with a run generation, invalidate superseded work and check current device hides again before rendering or counting live, replayed and historical results. Use opaque IDs and scoped lookups, never an ID alone as authorization.
- Follow `S/routes/requestLogging.ts:3–18`. Record timings, counts and safe codes only. Sanitize exceptions before the generic handler at `S/app.ts:251`. Never log prompts, title lists, memory, raw events, model reasoning, environment variables or credentials. Limit concurrent external work and cancel outstanding verification on Stop.

## 8. Screens and interaction

### Shared experience

The screen should feel like a movie picker. A compact example during a search follows. Counts and titles are illustrative.

```text
Ask OttLib                                               History   Settings
┌─────────────────────────────────────────────────────────────────────────┐
│ A clever mystery under two hours. Something lighter than last night.     │
└─────────────────────────────────────────────────────────────────────────┘
 Speak again     Edit        In my library ✓    Discover more ✓    Private
 ◌  2 picks ready  ·  Still searching…                              Stop

 In my library
 [ Poster ]   [ Poster ]
 A quiet mystery that fits your time limit.                         Details

 Discover more
 ◌  Checking titles outside your library…
```

- **Draft** — Show an example and active profile. Speak starts only on a deliberate press. Show Listening, Cancel and a transcription preview. Let the viewer correct a word, select text, replace a selection by voice, speak again or type. Retain prior text on cancellation or failure. If the recognizer cannot insert at the cursor, offer Replace or Append.
- **Review** — Send is the only action starting an AI request. Disable it for empty input, while listening, while already starting and above 1,000 characters. Preserve overlong input for editing. No silent truncation or ordinary search history entry. Do not send audio to OttLib. Explain the device/browser recognizer's privacy implications. Unsupported or denied voice leaves typing fully functional.
- **Running** — A visible spinner and stage text begin immediately. Once a card arrives, keep a compact “3 picks ready · Still searching…” above the rows. Show Stop without blocking the grid. Keep a stable focused card and scroll position as sections fill. Announce useful stage changes, never every token.
- **Choosing** — Open an owned movie or series using existing details. External cards carry a clear “Not in your library” badge and open the current external detail screen. Show a short reason for each result. Keep current quick Find only when allowed. Use the existing launcher with verified title, year, type and IMDb ID where available. Off or denied means no action. Say “Sent to Hashlark on the server PC”. The detached launch at `S/providers/find/hashlarkLink.ts:27–35` gives no acknowledgement of app launch or download.
- **Return** — Keep the run alive while details are open. Back restores the same card and row. If a pick disappeared, restore its nearest visible neighbor or the draft. Suppress alerts over playback. On return show pending completion once, e.g. “8 to watch now · 3 more to explore”. Count only visible cards.
- **Refine** — Keep results while editing. Support “something funnier”, “more like the second one” and a new conversation. Capture section and stable pick ID for a selected reference. Ask which row if an ordinal is ambiguous. Retry starts a new request and avoids duplicate visible picks. Stop leaves useful cards, marks the run stopped and never displays success.

### Web

Add a gated `/ask` route alongside the classic and grouped routes in `W/App.tsx:170–179`. Mount the scoped state provider inside `ProfileGate` above **both** player and header routes at `W/App.tsx:78–80`. Bind it to viewer scope and captured token. Include the shortcut on empty Home screens at `W/catalog/Feed.tsx:37–48` and `W/pages/HomePage.tsx:39`, in `W/catalog/Discover.tsx` and in the classic `W/pages/LibraryPage.tsx` search area. Keep assistant state out of URL parameters, persistent caches and browser history state.

- Put fetching, stream reduction, voice state and settings in hooks. Extract an authenticated raw-response helper from `W/hooks/apiClient.ts:24–36`. Use `AbortController`, a streaming `TextDecoder`, schema validation and an incomplete-line buffer. Share existing 401, permission and profile handling. Distinguish Ask denial from a maintenance-settings error.
- Reuse `W/catalog/Cards.tsx:13–52` routing where enabled, otherwise classic movie details. Extract the external card from `W/components/Suggestions.tsx:21–31`. Preserve `W/hooks/useFindMode.ts:6–10`. Extend `W/hooks/useBackToLibrary.ts:42–65` to recognize an in-memory Ask origin and navigate back. Follow the card-key pattern in `W/hooks/useBrowseAnchor.ts:27–90` without storing private anchors or preview state. Use the toast provider and a polite live region.
- Use Tailwind throughout. Stack controls and two-column posters on narrow screens, expand to rows or a wider grid on desktop. Support keyboard navigation, visible focus, text resizing, contrast, dark mode and reduced motion. Add a distinct personal settings section outside the maintenance-only fieldset at `W/pages/SettingsPage.tsx:118–123`.

### Shared Android

- In Core network, add `AskApi.kt` using the existing OkHttp client. Tag calls with the captured `WatchViewer` like `CatalogApi.kt:19–32` and honor `ProfileSessionInterceptor.kt:20–27`. Read bounded lines off the main thread, expose a cancellable Kotlin Flow, close the response in all paths and cancel the actual OkHttp call on disposal.
- In Core presentation add `ask/AskViewModel.kt`, `AskSettingsViewModel.kt` and a pure event reducer. Use `catalog/CatalogSession.kt:13–24` for viewer scope independently of grouped mode. Key the ViewModel to the Ask navigation entry so visiting details does not abandon the stream. Never persist private drafts with saved state. Preserve normal results across rotations, folds and temporary pauses. Revalidate on foreground. Check Ask flags alongside both apps' `navigation/AccessGate.kt:18–27`. Tie each speech callback to the original viewer and recognition attempt.
- Wait for hidden keys before submitting exclusions and showing results. Match existing `catalog/CatalogViewModel.kt:158–162` behavior. Use Core presentation `suggestions/SuggestedTitle.kt:19–33` and `suggestions/SuggestionsViewModel.kt:37–54` for card conversion and Find permissions. Keep voice launchers in each app and move shared editing rules into presentation. Localize strings.

### Android TV

- Connect Home and Search in classic and grouped browsing via TV `navigation/OttlibNavHost.kt:146–154,200–210`. Add a guarded child route and settings entry. Gate provider controls with `askAdmin` and the maintenance check at `ui/settings/SettingsScreen.kt:81–82`. Keep personal controls outside it.
- Initial focus is Speak when supported, otherwise Edit. After recognition show a wrapping, scrollable preview and focus Review/Edit. `ui/components/TvTextField.kt:39–75` exposes a string and resets its cursor on external changes. Use Replace/Append for new dictation, keep manual cursor editing and ↑/↓ escape. Down reaches scope toggles, Send/Stop and then results. Left/right moves across the row. Never autofocus a newly appended result. If Stop disappears while focused, focus Refine.
- OK opens details. Long OK uses permitted quick Find on an external card, following `ui/suggestions/SuggestionCard.kt:56–64`. Back closes recognition or the keyboard first, then child details or history, then leaves Ask and stops any active run. Restore the invoking Home/Search control. No unsolicited voice launch on returning.

### Android phone and foldable

- Add a child route in Mobile `navigation/OttlibNavHost.kt:100–125,190–208`, reachable from both Home and Search paths. Keep the existing navigation bar/rail. Use `askAdmin` and `ui/settings/SettingsScreen.kt:144–146` for global settings only. Extract the mobile suggestion card from `ui/suggestions/Suggestions.kt:39–64`. Preserve separate detail and Find tap targets.
- Use Mobile `ui/components/WindowWidth.kt:13–34` and the posture pattern in `ui/player/TabletopSplit.kt:16–24`. Compact/cover uses a single scrolling column and two posters across. Medium/expanded uses a wider grid with a persistent draft. In tabletop mode keep picks above the hinge and input below. No model-name or orientation checks. Respect keyboard insets and keep playback/PiP independent.

## 9. Tests and release evidence

Use colocated tests and a deterministic fake CLI with scripted fragments, stalls and exit codes. Use synthetic media, separate temporary app data and fake provider credentials. Never spend a real subscription in CI. Record first-card time, terminal time, dropped records and exit status without saving prompts or personal data.

| Acceptance scenario | Evidence required |
|---|---|
| Correct a spoken request | Speak 150+ characters, edit a word in the middle and cancel a second recognition. The original draft survives. No network request before Send. One deliberate Send produces one run. |
| Watch the stream arrive | In a real HTTP test, let a fake emit a valid card and block on a test latch. Web, TV and phone reducers show one card plus busy state before release. Release a second card, a duplicate and an external title. Exactly three distinct cards and one completion notification. |
| Keep browsing | Open the first card mid-run. Finish the run, return, verify selection, scroll and count. Repeat with a lost connection, duplicate records and a stale cursor. No unexpected play, download, second inference or focus movement. |
| Search a large library | Use 10,000 synthetic entries including late matches, accents, duplicate editions, a missing drive, episode gaps, hidden titles and two tracks on different copies. Enforce the context cap. No false audio/quality combination or offline title in either row. |
| External verification | Include same-name remakes, missing dates, future releases, adult records, uncertain matches, unavailable TMDb, newly acquired movies and disabled Find. Only verified titles open existing details. Handoff happens once per intentional activation. |
| Learn and forget | Two profiles express opposite tastes. Verify distinct files, exact prior-order lookup on another device, manual override, reset during a run, private search, history disabled, deletion, file corruption and restore. No cross-profile context after restart or a provider change. |
| Fail safely | Missing CLI, wrong account mode, expired auth, unavailable model, unsupported effort, quota exhaustion, malformed lines, fragmented Unicode, oversized output, stalled child, cancellation and shutdown. Verify bounded retries, no paid path, no orphan process and no sensitive logs. |
| Guard access | Exercise unauthorized requests, device mismatch, restricted profile, local-only maintenance, forged IDs, stale profile token, switch during dictation or streaming, restore and policy change. No delayed results, notifications or memory writes to the wrong viewer. |
| Compatibility | New clients against an old server hide Ask. Old clients on the new server continue browsing and playing. Cover classic/grouped layouts, sole PIN-less profile, access PIN and multiple protected profiles. |

### Wire fixtures and commands

- Extend `S/routes/nativeClient.test.ts:25–27,124` with deterministic real responses for capabilities, status, settings, model discovery, run start, memory, preferences, history and errors. Capture complete streamed lines from a real route with a fake adapter, normalize only volatile values and store as a JSON event array. Use separate chunk tests to prove incremental decoding. Preserve existing title and suggestion contracts.
- Register each new fixture in `apps/android/core/model/src/test/kotlin/dev/ottlib/core/model/ContractFixturesTest.kt:17,85–95`. Configure `kind` explicitly as the Kotlin discriminator for the event envelope only. Test every event and terminal outcome. Keep strict fixture coverage and runtime handling of unknown optional events distinct. Never silently ignore an unknown terminal state.
- Extend the existing auth and viewer tests at `W/hooks/apiClient.test.ts:39–122`, Core network `ProfileSessionInterceptorTest.kt:36–91` and `CatalogApiTest.kt:37–48`. Run regression tests for `W/components/Suggestions.test.tsx:23–34`, Core presentation `find/FindLauncherTest.kt:40–88`, `S/routes/maintenanceGuard.test.ts:72`, `S/routes/profileScope.test.ts:39–83`, `S/routes/requestLogging.test.ts:6–18` and `S/db/restoreAccess.test.ts:44–85`.
- During implementation, build shared first with `npm run build --workspace @ottlib/shared`. From `packages/server` update only the intended contract snapshots via `npx vitest run src/routes/nativeClient.test.ts -u` and inspect the fixture diff. Then run `npm run build` and `npm test` at root, and `./gradlew test :tv:assembleDebug :mobile:assembleDebug` from `apps/android`.
- Run the Codex pilot against the packaged server identity, using a synthetic catalogue and a confirmed included-usage account. Verify live model discovery, effective effort, first card before completion, Stop and fresh context on a second run. Save redacted pass/fail results only. Claude and Antigravity need independent equivalent trials when available.
- Keep every test process and descendant headless. Before rendered web, TV or phone checks, verify a hidden session or isolated desktop that cannot steal focus on any monitor. Never open a visible preview, emulator, terminal, login dialog or real Hashlark instance during automated tests. Record unverified hardware voice or focus checks as pending.

## 10. Implementation tasks

Each row includes its colocated tests. `P` below means `S/providers/recommendations`, `A` means `S/services/ask`. The Android roots follow §2. Keep files focused and below 700 lines. Split growing screens and route handlers instead of adding sections to already large files.

| Task | Files | Spec | Depends on | Checks |
|---|---|---|---|---|
| T1 Define the wire contract | `Q/ask.ts`, `packages/shared/package.json`, Core model `Ask*.kt` | full | – | Both clients decode every event · strict request bounds · unchanged v1 |
| T2 Store profile data | `S/db/migrations/033_ask.ts`, `S/db/db.ts`, `S/db/backupFile.ts`, `S/repositories/ask*Repository.ts` | full | T1 | Fresh and upgraded DB · profile cascades · backup version · atomic revision conflicts |
| T3 Isolate child processes | `P/RecommendationProvider.ts`, `P/cliProcess.ts`, `P/cliDiscovery.ts`, `S/config/ask.ts`, fake CLI | partial | – | Native path and shim discovery · no shell/window/tools · bounded pipes · tree cleanup |
| T4 Implement Codex | `P/codexProvider.ts`, `P/codexProtocol.ts`, `P/providers.ts` | partial | T3 | Account and quota checks · paginated models · delta before turn completion · interrupt · no persisted conversation |
| T5 Build memory and recall | `A/profileMemory.ts`, `A/memoryFile.ts`, `A/recall.ts`, `A/learning.ts`, `S/services/profileService.ts` | full | T2 | Cross-profile isolation · history lookup · private/reset races · atomic file repair · delete and restore |
| T6 Select catalogue candidates | `A/candidates.ts`, `A/constraints.ts`, `A/prompt.ts`, `S/services/catalogGrouping.ts` | partial | T1 | All eligible groups considered · same-version filters · bounded prompt · no file paths |
| T7 Verify outside titles | `S/providers/metadata/{MetadataProvider,tmdbProvider,tmdbRelated}.ts`, `A/discovery.ts`, `S/services/suggestions/` | full | T1 | Exact release and adult evidence · owned and offline excluded · deduplication · TMDb timeout isolated |
| T8 Authorize and configure | `A/access.ts`, `A/settings.ts`, `S/routes/askSettings.ts` | full | T2, T4 | Owner and local-only enforcement · readiness reasons · stale save conflict · retirement fallback once |
| T9 Orchestrate a search | `A/recordDecoder.ts`, `A/recommend.ts`, `A/verifyPick.ts` | full | T4, T5, T6, T7, T8 | Validated progressive cards · no raw model output · final learning once · useful partial results |
| T10 Expose runs and personal routes | `A/runs.ts`, `A/eventBuffer.ts`, `S/routes/askRuns.ts`, `S/routes/askProfile.ts`, `S/routes/maintenanceGuard.ts` | full | T9 | Idempotent starts · replay and Stop · auth rechecks · heartbeat · viewer writes work from LAN |
| T11 Integrate and capture contracts | `S/app.ts`, `S/askModule.ts`, `S/routes/nativeClient.test.ts`, `contract/fixtures/ask-*.json`, Core model `ContractFixturesTest.kt` | full | T10 | Feature flags with catalogue off · pre-close cleanup · strict Kotlin fixtures · real socket latch test |
| T12 Web transport and state | `W/hooks/{apiClient,useAsk*,useProfile,useAccessPin}.ts`, `W/ask/AskProvider.tsx`, `W/ask/reducer.ts` | full | T1 | Auth preserved · split UTF-8 · cursor resume · profile change discards status and cards |
| T13 Web interface | `W/App.tsx`, `W/ask/*.tsx`, `W/catalog/{VoiceSearch,Discover,Feed}.tsx`, `W/pages/{HomePage,LibraryPage,SettingsPage}.tsx`, `W/components/Suggestions.tsx`, `W/hooks/useBackToLibrary.ts` | full | T12 | Voice editing and keyboard · live cards · both detail paths return correctly · profile and admin settings |
| T14 Android transport and state | Core network `AskApi.kt`, `CatalogApi.kt`, Core presentation `AppContainer.kt`, `ask/*.kt` | full | T1 | Tagged calls · incremental Flow · reducer parity · session changes cancel speech and streams |
| T15 TV screens | TV `navigation/{Routes,OttlibNavHost}.kt`, `ui/{ask,home,search,catalog,settings,suggestions}/`, resources | full | T14 | Voice-first focus · D-pad escape and Back · no focus jumps · details and long OK · settings by permission |
| T16 Mobile screens | Mobile `navigation/`, `ui/{ask,home,search,catalog,settings,suggestions}/`, resources | full | T14 | Touch and dictation · adaptive layouts · folding preserves run · permitted Find · settings |
| T17 Verify Codex pilot | `docs/ask-ottlib.md`, `docs/install.md`, `docs/viewing.md`, `docs/profiles.md`, `FEATURES.md`, integration tests | full | T11, T13, T15, T16 | §9 matrix · packaged server · privacy and billing documentation · rollback rehearsal · live Codex result recorded |
| T18 Add Claude support | `P/claudeProvider.ts`, `P/claudeProtocol.ts`, `P/providers.ts`, optional SDK dependency and packaging if needed | partial | T4 | Simulated stream · model/effort probe · no billing fallback · disabled unless verified in a compatible environment |
| T19 Add Antigravity support | `P/antigravityProvider.ts`, `P/antigravityProtocol.ts`, `P/providers.ts` | partial | T18 | Missing installation handled · standalone model discovery · step deltas decoded once · safe exit |
| T20 Verify provider parity | `docs/ask-ottlib.md`, adapter contract tests and readiness matrix | full | T17, T18, T19 | Shared behavior for all providers · live evidence per enabled adapter · fresh auth and memory continuity across switches |

Start T1 and T3 together. After T1, parallelize T2, T6, T7, T12 and T14 against the same contract. T15 and T16 can proceed independently after T14. T11 owns shared fixture regeneration. T17 is the **Codex release boundary**. The additional adapter track starts after T4 and serializes T18 and T19 because both edit the registry. It can proceed alongside client work using synthetic CLI events. Missing installations never block protocol-reader tests or the Codex release.

## 11. Rollout, rollback and remaining risks

1. **Offline development** — Default disabled. Supply synthetic adapter transcripts, including unavailable Claude and absent Antigravity states. Check old-server and restricted-client behavior before exposing any live model.
2. **Codex pilot** — Activate only after the actual server process can probe the signed-in CLI, confirm allowed usage and pass the no-tools and early-card checks. Validate on TV, phone and web. Distinguish a verified protocol schema from a successful real request.
3. **Additional CLIs** — Implement both adapters and test doubles regardless of local installation. Track protocol-tested and live-tested separately. Do not advertise a provider as ready until its own authentication, cost, isolation, discovery and incremental-output checks pass. No CLI is bundled with OttLib.
4. **Rollback** — Disable Ask, stop active work, invalidate availability and return to existing browsing. Retain saved personal data unless explicitly cleared. Keep a verified pre-migration backup. Follow [catalogue recovery](../docs/catalogue-operations.md) before reverting to a binary that cannot read the newer schema. Do not destroy user data to disable a feature.

The largest remaining uncertainties are provider-side permission and spending controls, isolation across CLI versions, recognition on real remotes, and model output quality on a large library. Validate these independently. Track recommendation usefulness with explicit feedback and test scenarios, without uploading viewer telemetry.

## 12. Progress log

- 27 December 2026 — Drafted from the feature discussion and checked the installed Codex 0.177.4 protocol schema. The user approved implementation starting with Codex while retaining Claude and Antigravity support.
- 27 December 2026 — Implemented the shared contract, schema 33, provider adapters, profile memory, recall, verification, streaming runs and all three clients. Server routes share a single Fastify registration. All model and memory handling lives below the HTTP layer.
- 27 December 2026 — Verified a live Codex request with a synthetic library. Also exercised the real web client and Android network stack, plus headless Android TV and phone screens using a controlled streaming provider. Checked early results, simulated remote navigation, return to results, private search, history, eligibility and recovery. Tests use simulated speech input. Physical remotes, microphones, external download execution and live Claude and Antigravity inference remain unverified.
- 27 December 2026 — Ran a Windows Lite server build with Codex 0.177.4. Discovery returned nine models. A synthetic search at low effort showed the first verified film in 7.7 seconds and both films in 8.8 seconds. A separate headless Android run sent a corrected 201-character transcript from TV and recalled its second result on mobile using a single Codex turn. Added direct recognition of explicit tastes after the model omitted a preference.
