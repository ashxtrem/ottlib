import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createDatabase } from '../db/db.js';
import { MovieRepository } from '../repositories/movieRepository.js';
import { ShelfMovieRepository } from '../repositories/shelfMovieRepository.js';
import { PlaybackGenerationRepository } from '../repositories/playbackGenerationRepository.js';
import { PlaybackProgressRepository } from '../repositories/playbackProgressRepository.js';
import { WatchStateRepository } from '../repositories/watchStateRepository.js';
import { NextPlaybackService } from './nextPlaybackService.js';
import { PlaybackProgressService } from './playbackProgressService.js';
import { ProfileRepository } from '../repositories/profileRepository.js';
import type { Viewer } from './viewer.js';

const directories: string[] = [];
const device = '3f1c2a52-8a3b-4f0e-9a51-2d6f0f5d9c11';
function fixture() {
  const directory = mkdtempSync(join(tmpdir(), 'ottlib-next-')); directories.push(directory);
  const db = createDatabase(directory);
  db.prepare('INSERT INTO folders (path) VALUES (?)').run('E:/Movies');
  const movies = new MovieRepository(db);
  for (let id = 1; id <= 6; id++) movies.upsertScanned({ folderId: 1, path: `E:/Movies/${id}.mkv`, filename: `${id}.mkv`, title: `Movie ${id}`, year: 2024, size: 1, mtimeMs: 1, seenAt: '2026-01-01T00:00:00.000Z' });
  const shelves = new ShelfMovieRepository(db); const progress = new PlaybackProgressRepository(db); const watches = new WatchStateRepository(db);
  const next = new NextPlaybackService(movies, shelves, progress, watches);
  const service = new PlaybackProgressService(progress, watches, next, undefined, new PlaybackGenerationRepository(db));
  function episode(id: number, season: number, number: number, show = '291') {
    movies.applyMetadata(id, { source: 'tmdb', providerId: show, mediaType: 'tv', season, episode: number, title: `Show S${season}E${number}`, year: 2024, overview: null, posterFile: null, backdropFile: null, genres: [], cast: [], rating: null, runtime: null, imdbId: null });
  }
  const profiles = new ProfileRepository(db);
  const owner = profiles.getOwner()!.id; const kid = profiles.create({ name: 'Kid', color: '#17c964', pinHash: null }).id;
  const viewer: Viewer = { profileId: owner, deviceId: device };
  return { db, movies, shelves, progress, watches, next, service, episode, owner, kid, viewer };
}
afterEach(() => directories.splice(0).forEach(dir => rmSync(dir, { force: true, recursive: true })));

describe('next playback', () => {
  it('reserves start order before source planning and keeps the newest successful session terminal', async () => {
    const { db, service, viewer, owner } = fixture();
    try {
      let finishPlanning!: () => void;
      const slow = service.start(1, owner, () => new Promise<void>((resolve) => { finishPlanning = resolve; }));
      const newest = await service.start(1, owner, async () => null);
      expect(service.complete(1, viewer, undefined, { generation: newest.generation, sequence: 1 })).toBe(true);
      finishPlanning();
      const late = await slow;
      const update = { positionMs: 400_000, durationMs: 1_000_000 };
      expect(service.record(1, viewer, { ...update, order: { generation: late.generation, sequence: 1 } }).applied).toBe(false);
      expect(service.record(1, viewer, { ...update, order: { generation: newest.generation, sequence: 2 } }).applied).toBe(false);

      const firstSuccessful = service.start(1, owner, async () => null);
      await expect(service.start(1, owner, async () => { throw new Error('source unavailable'); })).rejects.toThrow('source unavailable');
      const active = await firstSuccessful;
      expect(service.record(1, viewer, { ...update, order: { generation: active.generation, sequence: 1 } }).applied).toBe(true);
    } finally { db.close(); }
  });

  it('orders two devices, accepts backseeks and replay, and never repeats next-up for a completed generation', async () => {
    const { db, service, progress, viewer, kid, owner, episode } = fixture();
    try {
      episode(1, 1, 1); episode(2, 1, 2);
      const other = { ...viewer, deviceId: 'other-device' };
      const { generation: first } = await service.start(1, owner, async () => null);
      const { generation: second } = await service.start(1, owner, async () => null);
      const update = (generation: string, sequence: number, positionMs: number) =>
        ({ positionMs, durationMs: 1_000_000, order: { generation, sequence } });
      expect(service.record(1, other, update(second, 2, 400_000))).toMatchObject({ applied: true, resumePositionMs: 400_000 });
      expect(service.record(1, viewer, update(first, 100, 800_000)).applied).toBe(false);
      expect(service.record(1, other, update(second, 1, 600_000)).applied).toBe(false);
      expect(service.record(2, viewer, update(second, 3, 600_000)).applied).toBe(false);
      expect(service.record(1, { ...viewer, profileId: kid }, update(second, 3, 600_000)).applied).toBe(false);
      expect(service.record(1, other, update(second, 3, 200_000))).toMatchObject({ applied: true, resumePositionMs: 200_000 });
      expect(service.complete(1, viewer, undefined, { generation: first, sequence: 101 })).toBe(false);
      expect(service.complete(1, other, undefined, { generation: second, sequence: 4 })).toBe(true);
      expect(progress.get(2, owner)?.positionMs).toBe(0);
      progress.clear(2, owner);
      expect(service.complete(1, other, undefined, { generation: second, sequence: 4 })).toBe(true);
      expect(service.record(1, other, update(second, 5, 500_000)).applied).toBe(false);
      expect(progress.get(1, owner)).toBeUndefined();
      expect(progress.get(2, owner)).toBeUndefined();

      const { generation: replay } = await service.start(1, owner, async () => null);
      expect(service.record(1, viewer, update(replay, 1, 150_000))).toEqual({ applied: true, resumePositionMs: 150_000, watched: true });
      expect(service.record(1, viewer, update(replay, 2, 950_000))).toMatchObject({ applied: true, watched: true, resumePositionMs: null });
      expect(progress.get(2, owner)?.positionMs).toBe(0);
      expect(service.record(1, viewer, update(replay, 3, 250_000))).toMatchObject({ applied: true, watched: true, resumePositionMs: 250_000 });

      service.record(1, viewer, { positionMs: 950_000, durationMs: 1_000_000 });
      expect(service.record(1, viewer, update(replay, 4, 300_000)).applied).toBe(false);
      expect(progress.get(2, owner)?.positionMs).toBe(0);

      const following = await service.start(1, owner, async () => null);
      expect(service.complete(1, viewer)).toBe(true);
      expect(service.record(1, viewer, update(following.generation, 1, 300_000)).applied).toBe(false);
    } finally { db.close(); }
  });

  it('queues next-up when leaving during credits and preserves later episode progress through EOF', async () => {
    const { db, service, progress, viewer, owner, episode } = fixture();
    try {
      episode(1, 1, 1); episode(2, 1, 2); episode(3, 1, 3);
      const { generation } = await service.start(1, owner, async () => null);
      const save = (sequence: number, positionMs: number) => service.record(1, viewer,
        { positionMs, durationMs: 1_000_000, order: { generation, sequence } });

      expect(save(2, 920_000)).toMatchObject({ applied: true, watched: true, resumePositionMs: null });
      expect(progress.get(2, owner)?.positionMs).toBe(0);
      expect(save(1, 450_000)).toMatchObject({ applied: false, resumePositionMs: null });
      expect(save(3, 450_000)).toMatchObject({ applied: true, watched: true, resumePositionMs: 450_000 });

      const next = await service.start(2, owner, async () => null);
      service.record(2, viewer, { positionMs: 350_000, durationMs: 1_000_000, order: { generation: next.generation, sequence: 1 } });
      expect(save(4, 960_000)).toMatchObject({ applied: true, resumePositionMs: null });
      expect(progress.get(2, owner)?.positionMs).toBe(350_000);

      service.clear(2, owner);
      progress.set(3, owner, device, 280_000, 1_000_000);
      expect(save(5, 980_000).applied).toBe(true);
      expect(progress.get(2, owner)).toBeUndefined();
      expect(service.complete(1, viewer, undefined, { generation, sequence: 6 })).toBe(true);
      expect(save(7, 450_000).applied).toBe(false);
      expect(progress.get(2, owner)).toBeUndefined();
      expect(progress.get(3, owner)?.positionMs).toBe(280_000);
    } finally { db.close(); }
  });

  it('queues next-up when a legacy replay finishes after a terminal ordered generation', async () => {
    const { db, service, progress, viewer, owner, episode } = fixture();
    try {
      episode(1, 1, 1); episode(2, 1, 2);
      const { generation } = await service.start(1, owner, async () => null);
      expect(service.complete(1, viewer, undefined, { generation, sequence: 1 })).toBe(true);
      expect(progress.get(2, owner)?.positionMs).toBe(0);
      service.clear(2, owner);

      service.record(1, viewer, { positionMs: 250_000, durationMs: 1_000_000 });
      expect(service.record(1, viewer, { positionMs: 950_000, durationMs: 1_000_000 })).toMatchObject({ watched: true, resumePositionMs: null });
      expect(progress.get(2, owner)?.positionMs).toBe(0);
      expect(service.record(1, viewer, {
        positionMs: 500_000, durationMs: 1_000_000, order: { generation, sequence: 2 }
      }).applied).toBe(false);
    } finally { db.close(); }
  });

  it('uses numeric episode order, excludes duplicates and other shows, crosses seasons and skips missing files', () => {
    const { db, episode, next, owner } = fixture();
    try {
      episode(1, 1, 9); episode(2, 1, 10); episode(3, 1, 9); episode(4, 1, 10, 'other'); episode(5, 2, 1); episode(6, 2, 2);
      expect(next.next(1, owner)?.id).toBe(2);
      db.prepare('UPDATE movies SET missing = 1 WHERE id = 2').run();
      expect(next.next(1, owner)?.id).toBe(5);
      expect(next.next(5, owner)?.id).toBe(6);
      expect(next.next(6, owner)).toBeNull();
    } finally { db.close(); }
  });

  it('completes and queues the next episode per profile without resetting existing progress', () => {
    const { db, episode, service, movies, progress, watches, owner, kid, viewer } = fixture();
    try {
      episode(1, 1, 1); episode(2, 1, 2);
      service.record(1, viewer, { positionMs: 1_000_000, durationMs: 1_000_000 });
      expect(watches.get(1, owner)).toBe(true);
      expect(movies.listContinueWatching(owner, 10)).toMatchObject([{ id: 2, resumePositionMs: 0, nextUp: 'episode' }]);
      expect(movies.listContinueWatching(kid, 10)).toEqual([]);
      progress.set(2, owner, device, 150_000, 1_000_000);
      service.complete(1, viewer);
      expect(progress.get(2, owner)?.positionMs).toBe(150_000);
      service.complete(2, viewer);
      service.complete(1, viewer);
      expect(movies.listContinueWatching(owner, 10)).toEqual([]);
    } finally { db.close(); }
  });

  it('preserves a selected collection through progress, completion, and starting its queued title', () => {
    const { db, shelves, next, service, movies, owner, viewer } = fixture();
    try {
      db.prepare("INSERT INTO shelves (name) VALUES ('MCU')").run();
      shelves.addMovies(1, [3, 1, 2, 4]);
      expect(next.next(3, owner, 1)?.id).toBe(1);
      expect(next.next(3, owner)).toBeNull();
      service.record(3, viewer, { positionMs: 150_000, durationMs: 1_000_000, shelfId: 1 });
      service.record(3, viewer, { positionMs: 1_000_000, durationMs: 1_000_000 });
      expect(movies.listContinueWatching(owner, 10)).toMatchObject([{ id: 1, nextUp: 'collection' }]);
      service.record(1, viewer, { positionMs: 10_000, durationMs: 1_000_000 });
      expect(next.next(1, owner)?.id).toBe(2);
      service.complete(1, viewer);
      expect(next.next(1, owner)?.id).toBe(2);
      expect(movies.listContinueWatching(owner, 10).map(item => item.id)).toEqual([2]);
    } finally { db.close(); }
  });

  it('does not queue unrelated library titles, invalid shelves, watched titles, or missing files', () => {
    const { db, service, next, shelves, watches, movies, owner, viewer } = fixture();
    try {
      expect(next.next(1, owner, 999)).toBeNull();
      service.complete(1, viewer);
      expect(movies.listContinueWatching(owner, 10)).toEqual([]);
      db.prepare("INSERT INTO shelves (name) VALUES ('Collection')").run();
      shelves.addMovies(1, [1, 2, 3]);
      db.prepare('UPDATE movies SET missing = 1 WHERE id = 2').run();
      expect(next.next(1, owner, 1)?.id).toBe(3);
      watches.set(3, owner, true);
      service.complete(1, viewer, 1);
      expect(movies.listContinueWatching(owner, 10)).toEqual([]);
    } finally { db.close(); }
  });
});
