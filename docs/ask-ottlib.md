# Ask OttLib

Ask OttLib helps you choose a movie or series on web, Android TV and Android phones or foldables. It is off on a new server. A viewer can ask in plain English, change the transcript before sending, then open a result while the search continues.

## Set up the server

1. Back up the library before upgrading. Install a server and clients that include Ask OttLib. Older clients still browse and play media.
2. Install the native Codex CLI on the server and sign in with the subscription under the same OS user that runs OttLib. Keep that user's CLI installation, configuration and search path trusted. A background service may run as a different user. The server looks on its own `PATH` and in the user's local bin directory. It can resolve npm's bundled native Codex executable on Windows.
3. In the owner profile, open **Settings → AI recommendations → Server settings**. With server-local maintenance enabled, use a browser on the server for this step. Otherwise an authorized owner can also configure the server from a TV or phone.
4. Select **Codex** and refresh the provider. Check the detected CLI version and available models. Use **Auto** to follow the provider's default, or select an offered model and one of its supported reasoning efforts. A versioned model appears when the CLI offers it. CLI upgrades and sign-in happen on the server.
5. Review the profiles with access, enable Ask OttLib and save. Start with the owner. An authorized profile still needs the usual OttLib PIN or profile selection when required. Restricted profiles cannot use Ask.
6. Optionally configure TMDb in the normal metadata settings for **Discover more**. Library recommendations work independently of discovery.

The default limits are ten library picks and five discoveries. You can set one to fifteen library picks and one to ten discoveries. OttLib may return fewer matches. Two profiles can search concurrently, with one active request per profile.

## Try it

Open **Ask OttLib** from Home or Search, or visit `/ask` in the web app. Try “A funny mystery under two hours with Hindi audio. Avoid horror.” For a softer preference, try “A mystery, preferably under 90 minutes.”

- Select **Speak** if your device offers speech recognition, or type up to 1,000 characters. Review and edit the words, choose the sources and optionally select **Unwatched**. The search starts only when you select **Send**. Speech may be processed by your device's recognition service. Browser support and microphone permissions vary, particularly over plain HTTP on the LAN.
- Open any card immediately. The spinner and running count stay visible on the Ask screen until completion. **Stop** keeps the results already shown. Returning from details takes you back to your list.
- On TV, press Down from **Stop** to reach the first available card. Use Left or Right to move and OK to open it. **Refine** restores the submitted text. **Ask a follow-up** starts with an empty editor.
- **In my library** opens the usual playback details. OttLib checks the selected playable copy against mandatory audio, resolution and duration limits together. A title with only Hindi subtitles cannot satisfy a Hindi audio requirement.
- **Discover more** checks release, identity and ownership through TMDb. A title on a disconnected drive still counts as owned. External media cannot be verified against a required local audio track or video format. Open a verified suggestion to see details and choose **Find in Hashlark** where enabled. The existing Find configuration and permissions apply. Only a viewer can initiate a handoff.
- Choose **Like**, **Dislike** or **More like this** to refine results. Open **History** on the same profile from another device to continue a saved search. For “What was the third movie?”, specify the library or discovery row if both have a third pick.

## What is sent and saved

Each run starts a fresh server-side CLI conversation. The TV, phone and browser only sign in to OttLib. They never receive CLI credentials. All enabled profiles use the same configured server login. Enable only viewers and uses permitted by that account's provider. The profile list controls OttLib access and cannot extend subscription entitlements.

The CLI may send information to its provider. OttLib ranks eligible titles locally and sends the request and a shortlist of up to 60 candidates or 48 KiB of candidate data, whichever limit is reached first. The shortlist uses temporary references and movie facts. File paths, stream URLs, PINs, session tokens and profile identifiers are excluded. Enabled features can add a selected reference, a short conversation excerpt, recent feedback and the active profile's Markdown. Discovery sends proposed titles and years to TMDb.

Each profile has its own settings under **AI recommendations**.

| Control | Effect |
|---|---|
| Learn and use preferences | Remembers clear statements like “I love mysteries.” The model can also propose lasting viewing preferences. The server checks them against the request. Edit or forget individual preferences here. |
| Save conversation history | Keeps up to 20 successful exchanges for up to 90 days. Clear one entry or all history without erasing preferences. |
| Use viewing activity | Allows available profile signals, including votes, My List and permitted watch activity. The profile's broader personalization control also applies. |
| Private | Skips memory, prior conversations and activity-based personalization for the search. OttLib saves no exchange, vote or learning from it. The CLI and speech service may still process input remotely. |
| Reset assistant data | Removes this profile's exchanges, votes and memory. Server configuration and preference switches remain intact. |

The server keeps the authoritative records in SQLite and mirrors each profile's memory at `<data directory>/ai/profiles/<profile ID>/MEMORY.md`. The Markdown is capped at 8 KiB and replaced atomically. Use the settings editor to make changes. OttLib repairs missing or stale mirrors from the database, including after a restore. Protect the data directory and backups because they can contain personal preferences and request text. Removing data in OttLib cannot remove earlier backups or a provider's records.

## Provider readiness and costs

Ask uses the installed CLI login. There is no model API key field, metered API fallback or automatic change to another provider. Each live request uses the provider's allowance. Review the provider's usage and spending settings separately. A successful probe describes the current account state and cannot guarantee future billing.

| CLI | Adapter and checks |
|---|---|
| Codex | Tested live with 0.177.4. The adapter accepts the 0.177.x protocol family. It requires a supported ChatGPT login, ordinary usage allowed, remaining limits and explicit evidence of no usable credits. There is no override. It starts an ephemeral read-only thread in an empty working directory with tools disabled. The account's global Codex instructions can still load in this version. |
| Claude Code | Protocol-tested on simulated streams. Requires the 2.1.x protocol at patch 299 or later. Set `OTTLIB_ASK_CLAUDE_INCLUDED_ONLY=1` in the server environment only after independently confirming included usage and disabling paid overage. The adapter also checks the subscription login, selected model, tools and memory isolation before dispatch. |
| Antigravity | The `agy` adapter covers version checks, model discovery, usage and streaming in protocol tests. Native inference stays unavailable because the current headless handshake cannot verify isolation. The operator flag `OTTLIB_ASK_ANTIGRAVITY_INCLUDED_ONLY=1` alone cannot enable it. No installation is required for Codex. |

Model lists are cached for up to five minutes. Refresh after changing a login or installation. The CLI checks the current account again before receiving a request. If a saved choice disappears, optional fallback can use that provider's default once, before any output, and reports the change. Review and save a new choice to make it permanent. A sign-in or allowance failure cannot trigger a paid retry.

## Troubleshooting and recovery

- **No Ask shortcut** — Check the server version, active profile, access list and household policy. Owner settings are available before activation.
- **Not installed or sign-in required** — Check the OS user running OttLib and its native executable. OttLib never launches a login dialog. Change the login on the server, then refresh.
- **Included usage could not be verified** — Inspect the provider account. Leave Ask disabled until its checks pass. When an already configured provider becomes unavailable, the server can show clearly labeled local library matches. Discovery needs the provider.
- **Stream interrupted** — Clients reconnect to the same run using the last event number. If a proxy buffers responses, disable buffering for `/api/ask/runs/*/events`. A disconnected run has a 20-second grace period. Completed results are available for replay for up to five minutes.
- **Turn it off** — Disable Ask in server settings. This stops active work and preserves profile data. Database schema 33 includes Ask. Follow [catalogue recovery](catalogue-operations.md) before using an older server that requires a pre-upgrade backup.

For a developer smoke test after `npm run build`, run `node packages/server/dist/scripts/askPilot.js --live` from the repository root. This explicitly uses included Codex allowance with a disposable synthetic library. It checks the streamed picks, the Markdown mirror and the order of saved results from a second device identity. It prints status, counts and timing. The ordinary test suite uses simulated CLI responses.
