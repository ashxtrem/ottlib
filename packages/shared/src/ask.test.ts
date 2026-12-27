import { expect, it } from 'vitest';
import { askEventSchema, askMemoryUpdateSchema, askSettingsSchema, askStartSchema } from './ask.js';

const id = 'f4531855-5e2f-4272-92e9-45a3160c0425';
const request = { requestId: id, text: ' One mystery ', scopes: ['library'], unwatched: true, private: false };

it('trims drafts and rejects identities, empty scopes and over-limit input', () => {
  expect(askStartSchema.parse(request).text).toBe('One mystery');
  for (const patch of [{ text: '  ' }, { profileId: 1 }, { executable: 'somewhere' }, { text: 'x'.repeat(1001) },
    { scopes: [] }, { scopes: ['library', 'library'] }, { excludedKeys: Array(2001).fill('m:1') },
    { reference: { pickId: '1' } }, { conversationId: '2' }]) {
    expect(askStartSchema.safeParse({ ...request, ...patch }).success).toBe(false);
  }
});

it('does not accept server commands, credentials or extra memory fields', () => {
  const settings = { revision: 1, provider: 'codex', enabled: true, model: null, effort: null,
    fallback: false, libraryLimit: 10, discoverLimit: 5, allowedProfileIds: [1] };
  expect(askSettingsSchema.parse(settings)).toEqual(settings);
  for (const extra of [{ apiKey: 'x' }, { command: 'x' }, { provider: 'custom' }, { libraryLimit: 999 }]) {
    expect(askSettingsSchema.safeParse({ ...settings, ...extra }).success).toBe(false);
  }
  const memory = { revision: 1, likes: [], avoids: [], preferences: [] };
  expect(askMemoryUpdateSchema.safeParse({ ...memory, markdown: '# replacement' }).success).toBe(false);
  expect(askMemoryUpdateSchema.safeParse({ ...memory, likes: ['one\ntwo'] }).success).toBe(false);
});

it('versioned events reject unexpected execution, diagnostic and terminal fields', () => {
  const finished = { runId: id, v: 1, seq: 2, kind: 'finished', outcome: 'complete', libraryCount: 1, discoverCount: 0, retryable: false };
  for (const outcome of ['complete', 'partial', 'cancelled', 'failed']) {
    expect(askEventSchema.safeParse({ ...finished, outcome }).success).toBe(true);
  }
  for (const patch of [{ outcome: 'unknown' }, { seq: 0 }, { v: 2 }, { stderr: 'error' }, { command: 'open' }]) {
    expect(askEventSchema.safeParse({ ...finished, ...patch }).success).toBe(false);
  }
});
