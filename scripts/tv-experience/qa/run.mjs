import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { catalog } from '../catalog.mjs';
import { createDatabase } from '../../../packages/server/dist/db/db.js';
import { FolderRepository } from '../../../packages/server/dist/repositories/folderRepository.js';
import { MovieRepository } from '../../../packages/server/dist/repositories/movieRepository.js';
import { MediaTrackRepository } from '../../../packages/server/dist/repositories/mediaTrackRepository.js';
import { measure, smoke } from './http.mjs';

const mode = process.argv[2];
assert(['metrics', 'source', 'web', 'mobile', 'tv', 'serve'].includes(mode), 'Choose metrics, source, web, mobile, tv or serve');
assert.equal(process.cwd(), resolve(import.meta.dirname, '../../..'), 'Start from the repository root');
const root = mkdtempSync(join(tmpdir(), 'ottlib-qa-'));
console.log('Evidence', root);
const save = (name, value) => writeFileSync(join(root, name + '.json'), JSON.stringify(value, null, 2));
const manifest = catalog();
process.env.OTTLIB_TRANSCODE_DIR = root;
const { buildApp } = await import('../../../packages/server/dist/app.js');
const data = join(root, 'data');
const db = createDatabase(data);
const movies = new MovieRepository(db);
const folders = new FolderRepository(db);

function seed() {
  const large = mode === 'metrics';
  const generated = large ? root : execFileSync(process.execPath, ['scripts/tv-experience/generate.mjs', '--media'],
    { encoding: 'utf8', windowsHide: true }).trim();
  const media = join(generated, 'playback');
  const folderId = folders.create(media).id;
  function insert(filename, title, size = 256, mtimeMs = 1) {
    const { id } = movies.upsertScanned({ folderId, path: join(media, filename), filename, title,
      year: 2024, size, mtimeMs, seenAt: manifest.now });
    movies.markUnmatched(id);
    return id;
  }
  if (large) {
    db.transaction(() => {
      for (const item of manifest.libraries.large) insert(item.path, item.title);
    })();
  } else {
    console.log('Generated media', generated);
    const filename = manifest.playback.file;
    const { size, mtimeMs } = statSync(join(media, filename));
    const id = insert(filename, 'Atlas QA', size, mtimeMs);
    assert.equal(id, 1);
    // Grouped Home excludes unresolved titles. Keep the playback fixture local and deterministic.
    movies.applyMetadata(id, { source: 'tmdb', providerId: 'qa-atlas', mediaType: 'movie', title: 'Atlas QA',
      year: 2024, overview: null, posterFile: null, backdropFile: null, genres: [], cast: [], rating: null,
      runtime: null, imdbId: null });
    movies.applyMediaInfo(id, { container: 'MP4', durationMs: 16000, width: 640, height: 360,
      videoCodec: 'H.264', videoProfile: null, videoBitRate: null, hdrFormat: null });
    new MediaTrackRepository(db).replaceForMovie(id, ['eng', 'fra'].map((language, i) => ({
      type: 'audio', source: 'embedded', order: i + 1, language, title: null, codec: 'AAC',
      channels: 1, channelLayout: 'mono', isDefault: !i, isForced: false, isHearingImpaired: false
    })));
  }
}

let app;
try {
  save('run', { mode, node: process.version, os: process.platform, fixture: manifest.revision,
    commit: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(), time: new Date() });
  seed();
  const port = 20000 + Math.floor(Math.random() * 25000);
  app = buildApp(db, data, port);
  app.log.level = 'silent';
  const requests = [];
  const mediaStarts = [];
  app.addHook('onRequest', async req => {
    const route = req.routeOptions.url;
    if (/\/api\/(stream|hls)\//.test(route)) mediaStarts.push({ route, time: Date.now() });
  });
  app.addHook('onResponse', async (req, res) => {
    requests.push({ route: req.routeOptions.url, status: res.statusCode, ms: res.elapsedTime });
  });
  await app.hlsSessions.start();
  const origin = await app.listen({ host: '127.0.0.1', port });
  console.log(origin);
  const options = { origin, root, save, requests, mediaStarts, unmatch: () => movies.markUnmatched(1) };
  try {
    if (mode === 'metrics') await measure(options);
    else {
      await smoke(options);
      if (mode === 'serve') await new Promise(done => process.once('SIGINT', done));
      if (mode === 'web') await (await import('./web.mjs')).browse(options);
      if (['tv', 'mobile'].includes(mode)) await (await import('./device.mjs')).browse(options, mode, ...process.argv.slice(3));
    }
  } finally {
    save('requests', requests);
    save('media-starts', mediaStarts);
  }
} finally {
  await app?.close();
  db.close();
}
