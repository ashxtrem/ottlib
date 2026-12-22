import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PROFILE_SESSION_HEADER, titleSuggestionSchema } from '@ottlib/shared';
import { buildApp } from '../app.js';
import { createDatabase } from '../db/db.js';
import * as metadataProviders from '../providers/metadata/metadataProviders.js';
import type { MetadataProvider, RelatedTitle } from '../providers/metadata/MetadataProvider.js';
import { MovieExtrasRepository } from '../repositories/movieExtrasRepository.js';
import { MovieRepository } from '../repositories/movieRepository.js';
import { PosterCacheService } from '../services/posterCacheService.js';

const directories: string[] = [];
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); directories.splice(0).forEach((directory) => rmSync(directory, { force: true, recursive: true })); });

const related = (id: string, title: string, over: Partial<RelatedTitle> = {}): RelatedTitle =>
  ({ id, mediaType: 'movie', title, releaseDate: '2008-05-01', posterUrl: `https://image.tmdb.org/t/p/w342/${id}.jpg`, rating: 6.4, role: null, ...over });

/** Title 1 (The A-Team, in collection 10, starring Jessica Biel), title 2 (Blade: Trinity, offline) and an unmatched file, title 3. */
function fixture(provider: Partial<MetadataProvider>) {
  const directory = mkdtempSync(join(tmpdir(), 'ottlib-suggestions-')); directories.push(directory);
  const db = createDatabase(join(directory, 'data')); db.prepare('INSERT INTO folders (path) VALUES (?)').run('E:/Media');
  const movies = new MovieRepository(db);
  [['The A-Team', 2010, '34544'], ['Blade: Trinity', 2004, '36648'], ['Stealth', 2005, null]].forEach(([title, year, providerId], index) => {
    movies.upsertScanned({ folderId: 1, path: `E:/Media/${index}.mkv`, filename: `${index}.mkv`, title: title as string, year: year as number, size: 1, mtimeMs: index + 1, seenAt: '2026-01-01T00:00:00.000Z' });
    if (providerId) movies.applyMetadata(index + 1, { source: 'tmdb', providerId: providerId as string, mediaType: 'movie', title: title as string, year: year as number, overview: null, posterFile: null, backdropFile: null, genres: ['Action'], cast: ['Liam Neeson', 'Jessica Biel'], rating: 7, runtime: 100, imdbId: `tt${100 + index}` });
  });
  new MovieExtrasRepository(db).applyExtras(1, { castMembers: [], logoFile: null, collection: { id: 10, name: 'A-Team Collection' }, trailerKey: null });
  db.prepare('UPDATE movies SET missing = 1 WHERE id = 2').run();
  vi.spyOn(metadataProviders, 'createMetadataProviders').mockReturnValue([{ name: 'tmdb', searchCandidates: async () => [], getDetails: async () => null, ...provider }]);
  vi.spyOn(PosterCacheService.prototype, 'cache').mockImplementation(async (_url, _kind, key) => `${key}.jpg`);
  return { app: buildApp(db, join(directory, 'data'), 8081), db };
}

describe('suggestion routes', () => {
  it('suggests related titles the library lacks, without the parts of the same collection', async () => {
    const getRelatedTitles = vi.fn(async () => [
      related('1', 'Knight and Day'), related('36648', 'Blade: Trinity'), related('2', 'Stealth', { releaseDate: '2005-07-28' }), related('3', 'The A-Team 2'),
      related('4', 'Coming Soon', { releaseDate: '2999-01-01' }), related('5', 'Announced', { releaseDate: null })
    ]);
    const { app, db } = fixture({ getRelatedTitles, getCollection: async () => ({ id: 10, name: 'A-Team Collection', parts: [{ id: '3', title: 'The A-Team 2', year: 2012, posterUrl: null }] }) });
    try {
      const response = await app.inject({ method: 'GET', url: '/api/movies/1/suggestions' });
      expect(response.statusCode).toBe(200);
      expect(titleSuggestionSchema.array().parse(response.json())).toEqual([{ tmdbId: '1', mediaType: 'movie', title: 'Knight and Day', year: 2008, posterUrl: '/media/posters/tmdb-suggested-movie-1.jpg', rating: 6.4, role: null }]);
      await app.inject({ method: 'GET', url: '/api/movies/1/suggestions' });
      expect(getRelatedTitles).toHaveBeenCalledTimes(1);
      expect(getRelatedTitles).toHaveBeenCalledWith('34544', 'movie');
    } finally { await app.close(); db.close(); }
  });

  it('suggests what a person in the library also acts in, and drops a title once it is added', async () => {
    const getPersonTitles = vi.fn(async () => [related('34544', 'The A-Team', { role: 'Sosa' }), related('9', 'The Illusionist', { role: 'Sophie' }), related('8', 'The Tall Man', { role: 'Julia' })]);
    const { app, db } = fixture({ getPersonTitles });
    const ask = async () => (await app.inject({ method: 'GET', url: '/api/people/suggestions?name=jessica%20biel' })).json().map((item: { title: string; role: string }) => [item.title, item.role]);
    try {
      expect(await ask()).toEqual([['The Illusionist', 'Sophie'], ['The Tall Man', 'Julia']]);
      expect(getPersonTitles).toHaveBeenCalledWith('jessica biel', { providerId: '34544', mediaType: 'movie' });
      db.prepare("UPDATE movies SET metadata_source = 'tmdb', provider_id = '9', metadata_media_type = 'movie' WHERE id = 3").run();
      expect(await ask()).toEqual([['The Tall Man', 'Julia']]);
      expect(getPersonTitles).toHaveBeenCalledTimes(1);
    } finally { await app.close(); db.close(); }
  });

  it('answers empty for unknown people, unmatched titles and a failing provider, and keeps an old answer', async () => {
    const getPersonTitles = vi.fn(async (): Promise<RelatedTitle[]> => { throw new Error('offline'); });
    const getRelatedTitles = vi.fn(async () => [related('1', 'Knight and Day')]);
    const { app, db } = fixture({ getPersonTitles, getRelatedTitles });
    const get = async (url: string) => app.inject({ method: 'GET', url });
    try {
      expect((await get('/api/people/suggestions?name=Nobody')).json()).toEqual([]);
      expect(getPersonTitles).not.toHaveBeenCalled();
      expect((await get('/api/people/suggestions?name=Jessica%20Biel')).json()).toEqual([]);
      expect((await get('/api/movies/3/suggestions')).json()).toEqual([]);
      expect((await get('/api/movies/1/suggestions')).json()).toHaveLength(1);
      db.prepare("UPDATE suggestion_cache SET fetched_at = '2020-01-01T00:00:00.000Z'").run();
      getRelatedTitles.mockRejectedValue(new Error('offline'));
      expect((await get('/api/movies/1/suggestions')).json()).toHaveLength(1);
      expect(getRelatedTitles).toHaveBeenCalledTimes(2);
    } finally { await app.close(); db.close(); }
  });

  it('rejects a missing name and an unknown title', async () => {
    const { app, db } = fixture({});
    try {
      expect((await app.inject({ method: 'GET', url: '/api/people/suggestions' })).statusCode).toBe(400);
      expect((await app.inject({ method: 'GET', url: '/api/people/suggestions?name=%20' })).statusCode).toBe(400);
      expect((await app.inject({ method: 'GET', url: '/api/movies/99/suggestions' })).statusCode).toBe(404);
    } finally { await app.close(); db.close(); }
  });

  it('refuses a restricted profile', async () => {
    vi.stubEnv('OTTLIB_KIDS', '1');
    const { app, db } = fixture({ getRelatedTitles: async () => [related('1', 'Knight and Day')] });
    const call = async (method: 'GET' | 'POST' | 'PUT', url: string, token?: string, payload?: Record<string, unknown>) =>
      app.inject({ method, url, headers: token ? { [PROFILE_SESSION_HEADER]: token } : {}, payload });
    try {
      const owner = (await call('POST', '/api/profiles/1/select')).json().token;
      await call('PUT', '/api/profiles/1/pin', owner, { pin: '1245' });
      await call('POST', '/api/profiles', owner, { name: 'Junior', color: '#e50914' });
      expect((await call('PUT', '/api/profiles/2/policy', owner, { ceiling: 12, allowUnrated: false, allow: [1], deny: [] })).statusCode).toBe(200);
      const junior = (await call('POST', '/api/profiles/2/select')).json().token;
      expect((await call('GET', '/api/movies/1/suggestions', junior)).statusCode).toBe(403);
      expect((await call('GET', '/api/people/suggestions?name=Jessica%20Biel', junior)).statusCode).toBe(403);
    } finally { await app.close(); db.close(); }
  });
});
