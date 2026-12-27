import { randomUUID } from 'node:crypto';
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { Readable } from 'node:stream';
import {
  askEventSchema, askHistoryDetailSchema, askHistorySchema, askMemorySchema, askRunSchema, askSettingsResponseSchema
} from '@ottlib/shared/ask';
import { buildApp } from '../app.js';
import { CodexProvider } from '../providers/recommendations/codexProvider.js';
import { askSample } from './askSample.js';

async function verifyProfile(root: string, url: string, ids: string[]) {
  const headers = { 'x-device-id': randomUUID() };
  const get = async (path: string) => (await fetch(url + path, { headers, signal: AbortSignal.timeout(5000) })).json();
  const profile = askMemorySchema.parse(await get('memory'));
  const memory = profile.likes.includes('mysteries') &&
    readFileSync(join(root, 'ai', 'profiles', '1', 'MEMORY.md'), 'utf8') === profile.markdown;
  const { entries } = askHistorySchema.parse(await get('history'));
  if (entries.length !== 1) return false;
  const { picks } = askHistoryDetailSchema.parse(await get('history/' + entries[0].id));
  const restored = ids.length === picks.length && picks.every((pick, i) => pick.pickId === ids[i]);
  console.log({ memory, restored });
  return memory && restored;
}

/** Explicit opt-in only. Uses the server login and consumes included usage. No actual library or viewer data. */
async function pilot() {
  const { root, db } = askSample();
  const app = buildApp(db, root, 0, { askProviders: [new CodexProvider()] });
  try {
    const address = await app.listen({ host: '127.0.0.1', port: 0 });
    const headers = { 'x-device-id': randomUUID(), 'content-type': 'application/json' };
    const url = address + '/api/ask/';
    const settings = askSettingsResponseSchema.parse(await (await fetch(url + 'settings', { headers })).json());
    const info = settings.providers.find(p => p.id === 'codex')!;
    console.log({ state: info.state, version: info.version, modelCount: info.models.length });
    if (info.state !== 'ready') return false;
    const model = info.models.find(m => m.isDefault);
    const effort = model?.efforts.includes('low') ? 'low' : null;
    const configured = await fetch(url + 'settings', { method: 'PUT', headers, body: JSON.stringify({
      ...settings.settings, enabled: true, model: model?.id ?? null, effort
    }) });
    if (!configured.ok) return false;
    const start = Date.now();
    const response = await fetch(url + 'runs', { method: 'POST', headers, body: JSON.stringify({
      requestId: randomUUID(), text: 'Please remember that I love mysteries. Suggest two mystery movies from my library with a short reason for each.',
      scopes: ['library'], private: false, unwatched: false
    }) });
    const { runId } = askRunSchema.parse(await response.json());
    const stream = await fetch(url + 'runs/' + runId + '/events?after=0', { headers, signal: AbortSignal.timeout(95000) });
    if (!stream.body) return false;
    const lines = createInterface({ input: Readable.fromWeb(stream.body as Parameters<typeof Readable.fromWeb>[0]) });
    let firstMs: number | undefined;
    const ids: string[] = [];
    for await (const line of lines) {
      if (!line.trim()) continue;
      const event = askEventSchema.parse(JSON.parse(line));
      if (event.kind === 'library') {
        firstMs ??= Date.now() - start;
        ids.push(event.pickId);
      }
      if (event.kind === 'finished') {
        console.log({ effort, firstMs, totalMs: Date.now() - start, outcome: event.outcome, code: event.code, count: event.libraryCount });
        return event.outcome === 'complete' && ids.length === 2 && new Set(ids).size === 2 &&
          await verifyProfile(root, url, ids);
      }
    }
    return false;
  } finally {
    await app.close();
    db.close();
    rmSync(root, { force: true, recursive: true });
  }
}

if (!process.argv.includes('--live')) console.log('Pass --live to use the installed Codex login with a synthetic library.');
else pilot().then(ok => { if (!ok) process.exitCode = 1; }).catch(() => {
  console.error('Pilot failed. Check the server CLI status.');
  process.exitCode = 1;
});
