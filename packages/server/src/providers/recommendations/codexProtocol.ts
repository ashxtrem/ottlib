import type { AskModel } from '@ottlib/shared/ask';
import { cliBounds } from '../../config/askCli.js';
import type { CliChannel } from './cliProcess.js';
import { jsonObject, label, modelId, object, type JsonObject } from './cliSupport.js';
import { ProviderError } from './RecommendationProvider.js';

const personalPlans = new Set(['free', 'go', 'plus', 'pro', 'prolite', 'promax']);
export interface CodexModel extends AskModel { wire: string }

export function verifyAccount(info: JsonObject): void {
  if (!info.account) throw new ProviderError('needs_login');
  const account = object(info.account);
  if (account.type !== 'chatgpt' || typeof account.planType !== 'string' || !personalPlans.has(account.planType)) {
    throw new ProviderError('usage_unverified');
  }
}

export function verifyLimits(snapshot: JsonObject): void {
  const limit = object(snapshot.rateLimits);
  if (snapshot.ordinaryUsageAllowed === false || limit.rateLimitReachedType) throw new ProviderError('limited');
  for (const window of [limit.primary, limit.secondary]) {
    if (window == null) continue;
    const used = object(window).usedPercent;
    if (typeof used !== 'number' || !Number.isFinite(used) || used < 0) throw new ProviderError('usage_unverified');
    if (used >= 100) throw new ProviderError('limited');
  }
  // A percentage is not proof of ordinary access. Never activate a reset or fallback credit bucket.
  if (snapshot.ordinaryUsageAllowed !== true ||
      (limit.planType != null && (typeof limit.planType !== 'string' || !personalPlans.has(limit.planType)))) {
    throw new ProviderError('usage_unverified');
  }
  const credits = object(limit.credits ?? {});
  if (credits.hasCredits !== false || credits.unlimited !== false ||
      (credits.balance != null && credits.balance !== 0 &&
        (typeof credits.balance !== 'string' || !/^0+(?:\.0+)?$/.test(credits.balance)))) {
    throw new ProviderError('usage_unverified');
  }
}

function rpcError(failure: unknown): ProviderError {
  const error = object(failure);
  const info = String(error.codexErrorInfo ?? '') + ' ' + String(error.message ?? '');
  if (/usage.?limit|rate.?limit|quota|429/i.test(info)) return new ProviderError('limited');
  if (/not (?:logged|signed) in|unauthori[sz]ed|authentication required|401/i.test(info)) return new ProviderError('needs_login');
  // Only a missing choice in the fresh catalogue can request a retry. RPC errors can
  // follow dispatch, and their free-form diagnostic text cannot prove retirement.
  return new ProviderError('provider_failed');
}

/** Serial JSON-RPC requests. An unsolicited *request* is a tool, approval or credential flow. Reject it. */
export class CodexProtocol {
  private nextId = 0;
  private pending: JsonObject[] = [];

  constructor(readonly channel: CliChannel) {}

  private async read(readingAccount = false): Promise<JsonObject> {
    const next = await this.channel.lines.next();
    if (next.done) throw new ProviderError('protocol_error');
    const packet = jsonObject(next.value);
    if ('method' in packet && 'id' in packet) throw new ProviderError('safety_blocked');
    if (typeof packet.method === 'string' &&
        /^(?:hook\/started|item\/(?:commandExecution|fileChange|mcpToolCall|tool)\/)/.test(packet.method)) {
      throw new ProviderError('safety_blocked');
    }
    // A fresh app-server announces the active login immediately before account/read resolves.
    // Its response is authoritative. Any subsequent switch invalidates our allowance check.
    if ((packet.method === 'account/updated' && !readingAccount) || packet.method === 'model/rerouted') {
      throw new ProviderError('safety_blocked');
    }
    if (packet.method === 'error') {
      const error = object(packet.params);
      if (!error.willRetry) throw rpcError(error.error);
    }
    return packet;
  }

  async call(method: string, params: JsonObject): Promise<JsonObject> {
    const id = ++this.nextId;
    this.channel.write(JSON.stringify({ method, params, id }) + '\n');
    for (;;) {
      const packet = await this.read(method === 'account/read');
      if ('id' in packet) {
        if (packet.id !== id) throw new ProviderError('protocol_error');
        if ('error' in packet) throw rpcError(packet.error);
        return object(packet.result);
      }
      if (method === 'turn/start') {
        if (this.pending.length >= 128) throw new ProviderError('protocol_error');
        this.pending.push(packet);
      }
    }
  }

  async configure(): Promise<JsonObject> {
    await this.call('initialize', {
      clientInfo: { name: 'ottlib', version: '1.0.0' },
      capabilities: { experimentalApi: true, explicitGatewayOauth: true }
    });
    this.channel.write('{"method":"initialized"}\n');
    return object((await this.call('config/read', { includeLayers: false, cwd: this.channel.cwd })).config);
  }

  async models(): Promise<CodexModel[]> {
    const models = new Map<string, CodexModel>();
    let cursor: string | undefined;
    for (let page = 0; page < cliBounds.modelPages; page++) {
      const result = await this.call('model/list', {
        modelProvider: 'openai', cursor, limit: cliBounds.modelPageSize, includeHidden: false
      });
      if (!Array.isArray(result.data) || result.data.length > cliBounds.modelPageSize) throw new ProviderError('protocol_error');
      for (const raw of result.data) {
        const row = object(raw);
        if (row.hidden || (Array.isArray(row.inputModalities) && !row.inputModalities.includes('text'))) continue;
        const id = modelId(row.id);
        if (!Array.isArray(row.supportedReasoningEfforts)) throw new ProviderError('protocol_error');
        const efforts = row.supportedReasoningEfforts.map(e => modelId(object(e).reasoningEffort));
        const preferred = row.defaultReasoningEffort;
        models.set(id, {
          id, wire: modelId(row.model), name: label(row.displayName), isDefault: row.isDefault === true, efforts,
          defaultEffort: typeof preferred === 'string' && efforts.includes(preferred) ? preferred : null
        });
      }
      if (result.nextCursor == null) return [...models.values()];
      if (typeof result.nextCursor !== 'string' || cursor === result.nextCursor) break;
      cursor = result.nextCursor;
    }
    throw new ProviderError('protocol_error');
  }

  async *answer(threadId: string, model: string, prompt: string, effort: string | null): AsyncGenerator<string> {
    const started = await this.call('turn/start', {
      threadId, input: [{ type: 'text', text: prompt }], effort, environments: [],
      approvalPolicy: 'never', sandboxPolicy: { type: 'readOnly', networkAccess: false }
    });
    const turn = object(started.turn);
    const turnId = label(turn.id);
    const interrupt = { id: ++this.nextId, method: 'turn/interrupt', params: { threadId, turnId } };
    this.channel.interruptWith(JSON.stringify(interrupt) + '\n');
    if ((turn.model != null && turn.model !== model) || (started.model != null && started.model !== model)) {
      throw new ProviderError('safety_blocked');
    }
    const items = new Map<string, boolean>();
    let received = false;
    for (;;) {
      const packet = this.pending.shift() ?? await this.read();
      const { method } = packet;
      if (typeof method !== 'string') throw new ProviderError('protocol_error');
      if (!['turn/started', 'turn/completed', 'item/started', 'item/completed', 'item/agentMessage/delta'].includes(method)) continue;
      const params = object(packet.params);
      if (params.threadId !== threadId) continue;
      if (method === 'turn/started' || method === 'turn/completed') {
        const turn = object(params.turn);
        if (turn.id !== turnId) continue;
        if ((turn.model != null && turn.model !== model) || (params.model != null && params.model !== model)) {
          throw new ProviderError('safety_blocked');
        }
        if (method === 'turn/started') continue;
        this.channel.interruptWith(undefined);
        if (turn.status === 'interrupted') throw new ProviderError('cancelled');
        if (turn.status !== 'completed') throw turn.error ? rpcError(turn.error) : new ProviderError('provider_failed');
        if (!received) throw new ProviderError('protocol_error');
        return;
      }
      if (params.turnId !== turnId) continue;
      if (method === 'item/agentMessage/delta') {
        if (!items.get(label(params.itemId))) continue;
        if (typeof params.delta !== 'string') throw new ProviderError('protocol_error');
        if (params.delta) { received = true; yield params.delta; }
        continue;
      }
      const item = object(params.item);
      if (item.type === 'userMessage' || item.type === 'reasoning') continue;
      if (item.type !== 'agentMessage' || item.memoryCitation) throw new ProviderError('safety_blocked');
      const id = label(item.id);
      if (method === 'item/started') items.set(id, item.phase !== 'commentary');
      else items.delete(id); // The final item text repeats streamed deltas.
    }
  }
}
