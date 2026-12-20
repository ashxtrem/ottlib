import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

export function makeArt(data) {
  for (const [kind, size] of [['poster', '600x900'], ['backdrop', '1280x720']]) {
    const dir = join(data, kind + 's');
    mkdirSync(dir, { recursive: true });
    execFileSync(process.env.FFMPEG_PATH || 'ffmpeg', ['-nostdin', '-v', 'error', '-f', 'lavfi',
      '-i', 'testsrc2=size=' + size, '-frames:v', '1', join(dir, kind + '.jpg')],
    { windowsHide: true, timeout: 15000 });
  }
  return { posterFile: 'poster.jpg', backdropFile: 'backdrop.jpg' };
}

function disk(data) {
  const dir = join(data, 'artwork-cache-v1');
  return readdirSync(dir).filter(name => name.endsWith('.jpg')).sort().map(name => {
    const { size, mtimeMs } = statSync(join(dir, name));
    return { name, size, mtimeMs };
  });
}

async function variants(origin) {
  const response = await fetch(origin + '/api/home', { redirect: 'error', signal: AbortSignal.timeout(15000) });
  assert.equal(response.status, 200);
  const { rows } = await response.json();
  const [{ artwork }] = rows.find(row => row.id === 'recent').page.items;
  return ['poster240', 'poster480', 'backdrop960'].map(key => {
    const path = artwork[key];
    assert.match(path, /^\/api\/artwork\//);
    assert.equal(new URL(path, origin).origin, origin);
    return path;
  });
}

async function sample(origin, path) {
  const start = performance.now();
  const row = { path };
  try {
    const response = await fetch(origin + path, { redirect: 'error', signal: AbortSignal.timeout(15000) });
    row.status = response.status;
    const bytes = Buffer.from(await response.arrayBuffer());
    row.bytes = bytes.length;
    assert.equal(row.status, 200);
    assert.match(response.headers.get('content-type') ?? '', /^image\/jpeg\b/);
    assert(bytes.length > 4 && bytes.length <= 2 * 1024 * 1024);
    assert.equal(bytes.readUInt16BE(), 0xffd8);
    assert.equal(bytes.readUInt16BE(bytes.length - 2), 0xffd9);
    row.sha256 = createHash('sha256').update(bytes).digest('hex');
  } catch (error) {
    row.error = error.message;
  }
  return { ...row, ms: performance.now() - start };
}

export async function checkArtwork({ origin, save }, data, restart) {
  const paths = await variants(origin);
  assert.equal(new Set(paths).size, paths.length);
  const results = [];
  for (const phase of ['cold', 'warm', 'reopened']) {
    if (phase === 'reopened') {
      origin = await restart();
      assert.deepEqual(await variants(origin), paths);
    }
    const rows = await Promise.all([...paths, ...paths].map(path => sample(origin, path)));
    const result = { phase, rows };
    results.push(result);
    save('artwork', results);
    console.log(phase, rows.map(({ status, ms }) => ({ status, ms })));
    assert(rows.every(row => !row.error), 'See artwork.json');
    result.disk = disk(data);
    save('artwork', results);
    assert.equal(result.disk.length, paths.length);
    assert.deepEqual(result.disk, results[0].disk, 'Persistent cache files changed');
    for (const [i, row] of rows.entries()) assert.equal(row.sha256, results[0].rows[i % paths.length].sha256);
  }
}
