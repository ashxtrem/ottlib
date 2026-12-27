import { randomUUID } from 'node:crypto';
import { get, type IncomingMessage } from 'node:http';
import { createInterface } from 'node:readline';
import { unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { askEventSchema } from '@ottlib/shared/ask';
import { ProviderError } from '../providers/recommendations/RecommendationProvider.js';
import { draft, gate, header, headers, lesson, library, setup } from './askTestSetup.js';

it('flushes a verified card over a real socket before the provider completes, then resumes without duplicates', async () => {
  const delayed = gate();
  const { app, enable, start, finish, calls } = setup(async function* (_, signal) {
    yield header.slice(0, 4);
    yield header.slice(4) + library.replace('cozy', 'cozy 🎬');
    await Promise.race([delayed.wait, new Promise(r => signal.addEventListener('abort', r))]);
    yield library;
    yield library.replace('c1', 'c2') + lesson;
  });
  const url = await app.listen({ host: '127.0.0.1', port: 0 });
  await enable();
  const run = await start();
  // Use a single socket. A pooled fetch can open a replacement connection
  // when we deliberately disconnect mid-stream, delaying app.close().
  let response: IncomingMessage | undefined;
  let last = 0;
  try {
    response = await new Promise<IncomingMessage>((resolve, reject) => {
      get(url + '/api/ask/runs/' + run.runId + '/events?after=0',
        { headers, agent: false, signal: AbortSignal.timeout(5000) }, resolve).on('error', reject);
    });
    expect(response.headers['content-type']).toContain('application/x-ndjson');
    expect(response.headers['cache-control']).toContain('no-store');
    for await (const line of createInterface({ input: response })) {
      const event = askEventSchema.parse(JSON.parse(line));
      expect(event.seq).toBe(++last);
      if (event.kind === 'library') {
        expect(event.reason).toContain('🎬');
        break;
      }
    }
    expect(last).toBe(4);
  } finally {
    response?.destroy();
    delayed.release();
  }
  const rest = await finish(run.runId, headers, last);
  expect(rest[0]).toMatchObject({ kind: 'library', seq: last + 1 });
  expect(rest.filter(r => r.kind === 'finished')).toHaveLength(1);
  expect(rest.at(-1)).toMatchObject({ outcome: 'complete', libraryCount: 2 });
  expect(calls).toHaveLength(1);
});

it('deduplicates a lost acknowledgement, rejects a changed request and prevents cross-device replay', async () => {
  const delayed = gate();
  const { enable, request, start, finish, calls } = setup(async function* (_, signal) {
    yield header + library;
    await Promise.race([delayed.wait, new Promise(r => signal.addEventListener('abort', r))]);
    yield lesson;
  });
  await enable();
  const input = draft();
  const run = await start(input);
  try {
    expect(await start(input)).toEqual(run);
    expect((await request('runs', 'POST', { ...input, text: 'different' })).statusCode).toBe(409);
    expect((await request('runs', 'POST', draft())).statusCode).toBe(429);
    const url = 'runs/' + run.runId + '/events';
    expect((await request(url, 'GET', undefined, { 'x-device-id': randomUUID() })).statusCode).toBe(404);
    expect((await request(url + '?after=-1')).statusCode).toBe(400);
    expect((await request(url + '?after=999')).statusCode).toBe(409);
  } finally { delayed.release(); }
  const records = await finish(run.runId);
  expect(records.at(-1)).toMatchObject({ outcome: 'complete' });
  expect(calls).toHaveLength(1);
});

it('Stop aborts the provider, preserves verified normal picks and cannot commit a late memory update', async () => {
  const arrived = gate();
  let stopped = false;
  const { enable, request, start, finish } = setup(async function* (_, signal) {
    yield header + library;
    arrived.release();
    await new Promise<void>(resolve => signal.addEventListener('abort', () => { stopped = true; resolve(); }));
    yield lesson;
  });
  await enable();
  const run = await start();
  await arrived.wait;
  for (let i = 0; i < 2; i++) expect((await request('runs/' + run.runId, 'DELETE')).statusCode).toBe(204);
  expect(stopped).toBe(true);
  const records = await finish(run.runId);
  expect(records.at(-1)).toMatchObject({ outcome: 'cancelled', libraryCount: 1 });
  expect((await request('history')).json().entries).toEqual([]);
  expect((await request('memory')).json().revision).toBe(0);
});

it.each([
  [library, 'failed', 0],
  [header + library + 'not-json', 'partial', 1],
  [header + library + lesson + '\n' + library, 'partial', 1],
  [header + '{"type":"library","ref":"c99","why":"not real"}', 'failed', 0],
  [header + '{"type":"library","ref":"c1","why":"https://invented.test/"}', 'failed', 0]
] as const)('rejects malformed assistant records without writing preferences (%#)', async (text, outcome, count) => {
  const { enable, request, start, finish } = setup(async function* () { yield text; });
  await enable();
  const records = await finish((await start()).runId);
  expect(records.at(-1)).toMatchObject({ outcome, libraryCount: count, code: 'PROTOCOL_ERROR' });
  expect((await request('memory')).json().revision).toBe(0);
  expect((await request('history')).json().entries).toEqual([]);
});

it('rechecks actual media on selection, omitting a file removed mid-run and refusing stale replay', async () => {
  let mediaDir = '';
  const { enable, media, start, finish, request } = setup(async function* () {
    yield header;
    unlinkSync(join(mediaDir, 'private-file-2020.mkv'));
    yield library + library.replace('c1', 'c2');
  });
  mediaDir = media;
  await enable();
  const run = await start();
  const result = await finish(run.runId);
  expect(result.at(-1)).toMatchObject({ libraryCount: 1 });
  const card = result.find(e => e.kind === 'library')!;
  expect(card.item.title).toBe('Signal at Dawn');
  await request('/hides', 'POST', { key: 'm:2' });
  const replay = await finish(run.runId);
  expect(replay.some(e => e.kind === 'library')).toBe(false);
  expect((await request('runs/' + run.runId + '/events')).statusCode).toBe(410);
});

it('keeps the saved model and never falls back after any model text arrives', async () => {
  const { enable, request, start, finish, calls } = setup(async function* () {
    yield header + library;
    throw new ProviderError('model_unavailable');
  });
  const settings = await enable();
  await request('settings', 'PUT', { ...settings, model: 'fast' });
  const records = await finish((await start()).runId);
  expect(records.at(-1)).toMatchObject({ outcome: 'partial', code: 'MODEL_UNAVAILABLE' });
  expect(calls).toHaveLength(1);
  expect((await request('settings')).json().settings.model).toBe('fast');
});

it('only uses clearly labeled local picks if the logged-in plan is unavailable', async () => {
  const { enable, request, start, finish, calls } = setup(async function* () {
    throw new ProviderError('usage_unverified');
  });
  await enable();
  const records = await finish((await start(draft({ text: 'Under two hours with Hindi audio' }))).runId);
  expect(records.filter(e => e.kind === 'notice').map(e => e.code)).toEqual(['USAGE_UNVERIFIED', 'LOCAL_ONLY']);
  expect(records.at(-1)).toMatchObject({ outcome: 'partial', libraryCount: 1, code: 'USAGE_UNVERIFIED' });
  expect(calls).toHaveLength(1);
  expect((await request('history')).json().entries).toHaveLength(0);
});

it('invalidates outstanding work immediately when the administrator disables Ask', async () => {
  const arrived = gate();
  const cancel = vi.fn();
  const { enable, request, start } = setup(async function* (_, signal) {
    yield header;
    arrived.release();
    await new Promise<void>(resolve => signal.addEventListener('abort', () => { cancel(); resolve(); }));
    yield library + lesson;
  });
  const settings = await enable();
  const run = await start();
  await arrived.wait;
  expect((await request('settings', 'PUT', { ...settings, enabled: false })).statusCode).toBe(200);
  expect(cancel).toHaveBeenCalledOnce();
  expect((await request('runs/' + run.runId + '/events')).statusCode).toBe(403);
});
