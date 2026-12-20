import type { BrowseItem } from '@ottlib/shared/catalog';
import { describe, expect, it } from 'vitest';
import { featuredPlayback } from './FeaturedTitle';

const movie = { movieId: 42, available: true, canPlay: true, resumePositionMs: null } as BrowseItem;

describe('Home playback', () => {
  it('keeps unavailable or ambiguous titles in the details flow', () => {
    for (const change of [{available: false}, {canPlay: false}, {movieId: null}, {requiresConfirmation: true}]) {
      expect(featuredPlayback({...movie, ...change}, 'recent', false, null)).toBeNull();
    }
    expect(featuredPlayback(movie, 'recent', true, null)).toBeNull();
    expect(featuredPlayback(movie, 'recent', false, '17')).toBeNull();
    expect(featuredPlayback(movie, 'collections', false, null)).toBeNull();
  });

  it('preserves single, series and resume intent without starting an ordered shelf', () => {
    expect(featuredPlayback(movie, 'shelf-5', false, '42')).toEqual({to: '/watch/42', state: {intent: 'single'}});
    const episode = {...movie, seriesId: 'A&B'};
    expect(featuredPlayback(episode, 'episodes', false, null)).toEqual({
      to: '/watch/42?series=A%26B', state: {intent: 'series'}
    });
    expect(featuredPlayback({...episode, resumePositionMs: 0}, 'continue', false, null)?.state.intent).toBe('resume');
  });
});
