import type { AskProviderId, AskProviderInfo, AskProviderState } from '@ottlib/shared/ask';

export interface RecommendationInput {
  prompt: string;
  model: string | null;
  effort: string | null;
}

/** An adapter owns its CLI. Only completed text fragments cross this boundary. */
export interface RecommendationProvider {
  readonly id: AskProviderId;
  probe(signal: AbortSignal): Promise<AskProviderInfo>;
  stream(input: RecommendationInput, signal: AbortSignal): AsyncIterable<string>;
}

/** Never propagate CLI output, system error messages, file names or authentication data. */
export class ProviderError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = 'ProviderError';
  }
}

export function providerFailure(error: unknown, signal: AbortSignal): ProviderError {
  if (signal.aborted) return new ProviderError('cancelled');
  return error instanceof ProviderError ? error : new ProviderError('provider_failed');
}

export function availability(error: unknown): AskProviderState {
  const code = error instanceof ProviderError ? error.code : undefined;
  switch (code) {
    case 'not_installed':
    case 'needs_login':
    case 'unsupported_version':
    case 'usage_unverified':
    case 'limited': return code;
    default: return 'unavailable';
  }
}
