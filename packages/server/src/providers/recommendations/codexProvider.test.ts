import { describe, expect, it } from 'vitest';
import { CodexProvider } from './codexProvider.js';
import { verifyThread } from './codexConfig.js';
import { verifyLimits } from './codexProtocol.js';
import { collect, fakeCli, input, signal, type Invocation } from './fakeCli.js';
import { chooseModel, object, type JsonObject } from './cliSupport.js';

const account = { type: 'chatgpt', planType: 'plus', email: 'never-shared@example.invalid' };
const credits = { hasCredits: false, unlimited: false, balance: '0' };
const limit = { planType: 'plus', credits, primary: { usedPercent: 42 } };
const limits = { ordinaryUsageAllowed: true, rateLimits: limit };
const page = {
  id: 'public', model: 'wire', displayName: 'Visible', inputModalities: ['text'], isDefault: true,
  supportedReasoningEfforts: [{ reasoningEffort: 'low' }], defaultReasoningEffort: 'low'
};
const thread = {
  thread: { id: 'thread', ephemeral: true }, model: 'wire', modelProvider: 'openai', instructionSources: [],
  approvalPolicy: 'never', sandbox: { type: 'readOnly', networkAccess: false }
};
const ids = { threadId: 'thread', turnId: 'turn' };
const event = (method: string, fields: JsonObject) => ({ method, params: { ...ids, ...fields } });
const start = event('item/started', { item: { type: 'agentMessage', id: 'message', phase: 'final_answer' } });
const delta = (value: string) => event('item/agentMessage/delta', { itemId: 'message', delta: value });
const done = event('turn/completed', { turn: { id: 'turn', status: 'completed' } });

function config(args: string[]) {
  const config: JsonObject = {};
  for (const [index, arg] of args.entries()) {
    if (arg !== '-c') continue;
    const [key, value] = args[index + 1].split('=');
    if (key === 'skills.config') continue;
    const parts = key.split('.');
    let node = config;
    for (const part of parts.slice(0, -1)) node = object(node[part] ??= {});
    node[parts.at(-1)!] = JSON.parse(value);
  }
  return config;
}

type Fixture = {
  account?: JsonObject | null;
  version?: string;
  limits?: JsonObject;
  inherited?: boolean;
  config?: JsonObject;
  thread?: JsonObject;
  output?: Iterable<JsonObject | string>;
  early?: JsonObject[];
};

function mock(opts: Fixture = {}) {
  function* script(call: Invocation) {
    const reply = (result: JsonObject) => ({ result, id: call.messages.at(-1)!.id });
    yield reply({});
    const overrides = config(call.args);
    const inherited = opts.inherited && !overrides.mcp_servers ? { mcp_servers: { sample: {} } } : {};
    yield reply({ config: { ...overrides, ...inherited, ...opts.config } });
    const enabled = !call.args.some(arg => arg.includes('name="local",enabled=false'));
    const skills = opts.inherited ? [{ name: 'local', enabled }] : [];
    yield reply({ data: [{ skills, errors: [] }] });
    yield { method: 'account/updated', params: { authMode: 'chatgpt' } };
    yield reply({ account: opts.account === undefined ? account : opts.account });
    yield reply(opts.limits ?? limits);
    yield reply({ data: [{ ...page, hidden: true, id: 'private' }], nextCursor: 'second' });
    yield reply({ data: [page], nextCursor: null });
    yield reply(opts.thread ?? thread);
    const turn = reply({ turn: { id: 'turn' } });
    if (opts.early) yield* opts.early;
    yield turn;
    yield* opts.output ?? [start, delta('result'), done];
  }
  const { runtime, calls } = fakeCli('codex-cli ' + (opts.version ?? '0.177.4'), script);
  return { provider: new CodexProvider(runtime), calls };
}

describe('Codex discovery and subscription policy', () => {
  it('does not pick an arbitrary first model for Auto or send an unbounded prompt', () => {
    const model = { id: 'available', name: 'Available', isDefault: false, efforts: [], defaultEffort: null };
    expect(() => chooseModel([model], input)).toThrow('protocol_error');
    expect(() => chooseModel([], { ...input, model: 'available' })).toThrow('protocol_error');
    expect(() => chooseModel([model, model], { ...input, model: 'available' })).toThrow('protocol_error');
    expect(() => chooseModel([model], { ...input, prompt: 'x'.repeat(131073) })).toThrow('protocol_error');
  });
  it('disables inherited servers and local skills before inspecting paginated models without creating a thread', async () => {
    const { provider, calls } = mock({ inherited: true });
    expect(await provider.probe(signal)).toEqual({
      id: 'codex', state: 'ready', version: '0.177.4',
      models: [{ name: 'Visible', id: 'public', isDefault: true, efforts: ['low'], defaultEffort: 'low' }]
    });
    expect(calls).toHaveLength(3);
    expect(calls.every(c => c.closed)).toBe(true);
    const first = calls[1];
    expect(first.messages.map(p => p.method)).toEqual(['initialize', 'initialized', 'config/read', 'skills/list']);
    const actual = calls[2];
    expect(actual.args).toEqual(expect.arrayContaining([
      'app-server', 'stdio://', 'features.shell_tool=false', 'web_search="disabled"', 'features.hooks=false',
      'features.plugins=false', 'features.multi_agent=false', 'features.computer_use=false', 'project_doc_max_bytes=0',
      'mcp_servers.sample.enabled=false', 'skills.config=[{name="local",enabled=false}]', 'skills.include_instructions=false',
      'memories.use_memories=false', 'memories.generate_memories=false', 'history.persistence="none"'
    ]));
    expect(actual.messages.at(-1)).toMatchObject({ method: 'model/list', params: { cursor: 'second', includeHidden: false } });
    expect(JSON.stringify(calls)).not.toContain(input.prompt);
    expect(JSON.stringify(calls)).not.toContain('thread/start');
  });

  it.each<[Fixture, string]>([
    [{ account: null }, 'needs_login'],
    [{ account: { type: 'apiKey' } }, 'usage_unverified'],
    [{ account: { type: 'chatgpt', planType: 'unknown' } }, 'usage_unverified'],
    [{ limits: { ...limits, ordinaryUsageAllowed: false } }, 'limited'],
    [{ limits: { rateLimits: limit } }, 'usage_unverified'],
    [{ limits: { ...limits, rateLimits: { ...limit, credits: null } } }, 'usage_unverified'],
    [{ limits: { ...limits, rateLimits: { ...limit, credits: { ...credits, hasCredits: true } } } }, 'usage_unverified'],
    [{ limits: { ...limits, rateLimits: { ...limit, secondary: { usedPercent: 100 } } } }, 'limited'],
    [{ config: { openai_base_url: 'https://api.invalid' } }, 'usage_unverified'],
    [{ config: { service_tier: 'priority' } }, 'usage_unverified'],
    [{ config: { otel: { log_user_prompt: true } } }, 'unavailable'],
    [{ config: { sandbox_mode: 'workspace-write' } }, 'unavailable'],
    [{ config: { mcp_servers: { inherited: { enabled: true } } } }, 'unavailable'],
    [{ config: { mcp_servers: { 'bad.key': {} } } }, 'unavailable'],
    [{ config: { web_search: 'live' } }, 'unavailable'],
    [{ version: '1.7.0' }, 'unsupported_version'],
    [{ version: '0.177.4-nightly' }, 'unsupported_version']
  ])('blocks an unsafe probe and rechecks it before a prompt (%#)', async (opts, expected) => {
    const { provider, calls } = mock(opts);
    expect(await provider.probe(signal)).toMatchObject({ state: expected, models: [] });
    await expect(collect(provider.stream(input, signal))).rejects.toThrow();
    expect(calls.every(c => c.closed)).toBe(true);
    expect(JSON.stringify(calls)).not.toContain('thread/start');
  });

  it('requires explicit evidence of no usable credits, even when ordinary usage is allowed', () => {
    const verify = (credits: unknown) => verifyLimits({ ...limits, rateLimits: { ...limit, credits } });
    for (const balance of [null, undefined, 0, '0.00']) expect(() => verify({ ...credits, balance })).not.toThrow();
    for (const balance of ['10', 'unknown', [0], false]) {
      expect(() => verify({ ...credits, balance })).toThrow('usage_unverified');
    }
    expect(() => verify(null)).toThrow('usage_unverified');
    expect(() => verify(undefined)).toThrow('usage_unverified');
    expect(() => verify({ ...credits, unlimited: true })).toThrow('usage_unverified');
    expect(() => verify({ hasCredits: false })).toThrow('usage_unverified');
  });
});

describe('Codex single-turn stream', () => {
  it('delivers early deltas, filters unrelated commentary and uses the selected wire model exactly once', async () => {
    const early = [
      event('item/started', { item: { type: 'agentMessage', id: 'comment', phase: 'commentary' } }),
      event('item/agentMessage/delta', { itemId: 'comment', delta: 'thinking' }),
      start, event('item/agentMessage/delta', { threadId: 'foreign', itemId: 'message', delta: 'foreign' }),
      event('item/agentMessage/delta', { turnId: 'other', itemId: 'message', delta: 'stale' }),
      delta('one')
    ];
    let reachedEnd = false;
    function* remaining() {
      yield delta('two');
      yield event('item/completed', { item: { type: 'agentMessage', id: 'message', text: 'onetwo' } });
      reachedEnd = true;
      yield done;
    }
    const { provider, calls } = mock({ early, output: remaining() });
    const run = provider.stream({ ...input, model: 'public', effort: 'low' }, signal);
    expect(await run.next()).toEqual({ value: 'one', done: false });
    expect(reachedEnd).toBe(false);
    const call = calls.at(-1)!;
    expect(call.closed).toBe(false);
    expect(call.interrupt).toMatchObject({ method: 'turn/interrupt', params: ids });
    expect(call.args.join(' ')).not.toContain('private');
    expect(call.messages.at(-2)).toMatchObject({
      method: 'thread/start', params: {
        model: 'wire', ephemeral: true, cwd: '/empty', dynamicTools: [], sandbox: 'read-only',
        approvalPolicy: 'never', environments: [], allowProviderModelFallback: false
      }
    });
    expect(call.messages.at(-1)).toMatchObject({
      method: 'turn/start', params: { effort: 'low', input: [{ type: 'text', text: input.prompt }] }
    });
    expect(await collect(run)).toEqual(['two']);
    expect(reachedEnd).toBe(true);
    expect(call.closed).toBe(true);
    expect(call.interrupt).toBeUndefined();
  });

  it('interrupts exactly the active turn on stop', async () => {
    const { provider, calls } = mock();
    const controller = new AbortController();
    const run = provider.stream(input, controller.signal);
    await run.next();
    controller.abort();
    await expect(run.next()).rejects.toThrow('cancelled');
    expect(calls.at(-1)).toMatchObject({ closed: true, interrupt: { method: 'turn/interrupt', params: ids } });
  });

  it.each([{ model: 'gone' }, { effort: 'unsupported' }])('does not send an unknown model or effort', async alternative => {
    const { provider, calls } = mock();
    await expect(collect(provider.stream({ ...input, ...alternative }, signal))).rejects.toThrow('model_unavailable');
    expect(JSON.stringify(calls)).not.toContain('thread/start');
  });

  it('does not send a prompt or request a fallback if the thread selected a different model', async () => {
    const { provider, calls } = mock({ thread: { ...thread, model: 'alternate' } });
    await expect(collect(provider.stream(input, signal))).rejects.toThrow('safety_blocked');
    expect(calls.at(-1)!.messages.at(-1)!.method).toBe('thread/start');
  });

  it.each([
    { ephemeral: false }, { network: true }, { project: true }
  ])('requires ephemeral read-only threads with no project instructions', async opts => {
    const response = {
      ...thread, thread: { ...thread.thread, ephemeral: opts.ephemeral ?? true },
      sandbox: { ...thread.sandbox, networkAccess: !!opts.network },
      instructionSources: opts.project ? ['/project/AGENTS.md'] : []
    };
    await expect(verifyThread(response, 'wire')).rejects.toThrow('safety_blocked');
  });

  it.each<[Array<JsonObject | string>, string]>([
    [[{ method: 'account/updated' }], 'safety_blocked'],
    [[{ method: 'model/rerouted' }], 'safety_blocked'],
    [[event('turn/started', { turn: { id: 'turn', model: 'switched' } })], 'safety_blocked'],
    [[start, delta('partial'), event('turn/completed', {
      turn: { id: 'turn', model: 'switched', status: 'completed' }
    })], 'safety_blocked'],
    [[{ method: 'error', params: { error: { message: 'unknown model' } } }], 'provider_failed'],
    [[event('turn/completed', { turn: { id: 'turn', status: 'failed', error: { message: 'model retired' } } })], 'provider_failed'],
    [[{ method: 'item/commandExecution/requestApproval', id: 9 }], 'safety_blocked'],
    [[{ method: 'item/commandExecution/outputDelta' }], 'safety_blocked'],
    [[event('item/started', { item: { type: 'mcpToolCall' } })], 'safety_blocked'],
    [[event('turn/completed', { turn: { id: 'turn', status: 'failed', error: { message: 'rate limit' } } })], 'limited'],
    [[event('turn/completed', { turn: { id: 'turn', status: 'failed', error: { message: 'secret' } } })], 'provider_failed'],
    [[start, delta('partial')], 'protocol_error'],
    [['bad-json'], 'protocol_error'],
    [[done], 'protocol_error']
  ])('closes and sanitizes protocol or account failures (%#)', async (output, code) => {
    const { provider, calls } = mock({ output });
    await expect(collect(provider.stream(input, signal))).rejects.toMatchObject({ message: code });
    expect(calls.every(c => c.closed)).toBe(true);
  });
});
