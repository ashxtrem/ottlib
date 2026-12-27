import type { AskProviderId, AskProviderInfo, AskModel } from '@ottlib/shared/ask';
import { cliBounds, includedOnlyVariables } from '../../config/askCli.js';
import { discoverCli } from './cliDiscovery.js';
import { capture, openCli, type OpenCli } from './cliProcess.js';
import { availability, ProviderError, type RecommendationInput } from './RecommendationProvider.js';

/** Inject native process transport and the operator's policy for offline protocol tests. */
export interface CliRuntime {
  discover: (id: AskProviderId) => Promise<string>;
  open: OpenCli;
  includedOnly: (id: keyof typeof includedOnlyVariables) => boolean;
}

export const nativeRuntime: CliRuntime = {
  discover: discoverCli, open: openCli,
  includedOnly: id => process.env[includedOnlyVariables[id]] === '1'
};

export interface Installation { file: string; version: string }

export async function installation(id: AskProviderId, runtime: CliRuntime, signal: AbortSignal): Promise<Installation> {
  const file = await runtime.discover(id);
  const versionText = await capture(runtime.open, id, file, ['--version'], signal);
  const version = /(?:^|\s)v?(\d{1,4}\.\d{1,4}\.\d{1,5})(?=$|\s)/.exec(versionText)?.[1];
  if (!version) throw new ProviderError('unsupported_version');
  return { file, version };
}

/** Both Claude and agy use exit status 1 when there is no active login. */
export async function loginStatus(
  id: 'claude' | 'antigravity', runtime: CliRuntime, file: string, args: string[], signal: AbortSignal
): Promise<string> {
  try { return await capture(runtime.open, id, file, args, signal); }
  catch (error) {
    if (error instanceof ProviderError && error.code === 'provider_failed') throw new ProviderError('needs_login');
    throw error;
  }
}

export async function inspectProvider(
  id: AskProviderId, runtime: CliRuntime, signal: AbortSignal,
  inspect: (binary: Installation, deadline: AbortSignal) => Promise<AskModel[]>
): Promise<AskProviderInfo> {
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(cliBounds.discoveryMs)]);
  let version: string | null = null;
  try {
    const binary = await installation(id, runtime, deadline);
    version = binary.version;
    const models = await inspect(binary, deadline);
    if (deadline.aborted) throw new ProviderError('unavailable');
    if (models.filter(m => m.isDefault).length !== 1) throw new ProviderError('unsupported_version');
    return { id, state: 'ready', version, models };
  } catch (error) {
    return { id, state: availability(error), version, models: [] };
  }
}

export function chooseModel<T extends AskModel>(models: T[], input: RecommendationInput): T {
  if (!input.prompt || Buffer.byteLength(input.prompt) > cliBounds.promptBytes) throw new ProviderError('protocol_error');
  const choices = models.filter(m => input.model === null ? m.isDefault : m.id === input.model);
  if (!choices.length && input.model !== null && models.length > 0) throw new ProviderError('model_unavailable');
  if (choices.length !== 1) throw new ProviderError('protocol_error');
  const choice = choices[0];
  if (input.effort !== null && !choice.efforts.includes(input.effort)) throw new ProviderError('model_unavailable');
  return choice;
}

export type JsonObject = Record<string, unknown>;

export function object(value: unknown): JsonObject {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ProviderError('protocol_error');
  return value as JsonObject;
}

export function jsonObject(text: string): JsonObject {
  try { return object(JSON.parse(text)); } catch { throw new ProviderError('protocol_error'); }
}

export function label(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 180 || /\p{C}/u.test(value)) throw new ProviderError('protocol_error');
  return value.trim();
}

export function modelId(value: unknown): string {
  const name = label(value);
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._/:\[\]-]*$/.test(name)) throw new ProviderError('protocol_error');
  return name;
}
