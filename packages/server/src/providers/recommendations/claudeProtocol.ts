import type { AskModel } from '@ottlib/shared/ask';
import type { CliChannel } from './cliProcess.js';
import { jsonObject, label, modelId, object, type JsonObject } from './cliSupport.js';
import { ProviderError } from './RecommendationProvider.js';

const safeSettings = JSON.stringify({
  disableAllHooks: true, autoMemoryEnabled: false, enableArtifact: false, fastMode: false
});

export function claudeArgs(model?: string, effort?: string | null): string[] {
  return [
    '-p', '--verbose', '--restricted', '--safe-mode', '--tools', '', '--disallowedTools', 'mcp__*',
    '--permission-mode', 'dontAsk', '--permission-prompts', 'none', '--strict-mcp-config',
    '--mcp-config', '{"mcpServers":{}}', '--disable-slash-commands', '--setting-sources', '',
    '--settings', safeSettings, '--no-session-persistence', '--include-partial-messages', '--max-turns', '1',
    '--input-format', 'stream-json', '--output-format', 'stream-json', '--system-prompt',
    'Only recommend films and series using the supplied data. Output the requested records. Never call tools.',
    ...(model ? ['--model', model] : []), ...(effort ? ['--effort', effort] : [])
  ];
}

interface Login { email: string; plan: string }

function subscription(account: JsonObject): Login {
  // auth status uses "max" while the SDK account can describe the same plan as "Claude Max".
  const plan = typeof account.subscriptionType === 'string' ? account.subscriptionType.toLowerCase().replace(/^claude /, '') : '';
  if (account.apiProvider !== 'firstParty' || !['max', 'pro', 'ultra'].includes(plan) ||
      (account.apiKeySource != null && account.apiKeySource !== 'none') ||
      (account.tokenSource != null && account.tokenSource !== 'claude.ai') ||
      (account.authMethod != null && account.authMethod !== 'claude.ai') ||
      account.isUsingOverage || account.extraUsageEnabled ||
      typeof account.email !== 'string' || !account.email.trim()) throw new ProviderError('usage_unverified');
  return { email: account.email, plan };
}

export function verifyClaudeLogin(status: string) {
  const info = jsonObject(status);
  if (info.loggedIn !== true || (info.loginExpiresAt != null && !(Date.parse(String(info.loginExpiresAt)) > Date.now()))) {
    throw new ProviderError('needs_login');
  }
  if (info.authMethod !== 'claude.ai') throw new ProviderError('usage_unverified');
  return subscription(info);
}

function choices(data: unknown): AskModel[] {
  if (!Array.isArray(data) || !data.length || data.length > 128) throw new ProviderError('unsupported_version');
  const choices = new Map<string, AskModel>();
  for (const item of data) {
    const row = object(item);
    const isDefault = row.value === 'default';
    // Only the CLI's verified default is safe when it cannot resolve a model alias.
    if (!row.resolvedModel && !isDefault) continue;
    const id = modelId(row.resolvedModel ?? 'default');
    if (!isDefault && choices.has(id)) continue;
    const efforts = row.supportsEffort !== false && Array.isArray(row.supportedEffortLevels)
      ? row.supportedEffortLevels.map(modelId) : [];
    choices.set(id, { id, name: label(row.displayName), isDefault, efforts, defaultEffort: null });
  }
  if (![...choices.values()].some(m => m.isDefault)) throw new ProviderError('unsupported_version');
  return [...choices.values()];
}

async function nextMessage(channel: CliChannel): Promise<JsonObject> {
  const line = await channel.lines.next();
  if (line.done) throw new ProviderError('protocol_error');
  const packet = jsonObject(line.value);
  if (packet.type === 'control_request' || packet.type === 'tool_progress' || packet.parent_tool_use_id) {
    throw new ProviderError('safety_blocked');
  }
  return packet;
}

async function request(channel: CliChannel, subtype: string, options: JsonObject = {}): Promise<JsonObject> {
  channel.write(JSON.stringify({ type: 'control_request', request_id: subtype, request: { subtype, ...options } }) + '\n');
  for (;;) {
    const packet = await nextMessage(channel);
    if (packet.type === 'system' && packet.subtype === 'ui_invalidate') continue;
    if (packet.type !== 'control_response') throw new ProviderError('unsupported_version');
    const reply = object(packet.response);
    if (reply.request_id !== subtype || reply.subtype !== 'success') throw new ProviderError('unsupported_version');
    if ('pending_permission_requests' in reply && !empty(reply.pending_permission_requests)) {
      throw new ProviderError('safety_blocked');
    }
    return object(reply.response);
  }
}

const empty = (value: unknown) => Array.isArray(value) && !value.length;

/** Check actual session context before user input. Summary avoids external token-count calls. */
async function checkContext(channel: CliChannel, model: string): Promise<string> {
  const context = await request(channel, 'get_context_usage', { detail: 'summary' });
  if (!empty(context.systemTools) || !empty(context.memoryFiles) || !empty(context.mcpTools) ||
      !empty(context.agents) || (context.deferredBuiltinTools != null && !empty(context.deferredBuiltinTools)) ||
      (context.mcpInstructions != null && !empty(context.mcpInstructions)) ||
      (context.skills != null && object(context.skills).includedSkills !== 0) ||
      (context.slashCommands != null && object(context.slashCommands).includedCommands !== 0)) {
    throw new ProviderError('safety_blocked');
  }
  const effective = modelId(context.model);
  if (!effective.startsWith('claude-') || (model !== 'default' && effective !== model)) {
    throw new ProviderError('safety_blocked');
  }
  return effective;
}

/** Read the SDK initialize response behind supportedModels(), over the same hidden native process.
 * This avoids a second SDK-managed CLI, an inference prompt and a separate login. */
export async function initializeClaude(channel: CliChannel, version: string, login: Login, model?: string) {
  const init = await request(channel, 'initialize');
  if (init.claude_code_version !== version) throw new ProviderError('unsupported_version');
  const account = subscription(object(init.account));
  if (login.email !== account.email || login.plan !== account.plan ||
      init.current_permission_mode !== 'dontAsk' || init.remote_control_auto_enable || init.fast_mode_state !== 'off' ||
      init.hooks_applied || (init.tools != null && !empty(init.tools)) || (init.plugins != null && !empty(init.plugins))) {
    throw new ProviderError('safety_blocked');
  }
  const { mcpServers } = await request(channel, 'mcp_status');
  if (!empty(mcpServers)) throw new ProviderError('safety_blocked');
  const models = choices(init.models);
  const effective = await checkContext(channel, model ?? models.find(m => m.isDefault)!.id);
  return { models, effective };
}

export async function* claudeAnswer(channel: CliChannel, model: string, prompt: string): AsyncGenerator<string> {
  const message = { role: 'user', content: prompt };
  channel.write(JSON.stringify({ type: 'user', message, parent_tool_use_id: null, session_id: '' }) + '\n');
  channel.interruptWith('{"type":"control_request","request_id":"stop","request":{"subtype":"interrupt"}}\n');
  const text = new Set<number>();
  let session: string | undefined;
  let received = false;
  for (;;) {
    const packet = await nextMessage(channel);
    if (packet.type === 'system' && packet.subtype === 'ui_invalidate') continue;
    if (packet.type === 'system' && packet.subtype === 'init') {
      if (session || !empty(packet.tools) || !empty(packet.mcp_servers) || packet.model !== model ||
          (packet.permissionMode != null && packet.permissionMode !== 'dontAsk') ||
          (packet.apiKeySource != null && packet.apiKeySource !== 'none') ||
          (packet.plugins != null && !empty(packet.plugins))) throw new ProviderError('safety_blocked');
      session = label(packet.session_id);
      continue;
    }
    if (packet.type === 'auth_status' || packet.type === 'system') throw new ProviderError('safety_blocked');
    if (packet.type === 'rate_limit_event') {
      const info = object(packet.rate_limit_info);
      if (info.status === 'rejected' || info.isUsingOverage) throw new ProviderError('limited');
      continue;
    }
    if (!session || packet.session_id !== session) throw new ProviderError('protocol_error');
    if (packet.type === 'result') {
      channel.interruptWith(undefined);
      if (packet.subtype !== 'success' || packet.is_error !== false) throw new ProviderError('provider_failed');
      if ((packet.model != null && packet.model !== model) ||
          Object.keys(object(packet.modelUsage ?? {})).some(id => id !== model)) throw new ProviderError('safety_blocked');
      if (!received) throw new ProviderError('protocol_error');
      return;
    }
    if (packet.type === 'assistant') {
      const { content, model: actual } = object(packet.message);
      if ((actual != null && actual !== model) || (Array.isArray(content) && content.some(block =>
          !['text', 'thinking', 'redacted_thinking'].includes(String(object(block).type))))) {
        throw new ProviderError('safety_blocked');
      }
      continue; // Final assistant and result messages repeat streamed text.
    }
    if (packet.type !== 'stream_event') continue;
    const event = object(packet.event);
    if (event.type === 'message_start' && object(event.message).model !== model) throw new ProviderError('safety_blocked');
    if (typeof event.index !== 'number') continue;
    if (event.type === 'content_block_start') {
      const block = object(event.content_block);
      if (block.type === 'text') text.add(event.index);
      else if (block.type !== 'thinking' && block.type !== 'redacted_thinking') throw new ProviderError('safety_blocked');
    }
    if (event.type === 'content_block_stop') text.delete(event.index);
    if (event.type !== 'content_block_delta' || !text.has(event.index)) continue;
    const delta = object(event.delta);
    if (delta.type !== 'text_delta' || typeof delta.text !== 'string') throw new ProviderError('protocol_error');
    if (delta.text) { received = true; yield delta.text; }
  }
}
