# Cross-client release evidence

Use the [verification matrix](../plans/tv-experience/verification.md) for acceptance criteria. Copy the record below into each release review. Prior baseline results apply only to their recorded revision.

1. Record the candidate commit, schema, [feature switches](catalogue-operations.md#deployment) and client versions. Use isolated databases, generated or licensed media, synthetic profiles and disposable devices. Keep household libraries and credentials out of the run.
2. From a clean checkout with the CI toolchain, run `npm ci`, `npm run build` and `npm test`. From `apps/android`, run `./gradlew test :tv:assembleDebug :mobile:assembleDebug`. Review native fixture changes against the shared schemas and strict Kotlin decoding. Regenerate fixtures only for intentional contract updates.
3. Follow the [fixture generator](../scripts/tv-experience/README.md) and [local smoke instructions](../scripts/tv-experience/qa/README.md). Keep HTTP timing, browser input, emulator observations and physical device results separate. Check decoded frames and visible subtitle cues. A successful media request alone proves delivery only.
4. Repeat the journeys below in release builds. Capture traces and screenshots with and without artwork. Redact URLs, paths, tokens, pairing codes, identifiers and personal data. Mark unsupported or unavailable combinations **unverified** and explain the gap.

| Matrix | Required observations |
| --- | --- |
| 0A–1E | Rehearse upgrade from schemas 24 and 26 through 28, interrupted projection, repeat startup and restore. Compare file IDs, unmatched items, shelves, history and relinks. Check old APKs and cached web builds. Test both local maintenance modes, refusal with files intact, safe initial focus, cancellation and survivor selection. Retry failed pages and reach results past 60. |
| 2A–2E | Finish on TV during an offline phone save. Restart, reconnect, switch profiles, seek backward and replay. Check stale ordered saves and legacy arrival order separately. Verify single, gap, episode, shelf and collection decisions. Rotate the access PIN while playing. |
| 3A–5C | Delay one optional row by five seconds. Check focus restoration, reduced motion, large text and screen readers. Test series spanning pages, edition changes, correction, My List, saved filters, empty results, missing art, changed policies and sleeping servers. |
| 6A–6F | Compare both TV controllers using a physical D-pad. Confirm one action per press, key release, scrub commit, idle jump, Back cancellation, track changes and picture controls. Check phone fold and PiP, web keyboard and fullscreen, early HLS end, real audio switch, MP4 copy and fallback, encoder cleanup and one recovery attempt. |
| 7A–7E | For enabled services test history clearing, restricted direct links and cached surfaces, pairing expiry and revocation, incorrect markers and manual corrections. Verify display restoration on exit and error. Record wake, QR and other unsupported client paths explicitly. |
| Recovery | Rehearse [rollback](catalogue-operations.md#upgrade-restore-and-rollback), recheck policy and reconcile pending writes, journal entries and newer history before reopening access. |

Measure at least 30 observations per common flow on a documented LAN with cache state recorded. For remote latency trace 200 physical key moves. Check memory and encoder sessions over 20 browse/play/Back cycles. Compare against [performance targets](../plans/tv-experience/verification.md#4-performance-and-release-targets). Keep optional modes off when qualification is incomplete. Block release on unsafe deletion, restricted data leakage, reversal of an ordered completion or wrong-file resume.

## Record for each candidate

| Field | Evidence |
| --- | --- |
| Revision and environment | Commit, server, schema before/after, web, APKs, toolchain, flags, permissions |
| Fixture and targets | Fixture revision, counts, devices, OS, display rate, browser, network, cache |
| Automated checks | Commands, exit status, pass/fail/skip counts, fixture diff |
| Journey and matrix IDs | Expected and observed result, simulated/emulated/physical, sanitized artifact links |
| Metrics by flow | Baseline and candidate sample size, median, p95, errors, memory, encoder counts |
| Recovery | Backup verified, restore rehearsal, before/after totals, pending saves, policy result |
| Decision | Ship or hold, enabled defaults, unsupported paths, open issues, owner and follow-up |
