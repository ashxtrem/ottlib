import type { AskEvent, AskPick, AskRun, AskStart } from '@ottlib/shared/ask';

// Synthetic data shared by transport, reducer and static-render tests only.
export const id = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
export const run: AskRun = { runId: id(90), conversationId: id(91), expiresAtMs: 900000 };
export const request: AskStart = { text: 'A mystery', private: false, unwatched: true, scopes: ['library', 'discover'], requestId: id(92) };
export const envelope = (seq: number) => ({ runId: run.runId, v: 1 as const, seq });
export function owned(n = 1): Extract<AskPick, { kind: 'library' }> {
  return {
    kind: 'library', pickId: id(n), reason: 'A lighthearted mystery.',
    item: {
      key: 'title:' + n, kind: 'movie', title: 'Story ' + n, year: 2025, showKey: null, selectedSeason: null,
      selectedEpisode: null, seriesId: null, season: null, episode: null, provenance: 'provider', posterUrl: null,
      backdropUrl: null, artwork: {}, overview: null, genres: [], rating: null, available: true, watched: false,
      rewatch: false, resumePositionMs: null, durationMs: 5_400_000, editionId: 'one', movieId: n, inList: false,
      versionCount: 1, directors: [], metadataIncomplete: false, requiresConfirmation: false, reason: null,
      canPlay: true, canMaintain: false,
    },
  };
}
export function discovery(n = 1): Extract<AskPick, { kind: 'discover' }> {
  return {
    kind: 'discover', pickId: id(20 + n), reason: 'पसंद 🎬 · A quiet mystery café',
    suggestion: { title: 'Outside ' + n, tmdbId: String(n), mediaType: 'movie', rating: 8.3, year: 2024, role: null, posterUrl: null },
  };
}
export const finished = (seq: number): AskEvent => ({
  ...envelope(seq), kind: 'finished', outcome: 'complete', libraryCount: 1, discoverCount: 1, retryable: false,
});
