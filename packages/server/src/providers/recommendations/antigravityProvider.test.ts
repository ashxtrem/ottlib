import { describe, expect, it } from 'vitest';
import { AntigravityProvider } from './antigravityProvider.js';
import { createRecommendationProviders } from './providers.js';
import { ProviderError } from './RecommendationProvider.js';
import { collect, fakeCli, input, signal } from './fakeCli.js';
import type { JsonObject } from './cliSupport.js';

const command = (name: string, data: JsonObject) => ({ status: 'SUCCESS', command: { name, data } });
const quota = (bucket: JsonObject) => command('usage', { groups: [{ buckets: [bucket] }] });
const models = command('model', {
  current_model: 'gemini-one',
  models: [
    { name: 'One', slug: 'gemini-one', supported_efforts: ['medium'], default_effort: 'medium' },
    { name: 'Two', slug: 'gemini-two-high' },
    { name: 'Custom', slug: 'other', custom: true }
  ]
});
const conversation_id = 'fresh';
const step = (step_type: string, text_delta: string, state = 'ACTIVE') => ({
  event: 'step_update', step_update: { conversation_id, step_type, text_delta, state }
});
const result = { conversation_id, status: 'SUCCESS', num_turns: 1, response: 'duplicate' };
const first = step('agent_response', 'one');
const isolation = { persistsSession: false, usesMemory: false, hooksEnabled: false, includedGoogleAccount: true };

function mock(options: {
  login?: boolean; version?: string; includedOnly?: boolean; quota?: JsonObject;
  models?: JsonObject; init?: JsonObject; output?: JsonObject[]; proof?: Partial<typeof isolation>;
} = {}) {
  const { runtime, calls } = fakeCli(options.version ?? '1.6.4', function* (call) {
    switch (call.args[0]) {
      case 'login':
        if (options.login === false) throw new ProviderError('provider_failed');
        return;
      case 'usage': yield options.quota ?? quota({ remaining_fraction: 0.6 }); return;
      case '-p': yield options.models ?? models; return;
    }
    yield {
      event: 'init', conversation_id,
      init: { cwd: '/empty', tools: [], permission_mode: 'request-review', model: 'gemini-one', ...options.init }
    };
    yield* options.output ?? [
      step('user_input', 'ignored', 'DONE'), first, step('agent_response', 'two', 'DONE'),
      step('checkpoint', 'ignored', 'DONE'), { event: 'result', result }, first
    ];
  }, options.includedOnly ?? true);
  const verify = async () => ({ ...isolation, ...options.proof });
  return { calls, runtime, provider: new AntigravityProvider(runtime, verify) };
}

describe('Antigravity headless', () => {
  it('registers all three adapters without probing on startup and tolerates missing agy', async () => {
    expect(createRecommendationProviders().map(p => p.id)).toEqual(['codex', 'claude', 'antigravity']);
    const { runtime, provider, calls } = mock();
    runtime.discover = async () => { throw new ProviderError('not_installed'); };
    expect(await provider.probe(signal)).toEqual({ id: 'antigravity', state: 'not_installed', version: null, models: [] });
    expect(calls).toEqual([]);
  });

  it('checks only the native version when the installed protocol cannot prove isolation', async () => {
    const { runtime, calls } = mock();
    const provider = new AntigravityProvider(runtime);
    expect((await provider.probe(signal)).state).toBe('unsupported_version');
    await expect(collect(provider.stream(input, signal))).rejects.toThrow('unsupported_version');
    expect(calls.map(c => c.args)).toEqual([['--version'], ['--version']]);
    expect(calls.flatMap(c => c.messages)).toEqual([]);
    expect(calls.every(c => c.closed)).toBe(true);
  });

  it('uses the standalone model report and a prompt-free init check without inferring effort from names', async () => {
    const { provider, calls } = mock();
    expect(await provider.probe(signal)).toEqual({
      id: 'antigravity', version: '1.6.4', state: 'ready', models: [
        { id: 'gemini-one', name: 'One', isDefault: true, efforts: ['medium'], defaultEffort: 'medium' },
        { id: 'gemini-two-high', name: 'Two', isDefault: false, efforts: [], defaultEffort: null }
      ]
    });
    expect(calls[1].args).toEqual(['login', '--status', '--no-browser']);
    expect(calls[2].args).toEqual(['usage', '--json']);
    expect(calls[3].args.slice(0, 4)).toEqual(['-p', '/model', '--output-format', 'json']);
    expect(calls[3].args).not.toContain('--input-format');
    expect(calls.flatMap(c => c.messages)).toEqual([]);
    expect(calls.every(c => c.closed)).toBe(true);
  });

  it('closes the one-turn process on Stop', async () => {
    const { calls, provider } = mock();
    const stop = new AbortController();
    const turn = provider.stream(input, stop.signal);
    expect((await turn.next()).value).toBe('one');
    stop.abort();
    await expect(turn.next()).rejects.toThrow('cancelled');
    expect(calls.at(-1)).toMatchObject({ closed: true, ended: true });
  });

  it('emits one user event over stdin, closes input and consumes only incremental agent_response text', async () => {
    const { calls, provider } = mock();
    const run = provider.stream({ ...input, model: 'gemini-one', effort: 'medium' }, signal);
    expect(await run.next()).toEqual({ value: 'one', done: false });
    const call = calls.at(-1)!;
    expect(call.args).toEqual(expect.arrayContaining([
      '--input-format', 'stream-json', '--output-format', '--disable-slash-commands', '--sandbox',
      '--model', 'gemini-one', '--effort', 'medium'
    ]));
    expect(call.args.join(' ')).not.toMatch(/private|--continue|--conversation|--dangerously-skip/);
    expect(JSON.parse(call.args[call.args.indexOf('--settings') + 1])).toMatchObject({
      useG1Credits: false, modelProvider: '', sharedServer: 'off'
    });
    expect(call.messages).toEqual([{ event: 'user', message: { content: input.prompt } }]);
    expect(call.ended).toBe(true);
    expect(call.closed).toBe(false);
    expect(await collect(run)).toEqual(['two']);
    expect(calls.every(c => c.closed)).toBe(true);
  });

  it.each([
    { version: '0.1.1' }, { includedOnly: false }, { login: false }, { quota: quota({ disabled: true }) },
    { quota: quota({ remaining_fraction: 0 }) }, { quota: quota({ remaining_amount: 100 }) },
    { models: command('model', { models: [] }) }, { init: { tools: ['run_command'] } },
    { init: { permission_mode: 'always-proceed' } }, { init: { model: 'other' } }, { init: { cwd: undefined } },
    { proof: { usesMemory: true } }, { proof: { persistsSession: true } }, { proof: { hooksEnabled: true } },
    { proof: { includedGoogleAccount: false } }, { proof: { persistsSession: undefined } },
    { quota: quota({ remaining_fraction: 2 }) }
  ])('blocks unknown or unsafe environments before sending a user event (%#)', async opts => {
    const { calls, provider } = mock(opts);
    expect((await provider.probe(signal)).state).not.toBe('ready');
    await expect(collect(provider.stream(input, signal))).rejects.toThrow();
    expect(calls.flatMap(c => c.messages)).toEqual([]);
    expect(calls.every(c => c.closed)).toBe(true);
  });

  it.each([
    { output: [first] }, { output: [step('tool', 'unsafe')] },
    { output: [{ event: 'model_rerouted' }] }, { output: [{ event: 'account_updated' }] },
    { output: [first, { event: 'result', result: { ...result, model: 'another' } }] },
    { output: [first, { event: 'result', result: { ...result, num_turns: 2 } }] },
    { output: [first, { event: 'result', result: { ...result, status: 'ERROR', error: 'secret' } }] },
    { output: [first, { event: 'result', result: { ...result, conversation_id: 'foreign' } }] }
  ])('refuses incomplete or foreign turns, failed results and tool events (%#)', async opts => {
    const { calls, provider } = mock(opts);
    await expect(collect(provider.stream(input, signal))).rejects.toThrow(/^(safety_blocked|protocol_error|provider_failed)$/);
    expect(calls.every(c => c.closed)).toBe(true);
  });
});
