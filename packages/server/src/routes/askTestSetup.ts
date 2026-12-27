import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, vi } from 'vitest';
import { askEventSchema, askRunSchema, type AskProviderInfo, type AskStart } from '@ottlib/shared/ask';
import { PROFILE_SESSION_HEADER } from '@ottlib/shared';
import { buildApp } from '../app.js';
import type { RecommendationInput, RecommendationProvider } from '../providers/recommendations/RecommendationProvider.js';
import { askSample } from '../scripts/askSample.js';

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

export const device = '01234567-2211-4422-8833-112233445566';
export const headers = { 'x-device-id': device, host: 'localhost:8081' };
export const library = '{"type":"library","ref":"c1","why":"A cozy story."}\n';
export const header = '{"type":"criteria"}\n';
export const lesson = '{"type":"memory","changes":[{"op":"add","field":"likes","source":"explicit","value":"mysteries"}]}';
export const other = '{"type":"discover","title":"Other Film","mediaType":"movie","year":2001,"why":"A different mystery."}\n';

export const draft = (fields?: Partial<AskStart>): AskStart => ({
  requestId: randomUUID(), text: 'I love mysteries.', scopes: ['library'], private: false, unwatched: false, ...fields
});

export function events(body: string) {
  return body.split('\n').filter(Boolean).map(line => askEventSchema.parse(JSON.parse(line)));
}

export function gate() {
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  return { wait, release };
}

export function setup(stream?: RecommendationProvider['stream'], localMaintenanceOnly = false) {
  const sample = askSample();
  const { root, db } = sample;
  const calls: RecommendationInput[] = [];
  const info: AskProviderInfo = {
    id: 'codex', state: 'ready', version: '0.177.4',
    models: [{ id: 'fast', name: 'Default', isDefault: true, efforts: ['low', 'high'], defaultEffort: 'low' }]
  };
  const probe = vi.fn(async () => info);
  const fake: RecommendationProvider = {
    id: 'codex', probe,
    async *stream(input, signal) {
      calls.push(input);
      if (stream) yield* stream(input, signal);
      else {
        yield header + library;
        yield lesson;
      }
    }
  };
  const app = buildApp(db, root, 8081, { askProviders: [fake], localMaintenanceOnly });
  cleanups.push(async () => {
    await app.close();
    db.close();
    rmSync(root, { force: true, recursive: true });
  });
  const request = (url: string, method: 'POST' | 'GET' | 'PUT' | 'PATCH' | 'DELETE' = 'GET',
    payload?: Record<string, unknown>, actor: Record<string, string> = headers, remoteAddress = '127.0.0.1') =>
    app.inject({ url: '/api/' + (url.startsWith('/') ? url.slice(1) : 'ask/' + url), headers: actor, remoteAddress, method, payload });
  const enable = async (allowedProfileIds = [1], actor: Record<string, string> = headers) => {
    const current = (await request('settings', 'GET', undefined, actor)).json().settings;
    const result = await request('settings', 'PUT', { ...current, enabled: true, allowedProfileIds }, actor);
    expect(result.statusCode, result.body).toBe(200);
    return result.json().settings;
  };
  const start = async (data = draft(), actor: Record<string, string> = headers) => {
    const result = await request('runs', 'POST', data, actor);
    expect(result.statusCode, result.body).toBe(202);
    return askRunSchema.parse(result.json());
  };
  const finish = async (id: string, actor: Record<string, string> = headers, after = 0) => {
    const result = await request('runs/' + id + '/events?after=' + after, 'GET', undefined, actor);
    expect(result.statusCode, result.body).toBe(200);
    return events(result.body);
  };
  const select = async (id: number, deviceId: string = randomUUID()) => {
    const result = await request('/profiles/' + id + '/select', 'POST', {}, { 'x-device-id': deviceId });
    return { 'x-device-id': deviceId, [PROFILE_SESSION_HEADER]: String(result.json().token) };
  };
  const file = (profile = 1) => join(root, 'ai', 'profiles', String(profile), 'MEMORY.md');
  return { ...sample, app, calls, probe, info, request, enable, start, finish, select, file };
}
