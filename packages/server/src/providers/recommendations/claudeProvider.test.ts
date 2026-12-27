import { describe, expect, it } from 'vitest';
import { ClaudeProvider } from './claudeProvider.js';
import { collect, fakeCli, input, signal } from './fakeCli.js';
import type { JsonObject } from './cliSupport.js';

const account = { apiProvider: 'firstParty', subscriptionType: 'pro', tokenSource: 'claude.ai', email: 'hidden@example.invalid' };
const status = { ...account, loggedIn: true, authMethod: 'claude.ai' };
const models = [
  { value: 'default', displayName: 'Default', resolvedModel: 'claude-one', supportedEffortLevels: ['low', 'high'] },
  { value: 'opus', displayName: 'Same model', resolvedModel: 'claude-one' },
  { value: 'haiku', displayName: 'Smaller', resolvedModel: 'claude-two', supportsEffort: false }
];
const reply = (request_id: string, response: JsonObject) => ({
  type: 'control_response', response: { request_id, subtype: 'success', response }
});
const session_id = 'isolated';
const block = (type: string, index: number, fields: JsonObject) => ({
  type: 'stream_event', session_id, event: { type, index, ...fields }
});
const open = block('content_block_start', 1, { content_block: { type: 'text' } });
const fragment = (text: string) => block('content_block_delta', 1, { delta: { type: 'text_delta', text } });
const done = { type: 'result', session_id, subtype: 'success', is_error: false, result: 'duplicate' };

function mock(options: {
  status?: JsonObject; account?: JsonObject; includedOnly?: boolean; tools?: string[];
  mcp?: unknown[]; output?: JsonObject[]; models?: JsonObject[]; version?: string;
  init?: JsonObject; context?: JsonObject; session?: JsonObject; inferenceAccount?: JsonObject;
} = {}) {
  const { calls, runtime } = fakeCli(options.version ?? '2.1.299', function* (call) {
    if (call.args[0] === 'auth') { yield options.status ?? status; return; }
    yield { type: 'system', subtype: 'ui_invalidate' };
    yield reply('initialize', {
      claude_code_version: '2.1.299', current_permission_mode: 'dontAsk', fast_mode_state: 'off',
      account: (call.args.includes('--model') ? options.inferenceAccount : undefined) ?? options.account ?? account,
      models: options.models ?? models, ...options.init
    });
    yield reply('mcp_status', { mcpServers: options.mcp ?? [] });
    yield reply('get_context_usage', {
      model: 'claude-one', agents: [], memoryFiles: [], mcpTools: [], systemTools: [], ...options.context
    });
    yield {
      type: 'system', subtype: 'init', session_id, model: 'claude-one', tools: options.tools ?? [], mcp_servers: [],
      ...options.session
    };
    yield* options.output ?? [
      block('content_block_start', 0, { content_block: { type: 'thinking' } }),
      block('content_block_delta', 0, { delta: { type: 'thinking_delta', text: 'ignored' } }),
      open, fragment('first'), fragment('second'), block('content_block_stop', 1, {}),
      { type: 'assistant', session_id, message: { content: [{ type: 'text', text: 'duplicate' }] } }, done
    ];
  }, options.includedOnly ?? true);
  return { provider: new ClaudeProvider(runtime), calls };
}

describe('Claude SDK control and stream-json', () => {
  it('discovers resolved choices, deduplicates aliases and probes without any user event', async () => {
    const { calls, provider } = mock();
    expect(await provider.probe(signal)).toEqual({
      state: 'ready', id: 'claude', version: '2.1.299', models: [
        { id: 'claude-one', name: 'Default', isDefault: true, efforts: ['low', 'high'], defaultEffort: null },
        { id: 'claude-two', name: 'Smaller', isDefault: false, efforts: [], defaultEffort: null }
      ]
    });
    expect(calls[1].args).toEqual(['auth', 'status', '--json']);
    expect(calls[2].messages.map(m => m.type)).toEqual(['control_request', 'control_request', 'control_request']);
    expect(calls[2].messages.at(-1)).toMatchObject({ request: { subtype: 'get_context_usage', detail: 'summary' } });
    expect(calls.every(c => c.closed)).toBe(true);
  });

  it('can offer the CLI default without guessing unresolved model aliases', async () => {
    const { provider } = mock({ models: [{ value: 'default', displayName: 'CLI default' }, { value: 'other' }] });
    expect((await provider.probe(signal)).models).toEqual([
      { id: 'default', name: 'CLI default', isDefault: true, efforts: [], defaultEffort: null }
    ]);
  });

  it('recognizes a first-party subscription displayed by its full plan name', async () => {
    const { provider } = mock({ account: { ...account, subscriptionType: 'Claude Pro' } });
    expect((await provider.probe(signal)).state).toBe('ready');
  });

  it('interrupts the running session without reading another delta after Stop', async () => {
    const { provider, calls } = mock();
    const stop = new AbortController();
    const turn = provider.stream(input, stop.signal);
    expect((await turn.next()).value).toBe('first');
    stop.abort();
    await expect(turn.next()).rejects.toThrow('cancelled');
    expect(calls.at(-1)).toMatchObject({ closed: true, interrupt: { request: { subtype: 'interrupt' } } });
  });

  it('sends user text only after an isolated session has confirmed its subscription and MCP state', async () => {
    const { calls, provider } = mock();
    const run = provider.stream({ ...input, model: 'claude-one', effort: 'low' }, signal);
    expect(await run.next()).toEqual({ value: 'first', done: false });
    const call = calls.at(-1)!;
    expect(call.closed).toBe(false);
    expect(call.args).toEqual(expect.arrayContaining([
      '-p', '--verbose', '--restricted', '--safe-mode', '--tools', '', '--disallowedTools', 'mcp__*',
      '--strict-mcp-config', '--disable-slash-commands', '--no-session-persistence', '--include-partial-messages',
      '--input-format', 'stream-json', '--output-format', '--model', 'claude-one', '--effort', 'low'
    ]));
    expect(call.args.join(' ')).not.toContain('private');
    expect(call.messages).toMatchObject([
      { request: { subtype: 'initialize' } }, { request: { subtype: 'mcp_status' } },
      { request: { subtype: 'get_context_usage', detail: 'summary' } },
      { type: 'user', message: { role: 'user', content: input.prompt } }
    ]);
    expect(call.interrupt).toMatchObject({ request: { subtype: 'interrupt' } });
    expect(await collect(run)).toEqual(['second']);
    expect(call.interrupt).toBeUndefined();
    expect(calls.every(c => c.closed)).toBe(true);
  });

  it.each([
    { includedOnly: false }, { status: { ...status, authMethod: 'api_key' } },
    { status: { ...status, loggedIn: false } }, { status: { ...status, subscriptionType: 'team' } },
    { account: { ...account, apiProvider: 'bedrock' } }, { mcp: [{ name: 'local' }] },
    { account: { ...account, apiKeySource: 'apiKeyHelper' } }, { version: '2.1.160' },
    { account: { ...account, email: undefined } }, { account: { ...account, extraUsageEnabled: true } },
    { init: { fast_mode_state: 'cooldown' } }, { init: { hooks_applied: true } }, { init: { tools: ['Bash'] } },
    { context: { systemTools: undefined } }, { context: { systemTools: [{ name: 'Read' }] } },
    { context: { model: 'another' } }, { context: { agents: [{}] } }, { context: { memoryFiles: [{}] } },
    { context: { mcpTools: [{}] } }, { context: { deferredBuiltinTools: [{}] } }, { context: { mcpInstructions: [{}] } },
    { context: { skills: { includedSkills: 1 } } }, { context: { slashCommands: { includedCommands: 1 } } }
  ])('blocks ambiguous billing, unsafe tools or incompatible versions before sending the prompt (%#)', async options => {
    const { provider, calls } = mock(options);
    expect((await provider.probe(signal)).state).not.toBe('ready');
    await expect(collect(provider.stream(input, signal))).rejects.toThrow();
    expect(calls.flatMap(c => c.messages).some(m => m.type === 'user')).toBe(false);
    expect(calls.every(c => c.closed)).toBe(true);
  });

  it('rechecks identity in the actual inference process before sharing data', async () => {
    const { calls, provider } = mock({ inferenceAccount: { ...account, email: 'different@example.invalid' } });
    await expect(collect(provider.stream(input, signal))).rejects.toThrow('safety_blocked');
    expect(calls.flatMap(c => c.messages).some(m => m.type === 'user')).toBe(false);
    expect(JSON.stringify(calls)).not.toContain(account.email);
  });

  it.each([
    { tools: ['Bash'] },
    { session: { model: 'claude-two' } }, { session: { apiKeySource: 'user' } },
    { output: [{ type: 'system', subtype: 'model_fallback', session_id }] },
    { output: [{ type: 'auth_status', session_id }] },
    { output: [block('message_start', 0, { message: { model: 'claude-two' } })] },
    { output: [open, fragment('partial'), { ...done, modelUsage: { 'claude-two': {} } }] },
    { output: [{ type: 'control_request' }] },
    { output: [block('content_block_start', 0, { content_block: { type: 'tool_use' } })] },
    { output: [open, fragment('partial'), { ...done, is_error: true, result: 'private diagnostics' }] },
    { output: [{ type: 'rate_limit_event', rate_limit_info: { status: 'rejected' } }] },
    { output: [open, fragment('partial')] }
  ])('rejects unsafe or incomplete streams and always closes (%#)', async options => {
    const { calls, provider } = mock(options);
    await expect(collect(provider.stream(input, signal))).rejects.toThrow(/^(safety_blocked|limited|protocol_error|provider_failed)$/);
    expect(calls.every(c => c.closed)).toBe(true);
  });
});
