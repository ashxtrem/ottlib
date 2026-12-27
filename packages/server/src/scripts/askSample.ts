import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDatabase } from '../db/db.js';
import { FolderRepository } from '../repositories/folderRepository.js';
import { MovieRepository } from '../repositories/movieRepository.js';
import { MediaTrackRepository } from '../repositories/mediaTrackRepository.js';

/** Disposable synthetic catalogue for transport tests and the opt-in CLI pilot. No library path is accepted. */
export function askSample() {
  const root = mkdtempSync(join(tmpdir(), 'ottlib-ask-test-'));
  const media = join(root, 'media');
  mkdirSync(media);
  const db = createDatabase(root);
  const movies = new MovieRepository(db);
  const folderId = new FolderRepository(db).create(media).id;
  const tracks = new MediaTrackRepository(db);
  const add = (title: string, minutes: number, year: number, genres: string[], overview: string,
    audio = 'eng', series = false) => {
    const filename = 'private-file-' + year + '.mkv';
    const path = join(media, filename);
    writeFileSync(path, 'sample');
    const { id } = movies.upsertScanned({ folderId, filename, path, title, year, size: 6, mtimeMs: 1,
      seenAt: '2026-01-01T00:00:00.000Z' });
    movies.applyMetadata(id, { source: 'tmdb', providerId: String(910000 + id), title, year, overview, genres,
      mediaType: series ? 'tv' : 'movie', season: series ? 1 : null, episode: series ? 1 : null,
      cast: ['Alex Brook'], posterFile: null, backdropFile: null, rating: 8 - id / 10, runtime: minutes, imdbId: null });
    movies.applyMediaInfo(id, { container: 'MKV', durationMs: minutes * 60000, width: 1920, height: 1080,
      videoCodec: 'HEVC', videoProfile: 'Main', videoBitRate: 4000000, hdrFormat: null });
    tracks.replaceForMovie(id, (['audio', 'subtitle'] as const).map((type, order) => ({
      type, source: 'embedded', order, language: type === 'audio' ? audio : 'hin', title: null,
      codec: type === 'audio' ? 'AAC' : 'SubRip', channels: null, channelLayout: null, isDefault: !order,
      isForced: false, isHearingImpaired: false
    })));
    return id;
  };
  add('The Lantern Club', 95, 2020, ['Comedy', 'Mystery'], 'Three friends solve a funny village mystery over tea.', 'hin');
  add('Signal at Dawn', 102, 2021, ['Mystery', 'Science Fiction'], 'A quiet mystery about a signal from a distant star.');
  add('Late Checkout', 120, 2022, ['Comedy'], 'A warm and funny story of two rival hotel clerks.', 'hin');
  return { root, media, db, add };
}
