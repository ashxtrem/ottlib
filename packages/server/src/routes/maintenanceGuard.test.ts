import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { createDatabase } from '../db/db.js';
import { FolderRepository } from '../repositories/folderRepository.js';
import { MovieRepository } from '../repositories/movieRepository.js';

const cleanups: (() => Promise<void>)[] = [];
const lanAddress = '192.168.1.20';
const host = 'localhost:8081';

function fixture(localMaintenanceOnly?: boolean) {
  const directory = mkdtempSync(join(tmpdir(), 'ottlib-maintenance-'));
  const db = createDatabase(directory);
  const folder = new FolderRepository(db).create(directory);
  const path = join(directory, 'movie.mp4');
  writeFileSync(path, '0123456789');
  new MovieRepository(db).upsertScanned({
    folderId: folder.id, path, filename: 'movie.mp4', title: 'Movie', year: 2026, size: 10, mtimeMs: 1, seenAt: '2026-01-01T00:00:00.000Z',
  });
  const app = buildApp(db, directory, 8081, { localMaintenanceOnly });
  cleanups.push(async () => { await app.close(); db.close(); rmSync(directory, { recursive: true, force: true }); });
  return app;
}

afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); });

describe('local maintenance', () => {
  it('keeps LAN administration available by default and always limits restores to a direct local connection', async () => {
    const app = fixture();
    const remoteAddress = lanAddress;
    expect((await app.inject({ url: '/api/maintenance/status', remoteAddress })).json()).toEqual({ localOnly: false, canMaintain: true });
    expect((await app.inject({ method: 'PUT', url: '/api/settings', remoteAddress, payload: {} })).statusCode).toBe(200);
    expect((await app.inject({ url: '/api/auth/status', remoteAddress })).json()).toEqual({ authenticated: true, pinEnabled: false });
    expect((await app.inject({ url: '/api/movies/1/playback', remoteAddress })).json().streamUrl).toBe('/api/stream/1');
    expect((await app.inject({ method: 'POST', url: '/api/backups/test/restore', remoteAddress })).statusCode).toBe(403);
    expect((await app.inject({ method: 'POST', url: '/api/backups/test/restore', headers: { host, forwarded: 'for=192.168.1.20' } })).statusCode).toBe(403);
    expect((await app.inject({ method: 'PUT', url: '/api/auth/pin', remoteAddress, payload: { newPin: '1357' } })).statusCode).toBe(200);
  });

  it('allows anonymous LAN playback and progress with local maintenance enabled and no PIN', async () => {
    const app = fixture(true);
    const remoteAddress = lanAddress;
    expect((await app.inject({ url: '/api/auth/status', remoteAddress })).json()).toEqual({ authenticated: true, pinEnabled: false });
    expect((await app.inject({ url: '/api/movies/1/playback', remoteAddress })).json().streamUrl).toBe('/api/stream/1');
    const media = await app.inject({ url: '/api/stream/1', remoteAddress });
    expect(media.body).toBe('0123456789');
    expect(media.headers['cache-control']).toBeUndefined();
    const progress = await app.inject({ method: 'PUT', url: '/api/movies/1/progress', remoteAddress, payload: { positionMs: 120_000, durationMs: 600_000 } });
    expect(progress.statusCode).toBe(200);
    expect(progress.json().resumePositionMs).toBe(120_000);
    expect((await app.inject({ method: 'PUT', url: '/api/settings', remoteAddress, payload: {} })).statusCode).toBe(403);
  });

  it.each([
    ['LAN socket with a loopback Host', lanAddress, { host }],
    ['loopback socket with a non-local Host', '127.0.0.1', { host: 'library.example:8081' }],
    ['loopback socket with Forwarded', '127.0.0.1', { host, forwarded: 'for=192.168.1.20' }],
    ['loopback socket with forwarded protocol', '127.0.0.1', { host, 'x-forwarded-proto': 'http' }],
    ['loopback socket with Via', '127.0.0.1', { host, via: '1.1 proxy' }],
    ['cross-origin browser', '127.0.0.1', { host, origin: 'http://localhost:9000' }],
    ['cross-site browser', '127.0.0.1', { host, 'sec-fetch-site': 'cross-site' }],
  ] as const)('rejects protected writes from %s', async (_label, remoteAddress, headers) => {
    const app = fixture(true);
    const status = await app.inject({ url: '/api/maintenance/status', remoteAddress, headers });
    expect(status.json()).toEqual({ localOnly: true, canMaintain: false });
    expect((await app.inject({ method: 'PUT', url: '/api/auth/pin', remoteAddress, headers, payload: { newPin: '1357' } })).statusCode).toBe(403);
  });

  it('allows global writes from direct local connections and keeps personal writes open to either LAN profile', async () => {
    const app = fixture(true);
    const local = { remoteAddress: '127.0.0.1', headers: { host, origin: 'http://' + host } };
    const remote = { remoteAddress: lanAddress, headers: { host: lanAddress + ':8081' } };
    expect((await app.inject({ ...local, url: '/api/maintenance/status' })).json()).toEqual({ localOnly: true, canMaintain: true });
    const pin = await app.inject({ ...local, method: 'PUT', url: '/api/auth/pin', payload: { newPin: '1357' } });
    expect(pin.statusCode).toBe(200);
    const authenticated = { ...local, headers: { ...local.headers, authorization: 'Bearer ' + pin.json().token } };
    const owner = (await app.inject({ ...authenticated, url: '/api/profiles/me' })).json().profile;
    const created = await app.inject({ ...authenticated, method: 'POST', url: '/api/profiles', payload: { name: 'Viewer', color: '#006fee' } });
    expect(created.statusCode).toBe(201);
    const viewer = created.json();
    const login = await app.inject({ ...remote, method: 'POST', url: '/api/auth/login', payload: { pin: '1357' } });
    expect(login.statusCode).toBe(200);
    const authorization = 'Bearer ' + login.json().token;
    const protectedRoutes = [
      ['PUT', '/api/settings'],
      ['POST', '/api/folders'],
      ['POST', '/api/scan'],
      ['GET', '/api/movies/1/relink'],
      ['HEAD', '/api/movies/1/relink'],
      ['POST', '/api/movies/1/relink'],
      ['DELETE', '/api/movies/1/file'],
      ['POST', '/api/backups'],
      ['POST', '/api/backups/test/restore'],
      ['POST', '/api/auth/pin/remove'],
      ['POST', '/api/torrents/connection/test'],
      ['POST', '/api/find/handoff'],
      ['POST', '/api/shelves'],
      ['POST', '/api/profiles'],
    ] as const;
    for (const profile of [owner, viewer]) {
      const selected = await app.inject({ ...remote, method: 'POST', url: `/api/profiles/${profile.id}/select`, headers: { ...remote.headers, authorization }, payload: {} });
      expect(selected.statusCode).toBe(200);
      const remoteViewer = { ...remote, headers: { ...remote.headers, authorization, 'x-profile-session': String(selected.json().token) } };
      for (const [method, url] of protectedRoutes) {
        expect((await app.inject({ ...remoteViewer, method, url })).statusCode, method + ' ' + url).toBe(403);
      }
      expect((await app.inject({ ...remoteViewer, url: '/api/movies' })).statusCode).toBe(200);
      const playback = await app.inject({ ...remoteViewer, url: '/api/movies/1/playback' });
      expect(playback.statusCode).toBe(200);
      expect(playback.json()).toMatchObject({ streamUrl: expect.stringMatching(/^\/api\/stream\/1\?key=/), resumePositionMs: null });
      const stream = await app.inject({ ...remoteViewer, url: playback.json().streamUrl, headers: { ...remoteViewer.headers, range: 'bytes=3-5' } });
      expect(stream.statusCode).toBe(206);
      expect(stream.body).toBe('345');
      const positionMs = profile.isOwner ? 120_000 : 240_000;
      const progress = await app.inject({ ...remoteViewer, method: 'PUT', url: '/api/movies/1/progress', payload: { positionMs, durationMs: 600_000 } });
      expect(progress.statusCode).toBe(200);
      const resumed = await app.inject({ ...remoteViewer, url: '/api/movies/1/playback' });
      expect(resumed.json().resumePositionMs).toBe(positionMs);
      expect((await app.inject({ ...remoteViewer, method: 'PATCH', url: `/api/profiles/${profile.id}`, payload: { name: profile.name + ' updated' } })).statusCode).toBe(200);
      expect((await app.inject({ ...remoteViewer, method: 'PUT', url: '/api/profiles/current/auto-skip', payload: { movie: true, tv: false } })).statusCode).toBe(200);
      const otherId = profile.id === owner.id ? viewer.id : owner.id;
      expect((await app.inject({ ...remoteViewer, method: 'PATCH', url: `/api/profiles/${otherId}`, payload: { name: 'Cross-profile change' } })).statusCode).toBe(403);
      expect((await app.inject({ ...remoteViewer, method: 'PUT', url: `/api/profiles/${otherId}/pin`, payload: { pin: null } })).statusCode).toBe(403);
    }
    expect((await app.inject({ ...authenticated, method: 'PUT', url: '/api/settings', payload: {} })).statusCode).toBe(200);
    const signOut = await app.inject({ ...remote, method: 'POST', url: '/api/auth/logout', headers: { ...remote.headers, authorization } });
    expect(signOut.statusCode).toBe(204);
    expect((await app.inject({ ...remote, headers: { ...remote.headers, authorization }, url: '/api/movies' })).statusCode).toBe(401);
  });
});
