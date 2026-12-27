import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { PROFILE_SESSION_HEADER } from '@ottlib/shared';
import { ProfileRepository } from '../repositories/profileRepository.js';
import { AskFeedbackRepository } from '../repositories/askFeedbackRepository.js';
import { AskExchangeRepository } from '../repositories/askExchangeRepository.js';
import { draft, gate, header, headers, lesson, library, setup } from './askTestSetup.js';

const someone = { name: 'Second viewer', color: '#e50914', pinHash: null };

it('does not probe at startup, exposes only admin before opt-in and rejects a stale token for a single profile', async () => {
  const { request, probe } = setup();
  const caps = (await request('/capabilities')).json();
  expect(caps.features.ask).toBeUndefined();
  expect(caps.features.askAdmin).toBe(1);
  expect((await request('status')).statusCode).toBe(403);
  expect((await request('settings', 'GET', undefined, { [PROFILE_SESSION_HEADER]: 'old' })).json().error).toBe('PROFILE_REQUIRED');
  expect(probe).not.toHaveBeenCalled();
  const result = await request('settings');
  expect(result.headers['cache-control']).toContain('no-store');
  const { settings, providers } = result.json();
  expect(settings).toMatchObject({ provider: 'codex', model: null, effort: null, enabled: false, allowedProfileIds: [1] });
  expect(providers.map((p: { id: string }) => p.id)).toEqual(['codex', 'claude', 'antigravity']);
  expect((await request('providers/custom/probe', 'POST')).statusCode).toBe(400);
  expect((await request('settings', 'PUT', { ...settings, provider: 'claude' })).statusCode).toBe(503);
  expect((await request('settings', 'PUT', { ...settings, model: 'unlisted' })).statusCode).toBe(400);
  expect((await request('settings', 'PUT', { ...settings, effort: 'ultra' })).statusCode).toBe(400);
  expect((await request('settings', 'PUT', { ...settings, allowedProfileIds: [1, 1] })).statusCode).toBe(400);
  expect((await request('settings', 'PUT', { ...settings, enabled: true })).statusCode).toBe(200);
  expect((await request('settings', 'PUT', settings)).statusCode).toBe(409);
  expect((await request('runs', 'POST', { ...draft(), profileId: 1 })).statusCode).toBe(400);
});

it('distinguishes owner maintenance from personal LAN actions', async () => {
  const { enable, request } = setup(undefined, true);
  const settings = await enable();
  const lan = '192.168.1.20';
  const caps = (await request('/capabilities', 'GET', undefined, headers, lan)).json();
  expect(caps.features.ask).toBe(1);
  expect(caps.features.askAdmin).toBeUndefined();
  expect((await request('settings', 'GET', undefined, headers, lan)).statusCode).toBe(403);
  expect((await request('settings', 'PUT', settings, headers, lan)).statusCode).toBe(403);
  expect((await request('providers/codex/probe', 'POST', {}, headers, lan)).statusCode).toBe(403);
  expect((await request('preferences', 'PATCH', { memory: false }, headers, lan)).statusCode).toBe(200);
  expect((await request('memory', 'PUT', { revision: 1, likes: ['Drama'], avoids: [], preferences: [] }, headers, lan)).statusCode).toBe(200);
  const run = await request('runs', 'POST', draft(), headers, lan);
  expect(run.statusCode).toBe(202);
  expect((await request('runs/' + run.json().runId, 'DELETE', undefined, headers, lan)).statusCode).toBe(204);
  expect((await request('reset', 'POST', { confirm: false }, headers, lan)).statusCode).toBe(400);
  expect((await request('reset', 'POST', { confirm: true }, headers, lan)).statusCode).toBe(204);
});

it('binds capability, history, votes, continuation, replay, deletion and MEMORY.md to the selected profile', async () => {
  const { enable, request, select, db, start, finish, file, calls } = setup();
  const owner = await select(1);
  const id = new ProfileRepository(db).create(someone).id;
  const second = await select(id);
  const settings = await enable([1], owner);
  expect((await request('settings', 'GET', undefined, second)).statusCode).toBe(403);
  expect((await request('runs', 'POST', draft(), second)).statusCode).toBe(403);
  await request('settings', 'PUT', { ...settings, allowedProfileIds: [1, id] }, owner);
  const run = await start(draft(), second);
  const mismatch = { ...second, 'x-device-id': randomUUID() };
  expect((await request('memory', 'GET', undefined, mismatch)).statusCode).toBe(409);
  expect((await request('reset', 'POST', { confirm: true }, mismatch)).statusCode).toBe(409);
  const picks = await finish(run.runId, second);
  const ref = picks.find(e => e.kind === 'library')!;
  expect(readFileSync(file(id), 'utf8')).toContain('mysteries');
  expect(existsSync(file())).toBe(false);
  const history = (await request('history', 'GET', undefined, second)).json().entries;
  expect(history).toHaveLength(1);
  expect((await request('history/' + history[0].id, 'GET', undefined, owner)).statusCode).toBe(404);
  expect((await request('history/' + history[0].id, 'DELETE', undefined, owner)).statusCode).toBe(404);
  expect((await request('runs/' + run.runId + '/events', 'GET', undefined, owner)).statusCode).toBe(404);
  const vote = { pickId: ref.pickId, vote: 'like' };
  expect((await request('feedback', 'PUT', vote, owner)).statusCode).toBe(404);
  expect((await request('feedback', 'PUT', vote, second)).statusCode).toBe(204);
  const foreign = await start(draft({ reference: { pickId: ref.pickId } }), owner);
  expect((await finish(foreign.runId, owner)).at(-1)).toMatchObject({ code: 'REFERENCE_UNAVAILABLE' });
  expect(calls).toHaveLength(1);
  const phone = await select(id);
  const next = await start(draft({ conversationId: run.conversationId, text: 'More like the first one' }), phone);
  await finish(next.runId, phone);
  const input = JSON.parse(calls.at(-1)!.prompt.split('\n').at(-1)!);
  expect(input['MEMORY.md']).toContain('mysteries');
  expect(input.previous[0].request).toBe('I love mysteries.');
  expect(input.reference).toBe(ref.item.title);
  expect(input.feedback).toEqual([{ title: ref.item.title, vote: 'like' }]);
  expect((await request('/profiles/' + id, 'DELETE', undefined, owner)).statusCode).toBe(204);
  expect(existsSync(file(id))).toBe(false);
  expect(new AskExchangeRepository(db).list(id)).toEqual([]);
  expect(new AskFeedbackRepository(db).recent(id)).toEqual([]);
});

it('keeps private requests independent of signals and previous conversations, without persisting data', async () => {
  const { enable, request, start, finish, calls, file } = setup();
  await enable();
  const run = await start();
  const original = await finish(run.runId);
  const before = readFileSync(file(), 'utf8');
  const pick = original.find(e => e.kind === 'library')!;
  await request('feedback', 'PUT', { pickId: pick.pickId, vote: 'like' });
  const hidden = await start(draft({ text: 'No lesson tonight', private: true, conversationId: run.conversationId,
    reference: { pickId: pick.pickId }, excludedKeys: ['m:1'] }));
  expect(hidden.conversationId).not.toBe(run.conversationId);
  const records = await finish(hidden.runId);
  const prompt = calls[1].prompt;
  const input = JSON.parse(prompt.split('\n').at(-1)!);
  expect(prompt).not.toContain('private-file');
  expect(prompt).not.toContain('m:1');
  expect(prompt).not.toContain('The Lantern Club');
  expect(input).not.toHaveProperty('MEMORY.md');
  expect(input).not.toHaveProperty('feedback');
  expect(input).not.toHaveProperty('reference');
  expect(input.previous).toEqual([]);
  expect(input.candidates[0]).not.toHaveProperty('watched');
  expect((await request('feedback', 'PUT', { pickId: records.find(e => e.kind === 'library')!.pickId, vote: 'like' })).statusCode).toBe(404);
  expect((await request('history')).json().entries).toHaveLength(1);
  expect(readFileSync(file(), 'utf8')).toBe(before);
  expect((await request('runs/' + hidden.runId, 'DELETE')).statusCode).toBe(204);
  expect((await request('runs/' + hidden.runId + '/events')).statusCode).toBe(410);
});

it('carries explicit taste into a fresh prompt even if the provider returns only movies', async () => {
  const { enable, request, start, finish, calls, file } = setup(async function* () { yield header + library; });
  await enable();
  const text = 'Please remember that I love mysteries. Suggest two mystery movies from my library.';
  await finish((await start(draft({ text }))).runId);
  expect((await request('memory')).json().likes).toEqual(['mysteries']);
  expect(readFileSync(file(), 'utf8')).toContain('- mysteries');
  await finish((await start(draft({ text: 'Suggest a movie.' }))).runId);
  const fresh = JSON.parse(calls.at(-1)!.prompt.split('\n').at(-1)!);
  expect(fresh['MEMORY.md']).toContain('- mysteries');
  expect(fresh.previous).toEqual([]);
  expect(calls).toHaveLength(2);
});

it('repairs stale disk edits and gives a concurrent manual preference change priority over the agent', async () => {
  const pending = gate();
  const ready = gate();
  const { enable, request, start, finish, file } = setup(async function* (_, signal) {
    yield header + library;
    ready.release();
    await Promise.race([pending.wait, new Promise(resolve => signal.addEventListener('abort', resolve))]);
    yield lesson;
  });
  await enable();
  const run = await start();
  await ready.wait;
  const edit = { likes: ['animation'], avoids: ['gore'], preferences: [], revision: 0 };
  const save = await request('memory', 'PUT', edit);
  expect(save.statusCode).toBe(200);
  expect((await request('memory', 'PUT', edit)).statusCode).toBe(409);
  writeFileSync(file(), 'wrong profile or stale disk edit');
  const result = (await request('memory')).json();
  expect(readFileSync(file(), 'utf8')).toBe(result.markdown);
  pending.release();
  const records = await finish(run.runId);
  expect(records.some(e => e.kind === 'notice' && e.code === 'MEMORY_SAVE_FAILED')).toBe(true);
  expect((await request('memory')).json().likes).toEqual(['animation']);
  expect((await request('history')).json().entries).toHaveLength(0);
  await request('reset', 'POST', { confirm: true });
  expect(existsSync(file())).toBe(false);
  expect((await request('memory')).json().likes).toEqual([]);
  expect((await request('status')).json().enabled).toBe(true);
});

it('blocks restricted profiles even when the owner previously authorized them', async () => {
  vi.stubEnv('OTTLIB_KIDS', '1');
  const { enable, request, select, db } = setup();
  const owner = await select(1);
  const second = new ProfileRepository(db).create(someone);
  const previous = await select(second.id);
  await enable([1, second.id], owner);
  expect((await request('/profiles/1/pin', 'PUT', { pin: '2345' }, owner)).statusCode).toBe(200);
  const policy = await request('/profiles/' + second.id + '/policy', 'PUT', {
    ceiling: 12, allowUnrated: false, allow: [], deny: []
  }, owner);
  expect(policy.statusCode).toBe(200);
  expect((await request('/capabilities', 'GET', undefined, previous)).json().error).toBe('PROFILE_REQUIRED');
  const junior = await select(second.id);
  const features = (await request('/capabilities', 'GET', undefined, junior)).json().features;
  expect(features).toMatchObject({ restricted: 1 });
  expect(features.ask).toBeUndefined();
  expect(features.askAdmin).toBeUndefined();
  expect((await request('memory', 'GET', undefined, junior)).statusCode).toBe(403);
  expect((await request('runs', 'POST', draft(), junior)).statusCode).toBe(403);
});

it('expires old history, bounds retrieval and resolves an ordinal locally without dispatching the CLI', async () => {
  const { enable, request, start, finish, calls, db } = setup();
  await enable();
  const first = await finish((await start()).runId);
  const item = first.find(e => e.kind === 'library')!;
  const repo = new AskExchangeRepository(db);
  const initial = repo.list(1)[0];
  repo.remove(1);
  for (let n = 0; n < 25; n++) repo.insert(1, randomUUID(), { ...initial, id: randomUUID(),
    createdAtMs: Date.now() - (n + 1) * 86400000 });
  expect((await request('history')).json().entries).toHaveLength(20);
  const lookup = await start(draft({ text: 'What was the first movie yesterday?' }));
  const result = await finish(lookup.runId);
  expect(result.find(e => e.kind === 'library')?.item.title).toBe(item.item.title);
  expect(calls).toHaveLength(1);
  expect((await request('history', 'DELETE')).statusCode).toBe(204);
  repo.insert(1, randomUUID(), { ...initial, id: randomUUID(), createdAtMs: Date.now() - 91 * 86400000 });
  expect((await request('history')).json().entries).toHaveLength(0);
});
