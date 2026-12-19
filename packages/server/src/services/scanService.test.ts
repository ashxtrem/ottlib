import { mkdirSync, mkdtempSync, rmSync, writeFileSync, renameSync, readFileSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import Fastify from 'fastify';
import { createDatabase } from '../db/db.js';
import { FolderRepository } from '../repositories/folderRepository.js';
import { MovieRepository } from '../repositories/movieRepository.js';
import { ScanRunRepository } from '../repositories/scanRunRepository.js';
import { SettingRepository } from '../repositories/settingRepository.js';
import { MediaInfoService } from './mediaInfoService.js';
import type { MediaProbeService } from './mediaProbeService.js';
import { MediaTrackRepository } from '../repositories/mediaTrackRepository.js';
import { ProfileRepository } from '../repositories/profileRepository.js';
import { PlaybackProgressRepository } from '../repositories/playbackProgressRepository.js';
import { WatchStateRepository } from '../repositories/watchStateRepository.js';
import { registerFolderRoutes } from '../routes/folders.js';
import { FolderService } from './folderService.js';
import { LibraryRelinkService } from './libraryRelinkService.js';
import type { MetadataMatchService } from './metadataMatchService.js';
import { ScanService } from './scanService.js';

const directories: string[] = [];
afterEach(() => { directories.splice(0).forEach((directory) => rmSync(directory, { force: true, recursive: true })); });

function setup(runPending: () => Promise<void>, runCredits: () => Promise<void> = async () => undefined) {
  const root = mkdtempSync(join(tmpdir(), 'ottlib-scan-'));
  directories.push(root);
  const library = join(root, 'library');
  mkdirSync(library);
  const source = join(library, 'Example (2024).mkv');
  writeFileSync(source, 'x');
  const db = createDatabase(join(root, 'data'));
  const folders = new FolderRepository(db);
  folders.create(library);
  const runs = new ScanRunRepository(db);
  const pictureArea = { runPending: vi.fn(runPending) };
  const credits = { runPending: vi.fn(runCredits) };
  const movies = new MovieRepository(db);
  const suggest = vi.fn((id: number) => {
    movies.saveCandidates(id, [{ provider: 'tmdb', providerId: '1', title: 'Example', year: 2024, score: 0.5, mediaType: 'movie' }]);
  });
  const probe = vi.fn<MediaProbeService['probe']>().mockRejectedValue(new Error('Corrupt file'));
  const media = new MediaInfoService(movies, new MediaTrackRepository(db), { probe } as unknown as MediaProbeService);
  const service = new ScanService(folders, movies, runs, new SettingRepository(db), { suggest } as unknown as MetadataMatchService, media, pictureArea, credits);
  return { db, runs, pictureArea, credits, service, suggest, probe, source, library, folders, movies };
}

async function finished(runs: ScanRunRepository, id: number) {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const run = runs.get(id);
    if (run && run.status !== 'running') return run;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('scan did not finish');
}

describe('ScanService picture detection', () => {
  it('finishes the scan without waiting for detection, then triggers runPending', async () => {
    const { db, runs, pictureArea, service } = setup(() => new Promise<void>(() => undefined));
    try {
      const run = await finished(runs, service.start().id);
      expect(run.status).toBe('completed');
      expect(run.filesProcessed).toBe(1);
      expect(pictureArea.runPending).toHaveBeenCalledTimes(1);
    } finally { db.close(); }
  });

  it('never lets a detection error into the scan', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { db, runs, pictureArea, service } = setup(() => Promise.reject(new Error('ffmpeg exploded')));
    try {
      const run = await finished(runs, service.start().id);
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(run.status).toBe('completed');
      expect(run.errorSummary).toBeNull();
      expect(pictureArea.runPending).toHaveBeenCalledTimes(1);
      expect(error).toHaveBeenCalled();
    } finally { error.mockRestore(); db.close(); }
  });

  it('survives runPending throwing synchronously', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { db, runs, service } = setup(() => { throw new Error('sync boom'); });
    try {
      expect((await finished(runs, service.start().id)).status).toBe('completed');
    } finally { error.mockRestore(); db.close(); }
  });

  it('starts the credits chapter pass after the scan and never lets its failure into the scan', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { db, runs, credits, service } = setup(async () => undefined, () => Promise.reject(new Error('ffprobe exploded')));
    try {
      const run = await finished(runs, service.start().id);
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(run.status).toBe('completed');
      expect(run.errorSummary).toBeNull();
      expect(credits.runPending).toHaveBeenCalledTimes(1);
      expect(error).toHaveBeenCalled();
    } finally { error.mockRestore(); db.close(); }
  });
});

describe('ScanService library recovery', () => {
  it('keeps both profiles on the original row when a verified rename is confirmed', async () => {
    const { db, runs, service, source, library, movies } = setup(async () => {});
    try {
      await finished(runs, service.start().id);
      expect(movies.libraryFile(1)?.file_identity).toBeTruthy();
      const profiles = new ProfileRepository(db);
      const owner = profiles.getOwner()!.id;
      const other = profiles.create({ name: 'Other', color: '#17c964', pinHash: null }).id;
      const progress = new PlaybackProgressRepository(db);
      const watched = new WatchStateRepository(db);
      progress.set(1, owner, null, 100, 1000);
      progress.set(1, other, null, 200, 1000);
      watched.set(1, owner, true);
      movies.updateTitleOverride(1, 'My Library Title');

      const moved = join(library, 'Renamed.mkv');
      const decoy = join(library, 'Decoy.mkv');
      renameSync(source, moved);
      writeFileSync(decoy, 'y');
      await finished(runs, service.start().id);
      expect(movies.get(1)?.missing).toBe(true);
      expect(movies.hasPath(moved)).toBe(false);
      expect(movies.hasPath(decoy)).toBe(true);

      const relink = new LibraryRelinkService(movies);
      expect(await relink.candidate(1)).toEqual({ path: moved });
      expect(await relink.confirm(1, decoy)).toBe(false);
      renameSync(moved, source);
      writeFileSync(moved, 'z');
      expect(await relink.confirm(1, moved)).toBe(false);
      renameSync(source, join(library, 'Parked.mkv'));
      expect(await relink.confirm(1, moved)).toBe(false);
      rmSync(moved);
      renameSync(join(library, 'Parked.mkv'), moved);
      expect(await relink.confirm(1, moved)).toBe(true);
      expect(await relink.confirm(1, moved)).toBe(false);
      expect(movies.get(1, owner)).toMatchObject({ filePath: moved, rawFilename: 'Renamed.mkv', titleOverride: 'My Library Title', watched: true, resumePositionMs: 100 });
      expect(movies.get(1, other)).toMatchObject({ watched: false, resumePositionMs: 200 });
      expect([moved, decoy].map((path) => readFileSync(path, 'utf8'))).toEqual(['x', 'y']);
      expect(movies.listSummaries(undefined).items).toHaveLength(2);
    } finally { db.close(); }
  });

  it('skips a directory entry that disappears while the scan checks for a relink', async () => {
    const { db, runs, service, source, movies, probe } = setup(async () => {});
    const propose = vi.spyOn(LibraryRelinkService.prototype, 'propose').mockImplementation(async () => {
      rmSync(source);
      return false;
    });
    try {
      expect(await finished(runs, service.start().id)).toMatchObject({ status: 'completed', filesFound: 1, filesProcessed: 1, titlesAdded: 0 });
      expect(movies.hasPath(source)).toBe(false);
      expect(probe).not.toHaveBeenCalled();
    } finally { propose.mockRestore(); db.close(); }
  });

  it('retries abandoned matching and limits failed probes until the file changes', async () => {
    const { db, runs, service, source, movies, suggest, probe } = setup(async () => {});
    try {
      await finished(runs, service.start().id);
      movies.resetForRematch(1);
      await finished(runs, service.start().id);
      expect(suggest).toHaveBeenCalledTimes(2);
      expect(movies.get(1)?.metadataStatus).toBe('suggested');
      await finished(runs, service.start().id);
      await finished(runs, service.start().id);
      expect(suggest).toHaveBeenCalledTimes(2);
      expect(probe).toHaveBeenCalledTimes(3);
      expect(service.probeStatus()).toEqual({ unresolved: 1 });

      writeFileSync(source, 'valid-now');
      probe.mockResolvedValue({
        mediaInfo: { container: 'MKV', durationMs: 10_000, width: 1280, height: 720, videoCodec: 'h264', videoProfile: null, videoBitRate: null, hdrFormat: null },
        tracks: []
      });
      await finished(runs, service.start().id);
      expect(probe).toHaveBeenCalledTimes(4);
      expect(movies.get(1)?.mediaInfo?.height).toBe(720);
      expect(service.probeStatus()).toEqual({ unresolved: 0 });
    } finally { db.close(); }
  });

  it('prefers the requested stored root and preserves other enabled aliases', async () => {
    const { db, runs, service: scanner, library, folders, movies } = setup(async () => {});
    const aliasPath = join(library, '..', 'alias');
    const newAliasPath = join(library, '..', 'new-alias');
    symlinkSync(library, aliasPath, 'junction');
    symlinkSync(library, newAliasPath, 'junction');
    const alias = folders.create(aliasPath);
    const service = new FolderService(folders, movies);
    service.remove(alias.id);
    try {
      await finished(runs, scanner.start().id);
      expect(await service.add(aliasPath)).toMatchObject({ id: alias.id, path: aliasPath, enabled: true });
      expect(folders.get(1)?.enabled).toBe(true);
      expect(movies.get(1)?.missing).toBe(false);
      expect(await service.add(newAliasPath)).toMatchObject({ id: 1, path: library, enabled: true });
      expect(folders.get(alias.id)?.enabled).toBe(true);
      expect(folders.paths()).toEqual([library, aliasPath]);
    } finally { db.close(); }
  });

  it('re-enables a removed folder through its route and preserves its movie state', async () => {
    const { db, runs, service, library, folders, movies } = setup(async () => {});
    const app = Fastify();
    registerFolderRoutes(app, new FolderService(folders, movies));
    try {
      await finished(runs, service.start().id);
      const owner = new ProfileRepository(db).getOwner()!.id;
      new PlaybackProgressRepository(db).set(1, owner, null, 120, 1000);
      expect((await app.inject({ method: 'DELETE', url: '/api/folders/1' })).statusCode).toBe(204);
      expect(movies.get(1)?.missing).toBe(true);
      expect((await app.inject({ method: 'GET', url: '/api/folders' })).json()).toEqual([]);
      const restored = await app.inject({ method: 'POST', url: '/api/folders', payload: { path: join(library, '.') } });
      expect(restored.statusCode).toBe(201);
      expect(restored.json()).toMatchObject({ id: 1, enabled: true });
      await finished(runs, service.start().id);
      expect(folders.list()).toHaveLength(1);
      expect(movies.listSummaries(owner).items).toHaveLength(1);
      expect(movies.get(1, owner)).toMatchObject({ missing: false, resumePositionMs: 120 });
    } finally { await app.close(); db.close(); }
  });
});
