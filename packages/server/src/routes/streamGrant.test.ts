import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { buildApp } from '../app.js';
import { createDatabase } from '../db/db.js';
import { FolderRepository } from '../repositories/folderRepository.js';
import { MovieRepository } from '../repositories/movieRepository.js';

it('limits a grant to its movie and 24 hours while preserving seeks and playlist handoff', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'ottlib-stream-grant-'));
  const db = createDatabase(directory);
  const folder = new FolderRepository(db).create(directory);
  const moviePath = join(directory, 'movie.mp4');
  writeFileSync(moviePath, '0123456789');
  new MovieRepository(db).upsertScanned({ folderId: folder.id, path: moviePath, filename: 'movie.mp4', title: 'Movie', year: 2026, size: 10, mtimeMs: 1, seenAt: '2026-01-01T00:00:00.000Z' });
  const app = buildApp(db, directory, 0);
  const issuedAt = Date.now();
  const clock = vi.spyOn(Date, 'now').mockReturnValue(issuedAt);
  try {
    const setPin = await app.inject({ method: 'PUT', url: '/api/auth/pin', payload: { newPin: '1357' } });
    expect(setPin.statusCode).toBe(200);
    const signedIn = { authorization: 'Bearer ' + setPin.json().token };
    const playback = await app.inject({ url: '/api/movies/1/playback', headers: signedIn });
    expect(playback.statusCode).toBe(200);
    const streamUrl = String(playback.json().streamUrl);
    const grant = new URL(streamUrl, 'http://localhost').search;
    const range = { range: 'bytes=3-5' };
    expect(grant).toMatch(/^\?key=v1\.\d+\.[\w-]{43}$/);
    const seek = await app.inject({ url: streamUrl, headers: range });
    expect(seek.statusCode).toBe(206);
    expect(seek.headers['content-range']).toBe('bytes 3-5/10');
    expect(seek.headers['cache-control']).toBe('no-store');
    const fullStream = await app.inject({ url: streamUrl });
    expect(fullStream.statusCode).toBe(200);
    expect(fullStream.headers['cache-control']).toBe('no-store');
    expect(seek.body).toBe('345');
    expect((await app.inject({ method: 'HEAD', url: streamUrl, headers: range })).statusCode).toBe(206);
    expect((await app.inject({ url: '/api/stream/2' + grant })).statusCode).toBe(401);
    expect((await app.inject({ url: '/api/stream/1?key=' + 'a'.repeat(32) })).statusCode).toBe(401);

    const expiry = issuedAt + 24 * 60 * 60 * 1000;
    clock.mockReturnValue(expiry - 1);
    const playlist = await app.inject({ url: '/api/stream/1/playlist.m3u' + grant + '&start=4' });
    expect(playlist.statusCode).toBe(200);
    expect(playlist.body).toContain(streamUrl);
    expect(playlist.body).toContain('#EXTVLCOPT:start-time=4');
    expect((await app.inject({ url: streamUrl, headers: range })).statusCode).toBe(206);
    clock.mockReturnValue(expiry);
    expect((await app.inject({ url: streamUrl, headers: range })).statusCode).toBe(401);
    expect((await app.inject({ url: '/api/stream/1/playlist.m3u' + grant })).statusCode).toBe(401);

    const renewed = await app.inject({ url: '/api/movies/1/playback', headers: signedIn });
    const renewedUrl = String(renewed.json().streamUrl);
    expect(renewedUrl).not.toBe(streamUrl);
    expect((await app.inject({ url: renewedUrl, headers: range })).statusCode).toBe(206);
    const rotated = await app.inject({ method: 'PUT', url: '/api/auth/pin', headers: signedIn, payload: { currentPin: '1357', newPin: '2468' } });
    expect(rotated.statusCode).toBe(200);
    expect((await app.inject({ url: renewedUrl })).statusCode).toBe(401);
  } finally { clock.mockRestore(); await app.close(); db.close(); rmSync(directory, { recursive: true, force: true }); }
});
