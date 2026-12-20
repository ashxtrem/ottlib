import { existsSync, mkdirSync, mkdtempSync, rmSync, lstatSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { createDatabase } from '../db/db.js';
import { CatalogRepository } from '../repositories/catalogRepository.js';
import { CatalogTitleRepository } from '../repositories/catalogTitleRepository.js';
import { MovieRepository } from '../repositories/movieRepository.js';
import { fileIdentity, fileMtimeMs } from './scanner/fileIdentity.js';
import { LibraryDeletionService } from './libraryDeletionService.js';

const directories: string[] = [];
afterEach(() => directories.splice(0).forEach((directory) => rmSync(directory, { force: true, recursive: true })));

function library(copies: string[], confirmed=true) {
  const directory = mkdtempSync(join(tmpdir(), 'ottlib-delete-')); directories.push(directory);
  const media = join(directory, 'media'); mkdirSync(media, { recursive: true });
  const db = createDatabase(join(directory, 'data')); db.prepare('INSERT INTO folders (path) VALUES (?)').run(media);
  const movies = new MovieRepository(db);
  const paths = copies.map((name, index) => {
    const path = join(media, name); writeFileSync(path, 'video');
    const details = lstatSync(path, { bigint: true });
    movies.upsertScanned({ folderId: 1, path, filename: name, title: 'Arrival', year: 2016, size: 5, mtimeMs: fileMtimeMs(details), fileIdentity: fileIdentity(details), seenAt: '2026-01-01T00:00:00.000Z' });
    movies.applyMetadata(index + 1, { source: 'tmdb', providerId: '329865', mediaType: 'movie', title: 'Arrival', year: 2016, overview: null, posterFile: null, backdropFile: null, genres: ['Drama'], cast: [], rating: 7.9, runtime: 116, imdbId: 'tt2543164' });
    return path;
  });
  const catalog=new CatalogRepository(db);
  function confirmTimeline() {
    db.exec("UPDATE movies SET media_probe_status='completed',duration_ms=100000");
    const title=new CatalogTitleRepository(db).resolve('test');
    for (const file of catalog.pending()) {
      catalog.project(file.id,title,file.season,file.episode,'test');
      catalog.assign(file.id,title,'confirmed');
    }
  }
  if (confirmed) confirmTimeline();
  return { movies, db, paths, directory, confirmTimeline, service: new LibraryDeletionService(movies,(a,b)=>catalog.interchangeable(a,b)) };
}

describe('LibraryDeletionService', () => {
  it('deletes the file and the title when another copy remains', async () => {
    const { movies, db, paths, service } = library(['Arrival.720p.mkv', 'Arrival.2160p.mkv']);
    try {
      expect(await service.deleteCopy(1)).toEqual({ ok: true, survivorId: 2 });
      expect(existsSync(paths[0])).toBe(false);
      expect(existsSync(paths[1])).toBe(true);
      expect(movies.get(1)).toBeUndefined();
      expect(movies.get(2)).toBeDefined();
      expect(movies.findDuplicateIds(2)).toEqual([]);
    } finally { db.close(); }
  });

  it('retires a deleted highest ID across restarts and leaves ordinary rescans on their original ID', async () => {
    const { db, directory, service, paths } = library(['Arrival.720p.mkv', 'Arrival.2160p.mkv']);
    try {
      expect(await service.deleteCopy(2)).toEqual({ ok: true, survivorId: 1 });
      expect(existsSync(paths[1])).toBe(false);
    } finally { db.close(); }

    const reopened = createDatabase(join(directory, 'data'));
    try {
      const movies = new MovieRepository(reopened);
      const filename = 'Other.mkv';
      const path = join(directory, 'media', filename);
      writeFileSync(path, 'other');
      const stat = lstatSync(path, { bigint: true });
      const entry = { folderId: 1, filename, path, title: 'Other', year: null, size: 5,
        mtimeMs: fileMtimeMs(stat), fileIdentity: fileIdentity(stat), seenAt: '2026-01-01T00:00:00.000Z' };
      expect(movies.upsertScanned(entry)).toMatchObject({ id: 3, inserted: true });
      expect(movies.upsertScanned(entry)).toMatchObject({ id: 3, inserted: false });
      expect(movies.get(2)).toBeUndefined();
      expect(movies.get(1)?.title).toBe('Arrival');
    } finally { reopened.close(); }
  });

  it('refuses to delete the only copy', async () => {
    const { movies, db, paths, service } = library(['Arrival.2160p.mkv']);
    try {
      expect(await service.deleteCopy(1)).toMatchObject({ ok: false, status: 409 });
      expect(existsSync(paths[0])).toBe(true);
      expect(movies.get(1)).toBeDefined();
    } finally { db.close(); }
  });

  it('refuses to delete a row when its file is already gone', async () => {
    const { movies, db, paths, service } = library(['Arrival.720p.mkv', 'Arrival.2160p.mkv']);
    try {
      rmSync(paths[0]);
      expect(await service.deleteCopy(1)).toMatchObject({ ok: false, status: 409 });
      expect(movies.get(1)).toBeDefined();
      expect(readFileSync(paths[1], 'utf8')).toBe('video');
    } finally { db.close(); }
  });

  it('refuses a file outside its library folder', async () => {
    const { movies, db, paths, service } = library(['Arrival.720p.mkv', 'Arrival.2160p.mkv']);
    try {
      db.prepare('UPDATE movies SET canonical_path = ? WHERE id = 1').run(join(paths[0], '..', '..', 'outside.mkv'));
      expect(await service.deleteCopy(1)).toMatchObject({ ok: false, status: 403 });
      expect(movies.get(1)).toBeDefined();
    } finally { db.close(); }
  });

  it('refuses a stale surviving row', async () => {
    const { db, paths, service } = library(['Arrival.720p.mkv', 'Arrival.2160p.mkv']);
    try {
      rmSync(paths[1]);
      expect((await service.eligibleCopies([1, 2])).size).toBe(0);
      expect(await service.deleteCopy(1)).toMatchObject({ ok: false, status: 409 });
      expect(readFileSync(paths[0], 'utf8')).toBe('video');
    } finally { db.close(); }
  });

  it('serializes two confirmed removals and preserves one file', async () => {
    const { db, paths, service } = library(['Arrival.720p.mkv', 'Arrival.2160p.mkv']);
    try {
      expect(await Promise.all([service.deleteCopy(1), service.deleteCopy(2)])).toMatchObject([{ ok: true }, { ok: false, status: 409 }]);
      expect(existsSync(paths[0])).toBe(false);
      expect(readFileSync(paths[1], 'utf8')).toBe('video');
    } finally { db.close(); }
  });

  it('compares unmatched episodes without allowing deletion and exposes their labels', async () => {
    const { db, paths, directory, movies, service } = library(['Atlas.S01E01.mkv', 'Atlas.S01E02.mkv']);
    movies.resetForRematch(1);
    movies.resetForRematch(2);
    const app = buildApp(db, join(directory, 'data'), 8081);
    try {
      const legacy = await app.inject({ method: 'GET', url: '/api/movies/1/duplicates' });
      expect(legacy.json()).toEqual([]);
      const comparison = await app.inject({ method: 'GET', url: '/api/movies/1/duplicates?comparison=details' });
      expect(comparison.json()).toMatchObject({ movies: [{ id: 2, title: 'Arrival · S01E02' }], deletableIds: [] });
      expect(movies.listSummaries(undefined).items.map(({ title }) => title)).toEqual(['Arrival · S01E01', 'Arrival · S01E02']);
      expect(await service.deleteCopy(2)).toMatchObject({ ok: false, status: 409 });
      expect(paths.map((path) => readFileSync(path, 'utf8'))).toEqual(['video', 'video']);
    } finally { await app.close(); db.close(); }
  });

  it('allows a confirmed provider match without IMDb when both encodes have the same coordinates', async () => {
    const { db, paths, movies, service, confirmTimeline } = library(['Atlas.S01E01.720p.mkv', 'Atlas.S01E01.2160p.mkv'],false);
    for (const id of [1, 2]) movies.applyMetadata(id, {
      source: 'tmdb', providerId: '42', mediaType: 'tv', season: 1, episode: 1, imdbId: null, title: 'Atlas · S1E1',
      year: 2026, overview: null, posterFile: null, backdropFile: null, genres: [], cast: [], rating: null, runtime: null
    });
    try {
      confirmTimeline();
      expect(movies.get(1)?.title).toBe('Atlas · S1E1');
      expect(await service.eligibleCopies([1, 2])).toEqual(new Map([[1, [2]], [2, [1]]]));
      expect(await service.deleteCopy(1)).toEqual({ ok: true, survivorId: 2 });
      expect(readFileSync(paths[1], 'utf8')).toBe('video');
    } finally { db.close(); }
  });

  it.each([
    ['missing file identity', 'UPDATE movies SET file_identity = NULL WHERE id = 2'],
    ['unknown media type', 'UPDATE movies SET metadata_media_type = NULL'],
    ['blank strong identifiers', "UPDATE movies SET imdb_id = ' ', provider_id = ' '"]
  ])('refuses to delete with %s', async (_label, state) => {
    const { db, paths, service } = library(['Arrival.720p.mkv', 'Arrival.2160p.mkv']);
    try {
      db.exec(state);
      expect((await service.eligibleCopies([1, 2])).size).toBe(0);
      expect(await service.deleteCopy(1)).toMatchObject({ ok: false, status: 409 });
      expect(paths.map((path) => readFileSync(path, 'utf8'))).toEqual(['video', 'video']);
    } finally { db.close(); }
  });

  it.each([
    'Atlas.S01E01+E02.mkv',
    'Atlas.S01E01 & E02.mkv',
    'Atlas.S01E01-E02.mkv',
    'Atlas.S01E01 and E02.mkv',
    'Atlas.S01E01 to E02.mkv'
  ])('refuses deletion in either direction for %s paired with a single episode', async (bundle) => {
    const { db, paths, service, confirmTimeline } = library(['Atlas.S01E01.mkv', bundle],false);
    try {
      db.exec("UPDATE movies SET metadata_media_type = 'tv', season = 1, episode = 1");
      confirmTimeline();
      expect((await service.eligibleCopies([1, 2])).size).toBe(0);
      expect(await service.deleteCopy(1)).toMatchObject({ ok: false, status: 409 });
      expect(await service.deleteCopy(2)).toMatchObject({ ok: false, status: 409 });
      expect(paths.map((path) => readFileSync(path, 'utf8'))).toEqual(['video', 'video']);
    } finally { db.close(); }
  });

  it('returns only anchor equivalents to older clients and identifies the verified survivor to the web app', async () => {
    const { db, paths, directory, movies } = library(['Primary.mkv', 'Weak.mkv', 'Equivalent.mkv']);
    movies.resetForRematch(2);
    const app = buildApp(db, join(directory, 'data'), 8081);
    try {
      const legacy = await app.inject({ method: 'GET', url: '/api/movies/1/duplicates' });
      expect(legacy.json()).toMatchObject([{ id: 3 }]);
      const details = await app.inject({ method: 'GET', url: '/api/movies/1/duplicates?comparison=details' });
      expect(details.json()).toMatchObject({ movies: [{ id: 2 }, { id: 3 }], deletableIds: [1, 3] });
      const removed = await app.inject({ method: 'DELETE', url: '/api/movies/1/file?comparison=details', payload: { confirmed: true } });
      expect(removed.statusCode).toBe(200);
      expect(removed.json()).toEqual({ survivorId: 3 });
      expect(existsSync(paths[0])).toBe(false);
      expect(paths.slice(1).map((path) => readFileSync(path, 'utf8'))).toEqual(['video', 'video']);
    } finally { await app.close(); db.close(); }
  });

  it.each([undefined,false,true])('requires owner confirmation with editions capability %s',async verifiedEditions=>{
    const {db,paths,directory}=library(['One.mkv','Two.mkv'],false);
    const app=buildApp(db,join(directory,'data'),8081,{verifiedEditions});
    try {
      const url='/api/movies/1/duplicates?comparison=details';
      expect((await app.inject({url})).json().deletableIds).toEqual([]);
      expect((await app.inject({method:'DELETE',url:'/api/movies/1/file'})).statusCode).toBe(409);
      expect((await app.inject({url:'/api/movies/1/duplicates'})).json()).toEqual([]);
      expect((await app.inject({method:'DELETE',url:'/api/movies/1/file?comparison=details',payload:{confirmed:true}})).statusCode).toBe(409);
      expect(paths.every(path=>existsSync(path))).toBe(true);
      db.exec("UPDATE movies SET media_probe_status='completed',duration_ms=100000");
      db.exec("UPDATE movies SET media_probe_status='pending' WHERE id=2");
      const review=async()=> (await app.inject({url:'/api/catalog/review'})).json().revision;
      const pending=await app.inject({method:'POST',url:'/api/catalog/identity',
        payload:{movieId:1,targetId:2,action:'timeline',expectedRevision:await review(),confirmed:true}});
      expect(pending.statusCode).toBe(409);
      db.exec("UPDATE movies SET media_probe_status='completed' WHERE id=2");
      const revision=await review();
      const confirm=await app.inject({method:'POST',url:'/api/catalog/identity',
        payload:{movieId:1,targetId:2,action:'timeline',expectedRevision:revision,confirmed:true}});
      expect(confirm.statusCode).toBe(200);
      expect((await app.inject({url})).json().deletableIds).toEqual([1,2]);
      new MovieRepository(db).clearMediaInfo(2);
      expect((await app.inject({url})).json().deletableIds).toEqual([]);
      expect((await app.inject({method:'DELETE',url:'/api/movies/1/file'})).statusCode).toBe(409);
    } finally {await app.close();db.close();}
  });

  it('enforces cut evidence in legacy mode even after the reviewed files change',async()=>{
    const {db,paths,service}=library(['One.mkv','Two.mkv'],false);
    try {
      db.exec('UPDATE movies SET duration_ms=100000+id');
      expect((await service.eligibleCopies([1,2])).size).toBe(0);
      expect(await service.deleteCopy(1)).toMatchObject({status:409});
      db.exec("UPDATE movies SET media_probe_status='completed',duration_ms=100000");
      expect(await service.deleteCopy(1)).toMatchObject({status:409});
      db.exec("UPDATE catalog_files SET timeline='verified'; UPDATE movies SET duration_ms=NULL");
      expect(await service.deleteCopy(1)).toMatchObject({status:409});
      expect(paths.every(path=>existsSync(path))).toBe(true);
    } finally {db.close();}
  });

  it('reports an unknown title', async () => {
    const { db, service } = library(['Arrival.2160p.mkv']);
    try { expect(await service.deleteCopy(99)).toMatchObject({ ok: false, status: 404 }); } finally { db.close(); }
  });

  it('is served as DELETE /api/movies/:id/file', async () => {
    const { db, paths, directory } = library(['Arrival.720p.mkv', 'Arrival.2160p.mkv']);
    const app = buildApp(db, join(directory, 'data'), 8081);
    try {
      expect((await app.inject({ method: 'DELETE', url: '/api/movies/1/file?comparison=details' })).statusCode).toBe(400);
      expect((await app.inject({ method: 'DELETE', url: '/api/movies/1/file' })).statusCode).toBe(204);
      expect(existsSync(paths[0])).toBe(false);
      const refused = await app.inject({ method: 'DELETE', url: '/api/movies/2/file', payload: { confirmed: true } });
      expect(refused.statusCode).toBe(409);
      expect(refused.json()).toEqual({ error: expect.stringContaining('only copy') });
      expect(existsSync(paths[1])).toBe(true);
      expect((await app.inject({ method: 'DELETE', url: '/api/movies/99/file', payload: { confirmed: true } })).statusCode).toBe(404);
    } finally { await app.close(); db.close(); }
  });
});
