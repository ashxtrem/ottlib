import assert from 'node:assert/strict';

async function get(origin, path, headers = {}) {
  const url = new URL(path, origin);
  assert.equal(url.origin, origin);
  const response = await fetch(url, { headers, redirect: 'error', signal: AbortSignal.timeout(15000) });
  assert(response.ok, 'HTTP ' + response.status);
  return response;
}

export async function smoke({ origin, save }) {
  const source = await (await get(origin, '/api/movies/1/playback?startProgress=1')).json();
  assert.equal(source.kind, 'direct');
  assert(source.progressGeneration);
  const stream = await get(origin, source.streamUrl, { Range: 'bytes=0-63' });
  assert.equal(stream.status, 206);
  const bytes = Buffer.from(await stream.arrayBuffer());
  assert.equal(bytes.length, 64);
  assert.equal(bytes.toString('ascii', 4, 8), 'ftyp');
  const url = new URL(source.subtitles[0].url, origin);
  url.searchParams.set('format', 'vtt');
  const vtt = await (await get(origin, url)).text();
  assert.match(vtt, /^WEBVTT/);
  assert.match(vtt, /00:00:02\.000 --> 00:00:04\.000\s+Atlas 星/);
  const evidence = { ordered: true, kind: source.kind, range: stream.status, caption: vtt };
  save('source', evidence);
  console.log(evidence);
}

function stats(rows, key) {
  const sorted = rows.flatMap(row => Number.isFinite(row[key]) ? [row[key]] : []).sort((a,b) => a-b);
  const n = sorted.length;
  if (!n) return { n };
  return { n, median: (sorted[Math.floor((n-1)/2)] + sorted[Math.floor(n/2)]) / 2,
    p95: sorted[Math.ceil(n * 0.95) - 1] };
}

export async function measure({ origin, requests, save }) {
  const results = [];
  for (const [search, total] of [['', 10000], ['Match 99', 111], ['Match 9999', 1]]) {
    const rows = [];
    for (let i = 0; i <= 30; i++) {
      const before = requests.length;
      const start = performance.now();
      try {
        const res = await get(origin, '/api/movies?limit=48&search=' + encodeURIComponent(search));
        const bytes = await res.arrayBuffer();
        const elapsed = performance.now() - start;
        const page = JSON.parse(Buffer.from(bytes).toString('utf8'));
        assert.equal(page.total, total);
        assert.equal(page.items.length, Math.min(48, total));
        assert.equal(requests.length, before + 1);
        rows.push({ httpMs: elapsed, serverMs: requests[before].ms, bytes: bytes.byteLength, rss: process.memoryUsage().rss });
      } catch (error) {
        rows.push({ error: error.message });
      }
    }
    const warm = rows.slice(1);
    const summary = { search, total, errors: rows.filter(r => r.error).length, httpMs: stats(warm, 'httpMs'),
      serverMs: stats(warm, 'serverMs'), rss: stats(warm, 'rss') };
    results.push({ summary, first: rows[0], warm });
    save('metrics', results);
    console.log(summary);
  }
  assert(results.every(r => r.summary.errors === 0), 'See metrics.json');
}
