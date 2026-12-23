import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PROFILE_SESSION_HEADER, unownedTitleSchema } from '@ottlib/shared';
import { buildApp } from '../app.js';
import { createDatabase } from '../db/db.js';
import * as metadataProviders from '../providers/metadata/metadataProviders.js';
import * as ratingsProviders from '../providers/metadata/ratingsProviders.js';
import type { MetadataProvider, MovieMetadata } from '../providers/metadata/MetadataProvider.js';
import type { RatingsProvider } from '../providers/metadata/RatingsProvider.js';
import { MovieRepository } from '../repositories/movieRepository.js';
import { PosterCacheService } from '../services/posterCacheService.js';

const directories: string[] = [];
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); directories.splice(0).forEach((directory) => rmSync(directory, { force: true, recursive: true })); });

const illusionist: MovieMetadata = {
  providerId: '1491', title: 'The Illusionist', year: 2006, overview: 'A magician in Vienna.', posterUrl: 'https://image.tmdb.org/t/p/w500/p.jpg', backdropUrl: 'https://image.tmdb.org/t/p/w1280/b.jpg',
  genres: ['Drama'], cast: ['Edward Norton', 'Élodie Yung'], rating: 7.3, runtime: 110, imdbId: 'tt0443543', directors: ['Neil Burger'],
  castMembers: [{ name: 'Edward Norton', photoUrl: 'https://image.tmdb.org/t/p/w185/norton.jpg' }, { name: 'Élodie Yung', photoUrl: 'https://image.tmdb.org/t/p/w185/yung.jpg' }], logoUrl: null, trailerKey: 'abc'
};
const url = '/api/suggestions/movie/1491';

/** A library whose only title credits Élodie Yung. */
function fixture(getDetails: MetadataProvider['getDetails'], getRatings?: RatingsProvider['getRatings']) {
  const directory = mkdtempSync(join(tmpdir(), 'ottlib-unowned-')); directories.push(directory);
  const db = createDatabase(join(directory, 'data')); db.prepare('INSERT INTO folders (path) VALUES (?)').run('E:/Media');
  const movies = new MovieRepository(db);
  movies.upsertScanned({ folderId: 1, path: 'E:/Media/1.mkv', filename: '1.mkv', title: 'Gods of Egypt', year: 2016, size: 1, mtimeMs: 1, seenAt: '2026-01-01T00:00:00.000Z' });
  movies.applyMetadata(1, { source: 'tmdb', providerId: '205584', mediaType: 'movie', title: 'Gods of Egypt', year: 2016, overview: null, posterFile: null, backdropFile: null, genres: [], cast: ['Élodie Yung'], rating: 5, runtime: 127, imdbId: null });
  vi.spyOn(metadataProviders, 'createMetadataProviders').mockReturnValue([{ name: 'tmdb', searchCandidates: async () => [], getDetails }]);
  vi.spyOn(ratingsProviders, 'createRatingsProviders').mockReturnValue(getRatings ? [{ name: 'omdb', getRatings }] : []);
  vi.spyOn(PosterCacheService.prototype, 'cache').mockImplementation(async (remote, _kind, key) => (remote ? `${key}.jpg` : null));
  const app = buildApp(db, join(directory, 'data'), 8081);
  return { app, db, get: (path = url) => app.inject({ method: 'GET', url: path }) };
}

describe('details of a title the library lacks', () => {
  it('answers with images on this server and marks the cast the library knows, and asks each provider once', async () => {
    const getDetails = vi.fn(async () => illusionist);
    const getRatings = vi.fn(async () => [{ source: 'imdb' as const, value: 7.6, max: 10 }]);
    const { app, db, get } = fixture(getDetails, getRatings);
    try {
      const response = await get();
      expect(response.statusCode).toBe(200);
      expect(unownedTitleSchema.parse(response.json())).toEqual({
        tmdbId: '1491', mediaType: 'movie', title: 'The Illusionist', year: 2006, overview: 'A magician in Vienna.', genres: ['Drama'], directors: ['Neil Burger'], runtime: 110, rating: 7.3,
        ratings: [{ source: 'imdb', value: 7.6, max: 10 }], imdbId: 'tt0443543', trailerKey: 'abc', logoUrl: null,
        posterUrl: '/media/posters/tmdb-suggested-movie-1491.jpg', backdropUrl: '/media/backdrops/tmdb-suggested-movie-1491.jpg',
        cast: [{ name: 'Edward Norton', photoUrl: '/media/people/tmdb-person-norton.jpg', inLibrary: false }, { name: 'Élodie Yung', photoUrl: '/media/people/tmdb-person-yung.jpg', inLibrary: true }]
      });
      expect((await get()).json()).toEqual(response.json());
      expect(getDetails).toHaveBeenCalledTimes(1);
      expect(getDetails).toHaveBeenCalledWith('1491', 'movie');
      expect(getRatings).toHaveBeenCalledTimes(1);
    } finally { await app.close(); db.close(); }
  });

  it('answers without outside ratings when they fail, and asks for them again next time', async () => {
    const getRatings = vi.fn().mockRejectedValueOnce(new Error('limit')).mockResolvedValue([{ source: 'metacritic', value: 68, max: 100 }]);
    const { app, db, get } = fixture(async () => ({ ...illusionist, rating: 0, runtime: 0 }), getRatings);
    try {
      expect((await get()).json()).toMatchObject({ ratings: [], rating: null, runtime: null });
      expect((await get()).json().ratings).toEqual([{ source: 'metacritic', value: 68, max: 100 }]);
    } finally { await app.close(); db.close(); }
  });

  it('keeps an old answer while TMDb is down, and says so when there is none', async () => {
    const getDetails = vi.fn(async (): Promise<MovieMetadata | null> => illusionist);
    const { app, db, get } = fixture(getDetails);
    try {
      expect((await get()).statusCode).toBe(200);
      db.prepare("UPDATE title_details_cache SET fetched_at = '2020-01-01T00:00:00.000Z'").run();
      getDetails.mockRejectedValue(new Error('offline'));
      expect((await get()).json().title).toBe('The Illusionist');
      expect(getDetails).toHaveBeenCalledTimes(2);
      const down = await get('/api/suggestions/tv/1491');
      expect(down.statusCode).toBe(502);
      expect(down.json().error).toContain('Try again');
      getDetails.mockResolvedValue(null);
      expect((await get('/api/suggestions/tv/1491')).statusCode).toBe(404);
    } finally { await app.close(); db.close(); }
  });

  it('rejects anything but a movie or tv id', async () => {
    const getDetails = vi.fn(async () => illusionist);
    const { app, db, get } = fixture(getDetails);
    try {
      expect((await get('/api/suggestions/person/1491')).statusCode).toBe(400);
      expect((await get('/api/suggestions/movie/tt0443543')).statusCode).toBe(400);
      expect(getDetails).not.toHaveBeenCalled();
    } finally { await app.close(); db.close(); }
  });

  it('refuses a restricted profile', async () => {
    vi.stubEnv('OTTLIB_KIDS', '1');
    const { app, db } = fixture(async () => illusionist);
    const call = async (method: 'GET' | 'POST' | 'PUT', path: string, token?: string, payload?: Record<string, unknown>) =>
      app.inject({ method, url: path, headers: token ? { [PROFILE_SESSION_HEADER]: token } : {}, payload });
    try {
      const owner = (await call('POST', '/api/profiles/1/select')).json().token;
      await call('PUT', '/api/profiles/1/pin', owner, { pin: '1245' });
      await call('POST', '/api/profiles', owner, { name: 'Junior', color: '#e50914' });
      expect((await call('PUT', '/api/profiles/2/policy', owner, { ceiling: 12, allowUnrated: false, allow: [1], deny: [] })).statusCode).toBe(200);
      const junior = (await call('POST', '/api/profiles/2/select')).json().token;
      expect((await call('GET', url, junior)).statusCode).toBe(403);
    } finally { await app.close(); db.close(); }
  });
});
