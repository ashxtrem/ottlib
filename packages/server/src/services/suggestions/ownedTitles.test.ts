import { describe, expect, it } from 'vitest';
import type { RelatedTitle } from '../../providers/metadata/MetadataProvider.js';
import type { OwnedTitleRow } from '../../repositories/ownedTitleRepository.js';
import { ownedTitleCheck } from './ownedTitles.js';

const owned = (over: Partial<OwnedTitleRow>): OwnedTitleRow => ({ title: 'Untitled', year: 2010, mediaType: 'movie', season: null, source: null, providerId: null, ...over });
const title = (over: Partial<RelatedTitle>): RelatedTitle => ({ id: '1', mediaType: 'movie', title: 'Untitled', releaseDate: '2010-01-01', posterUrl: null, rating: null, role: null, ...over });

describe('ownedTitleCheck', () => {
  it('compares same-provider titles by id and type only', () => {
    const isOwned = ownedTitleCheck([owned({ source: 'tmdb', providerId: '7', title: 'The A-Team' })], 'tmdb');
    expect(isOwned(title({ id: '7', title: 'Renamed' }))).toBe(true);
    expect(isOwned(title({ id: '7', mediaType: 'tv' }))).toBe(false);
    expect(isOwned(title({ id: '8', title: 'The A-Team' }))).toBe(false);
  });

  it('compares other films by name within a year', () => {
    const isOwned = ownedTitleCheck([owned({ title: 'Amélie', year: 2001 }), owned({ title: 'Undated', year: null })], 'tmdb');
    expect(isOwned(title({ title: 'Amelie!', releaseDate: '2002-02-01' }))).toBe(true);
    expect(isOwned(title({ title: 'Amelie', releaseDate: '2015-02-01' }))).toBe(false);
    expect(isOwned(title({ title: 'Undated', releaseDate: '1990-02-01' }))).toBe(true);
  });

  it('compares other shows by name, without the episode part', () => {
    const isOwned = ownedTitleCheck([owned({ title: 'The Sinner · S01E02', year: null, mediaType: null, season: 1 })], 'tmdb');
    expect(isOwned(title({ title: 'The Sinner', mediaType: 'tv' }))).toBe(true);
    expect(isOwned(title({ title: 'The Sinner', mediaType: 'movie' }))).toBe(false);
  });
});
