import type { AskModel } from '@ottlib/shared/ask';
import { cliBounds } from '../../config/askCli.js';
import type { CliChannel } from './cliProcess.js';
import { jsonObject, label, modelId, object, type JsonObject } from './cliSupport.js';
import { ProviderError } from './RecommendationProvider.js';

// Apply these only to this invocation. Never edit settings.json or clear the owner's CLI history.
const settings = JSON.stringify({
  useG1Credits: false, modelProvider: '', sharedServer: 'off', showThinking: false,
  statusLine: { enabled: false }, title: { enabled: false },
  permissions: { deny: ['command(*)', 'read_file(*)', 'write_file(*)', 'read_url(*)', 'mcp(*)'] }
});

export const reportArgs = ['-p', '/model', '--output-format', 'json', '--settings', settings];

export function antigravityArgs(model: string, effort: string | null): string[] {
  return [
    '--input-format', 'stream-json', '--output-format', 'stream-json', '--disable-slash-commands',
    '--sandbox', '--settings', settings, '--print-timeout', Math.ceil(cliBounds.runMs / 1000) + 's', '--model', model,
    ...(effort ? ['--effort', effort] : [])
  ];
}

function report(text: string, command: string): JsonObject {
  const packet = jsonObject(text);
  if (packet.status !== 'SUCCESS' || packet.error || (packet.num_turns ?? 0) !== 0) throw new ProviderError('unavailable');
  const data = object(packet.command);
  if (data.name !== command) throw new ProviderError('unsupported_version');
  return object(data.data);
}

/** Quota is an additional check. The report by itself does not establish account type. */
export function verifyAntigravityUsage(text: string): void {
  const usage = report(text, 'usage');
  if (!Array.isArray(usage.groups) || !usage.groups.length) throw new ProviderError('usage_unverified');
  for (const group of usage.groups) {
    const { buckets } = object(group);
    if (!Array.isArray(buckets) || !buckets.length) throw new ProviderError('usage_unverified');
    for (const raw of buckets) {
      const bucket = object(raw);
      if (bucket.disabled === true || bucket.remaining_fraction === 0) throw new ProviderError('limited');
      const remaining = bucket.remaining_fraction;
      if (typeof remaining !== 'number' || !Number.isFinite(remaining) || remaining <= 0 || remaining > 1) {
        throw new ProviderError('usage_unverified');
      }
    }
  }
}

/** Only use explicitly reported slugs. Do not derive effort levels from a model name. */
export function antigravityModels(text: string): AskModel[] {
  const data = report(text, 'model');
  if (!Array.isArray(data.models) || !data.models.length || data.models.length > 128) {
    throw new ProviderError('unsupported_version');
  }
  const available = new Map<string, AskModel>();
  for (const item of data.models) {
    const row = object(item);
    if (row.custom || row.hidden || row.disabled) continue;
    const id = modelId(row.slug ?? row.id);
    if (!id.startsWith('gemini-')) continue;
    const efforts = Array.isArray(row.supported_efforts) ? row.supported_efforts.map(modelId) : [];
    const preferred = row.default_effort;
    available.set(id, {
      id, name: label(row.name ?? row.label ?? id), efforts,
      defaultEffort: typeof preferred === 'string' && efforts.includes(preferred) ? preferred : null,
      isDefault: row.selected === true || row.is_default === true || id === data.current_model
    });
  }
  const models = [...available.values()];
  if (models.filter(m => m.isDefault).length !== 1) throw new ProviderError('unsupported_version');
  return models;
}

async function read(channel: CliChannel): Promise<JsonObject> {
  const line = await channel.lines.next();
  if (line.done) throw new ProviderError('protocol_error');
  return jsonObject(line.value);
}

/** A version-specific reader must verify the effective settings in this very process.
 * The 1.5/1.6 init schema exposes only cwd, model, agent, permission mode and tools.
 * Do not infer the rest from command-line flags, quota or an operator confirmation. */
export type AntigravitySafetyProbe = (channel: CliChannel, init: JsonObject) => Promise<{
  persistsSession: boolean;
  usesMemory: boolean;
  hooksEnabled: boolean;
  includedGoogleAccount: boolean;
}>;

export async function initializeAntigravity(channel: CliChannel, model: string, verify: AntigravitySafetyProbe): Promise<string> {
  const packet = await read(channel);
  if (packet.event !== 'init') throw new ProviderError('unsupported_version');
  const init = object(packet.init);
  if (init.permission_mode !== 'request-review' || !Array.isArray(init.tools) || init.tools.length ||
      init.agent || init.cwd !== channel.cwd || init.model !== model) throw new ProviderError('safety_blocked');
  const proof = await verify(channel, init);
  if (proof.includedGoogleAccount !== true) throw new ProviderError('usage_unverified');
  if (proof.persistsSession !== false || proof.usesMemory !== false || proof.hooksEnabled !== false) {
    throw new ProviderError('safety_blocked');
  }
  return label(packet.conversation_id);
}

export async function* antigravityAnswer(channel: CliChannel, id: string, model: string, prompt: string) {
  channel.write(JSON.stringify({ event: 'user', message: { content: prompt } }) + '\n');
  // End the input after the one complete event. An agy stream otherwise accepts further turns.
  channel.end();
  let received = false;
  for (;;) {
    const packet = await read(channel);
    if (packet.event === 'result') {
      const result = object(packet.result);
      if (result.model != null && result.model !== model) throw new ProviderError('safety_blocked');
      if (result.conversation_id !== id || result.num_turns !== 1) throw new ProviderError('protocol_error');
      if (result.status !== 'SUCCESS' || result.error) throw new ProviderError('provider_failed');
      if (!received) throw new ProviderError('protocol_error');
      return; // result.response is a duplicate of the streamed text.
    }
    if (packet.event !== 'step_update') throw new ProviderError('safety_blocked');
    const step = object(packet.step_update);
    if (step.conversation_id !== id) throw new ProviderError('protocol_error');
    if ((step.model != null && step.model !== model) || step.tool_name || step.tool_info) throw new ProviderError('safety_blocked');
    if (step.step_type === 'user_input' || step.step_type === 'checkpoint') continue;
    if (step.step_type !== 'agent_response') throw new ProviderError('safety_blocked');
    if (step.state !== 'ACTIVE' && step.state !== 'DONE') throw new ProviderError('protocol_error');
    if (step.text_delta == null) continue;
    if (typeof step.text_delta !== 'string') throw new ProviderError('protocol_error');
    if (step.text_delta) { received = true; yield step.text_delta; }
  }
}
