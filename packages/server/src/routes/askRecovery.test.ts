import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { buildApp } from '../app.js';
import { createDatabase } from '../db/db.js';
import { backupsDir, vacuumInto } from '../db/backupFile.js';
import { applyPendingRestore, RESTORE_MARKER } from '../db/restorePending.js';
import { AskFeedbackRepository } from '../repositories/askFeedbackRepository.js';
import { PlaybackService } from '../services/playbackService.js';
import { askSample } from '../scripts/askSample.js';
import { draft, gate, header, headers, lesson, library, setup } from './askTestSetup.js';

it('rebuilds a restored memory revision before serving requests and removes only stale managed files', async () => {
  const sample = askSample();
  const { root } = sample;
  const name = 'manual-20261227-140000.sqlite';
  const backup = join(backupsDir(root), name);
  const home = join(root, 'ai', 'profiles');
  const file = join(home, '1', 'MEMORY.md');
  try {
    const first = buildApp(sample.db, root, 0, { askProviders: [] });
    try {
      // A previously configured server can still manage memory if the CLI is absent.
      const config = (await first.inject({ url: '/api/ask/settings' })).json().settings;
      expect(config.enabled).toBe(false);
      sample.db.prepare("INSERT INTO ask_profiles(profile_id,allowed) VALUES(1,1)").run();
      const { revision, allowedProfileIds, ...options } = config;
      sample.db.prepare('INSERT INTO ask_settings(singleton,revision,options) VALUES(1,1,?)')
        .run(JSON.stringify({ ...options, enabled: true }));
      const edit = { revision: 0, likes: ['short comedies'], avoids: [], preferences: [] };
      const save = await first.inject({ url: '/api/ask/memory', method: 'PUT', payload: edit });
      expect(save.statusCode).toBe(200);
      mkdirSync(backupsDir(root), { recursive: true });
      vacuumInto(sample.db, backup);
      const latest = await first.inject({ url: '/api/ask/memory', method: 'PUT', payload: { ...edit, revision: 1, likes: ['drama'] } });
      expect(latest.statusCode).toBe(200);
      expect(readFileSync(file, 'utf8')).toContain('drama');
    } finally { await first.close(); sample.db.close(); }
    const orphan = join(home, '999');
    mkdirSync(orphan);
    writeFileSync(join(orphan, 'MEMORY.md'), 'deleted profile');
    writeFileSync(join(orphan, 'keep.txt'), 'unmanaged');
    writeFileSync(join(root, RESTORE_MARKER), JSON.stringify({ name }));
    expect(applyPendingRestore(root)).toBe(name);
    const restored = createDatabase(root);
    const second = buildApp(restored, root, 0, { askProviders: [] });
    try {
      expect(existsSync(join(orphan, 'MEMORY.md'))).toBe(false);
      expect(readFileSync(join(orphan, 'keep.txt'), 'utf8')).toBe('unmanaged');
      expect(readFileSync(file, 'utf8')).toContain('short comedies');
      const memory = (await second.inject({ url: '/api/ask/memory' })).json();
      expect(memory.markdown).toBe(readFileSync(file, 'utf8'));
      expect(memory.revision).toBe(1);
    } finally { await second.close(); restored.close(); }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

it('does not send hidden feedback, changed preferences, watched-only replay or history after opt-out', async () => {
  const { enable, request, start, finish, calls } = setup();
  await enable();
  const previous = await start(draft({ unwatched: true }));
  const response = await finish(previous.runId);
  const pick = response.find(e => e.kind === 'library')!;
  expect((await request('feedback', 'PUT', { pickId: pick.pickId, vote: 'like' })).statusCode).toBe(204);
  expect((await request('/movies/1/watch-state', 'PUT', { watched: true })).statusCode).toBe(200);
  expect((await finish(previous.runId)).some(e => e.kind === 'library')).toBe(false);
  const second = await start(draft({ text: 'What else?', excludedKeys: ['m:1'] }));
  await finish(second.runId);
  expect(calls.at(-1)!.prompt).not.toContain(pick.item.title);
  await request('preferences', 'PATCH', { memory: false, history: false, personalization: false });
  const current = await start(draft({ conversationId: previous.conversationId, text: 'Something different' }));
  await finish(current.runId);
  const data = JSON.parse(calls.at(-1)!.prompt.split('\n').at(-1)!);
  expect(data).not.toHaveProperty('MEMORY.md');
  expect(data).not.toHaveProperty('feedback');
  expect(data.previous).toEqual([]);
  expect(data.candidates[0]).not.toHaveProperty('watched');
  expect((await request('history')).json().entries).toHaveLength(2);
  await request('reset', 'POST', { confirm: true });
  expect((await request('preferences')).json()).toEqual({ memory: false, history: false, personalization: false });
});

it('a reset during a feedback lookup cannot recreate cleared votes', async () => {
  const { enable, request, start, finish, db } = setup();
  await enable();
  const result = await finish((await start()).runId);
  const pickId = result.find(e => e.kind === 'library')!.pickId;
  const reading = gate(), release = gate();
  const original = PlaybackService.prototype.movieFile;
  vi.spyOn(PlaybackService.prototype, 'movieFile').mockImplementationOnce(async function(this: PlaybackService, id) {
    reading.release();
    await release.wait;
    return original.call(this, id);
  });
  const change = request('feedback', 'PUT', { pickId, vote: 'like' }).then(r => r.statusCode);
  await reading.wait;
  await request('reset', 'POST', { confirm: true });
  release.release();
  expect(await change).toBe(404);
  expect(new AskFeedbackRepository(db).recent(1)).toHaveLength(0);
});

it('a profile change on the originating device terminates a pending update even with a valid old token', async () => {
  const emitted = gate(), done = gate();
  const { enable, select, request, start, file } = setup(async function* (_, signal) {
    yield header + library;
    emitted.release();
    await new Promise<void>(resolve => signal.addEventListener('abort', () => { done.release(); resolve(); }));
    yield lesson;
  });
  await enable();
  const viewer = await select(1, headers['x-device-id']);
  const current = await start(draft(), viewer);
  await emitted.wait;
  const selectAgain = await request('/profiles/1/select', 'POST', {}, viewer);
  expect(selectAgain.statusCode).toBe(200);
  await done.wait;
  expect((await request('runs/' + current.runId + '/events', 'GET', undefined, viewer)).statusCode).toBe(410);
  expect(existsSync(file())).toBe(false);
});
