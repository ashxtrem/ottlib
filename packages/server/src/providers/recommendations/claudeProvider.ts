import type { AskProviderInfo } from '@ottlib/shared/ask';
import { claudeAnswer, claudeArgs, initializeClaude, verifyClaudeLogin } from './claudeProtocol.js';
import {
  chooseModel, inspectProvider, installation, loginStatus, nativeRuntime, type CliRuntime, type Installation
} from './cliSupport.js';
import { ProviderError, providerFailure, type RecommendationInput, type RecommendationProvider } from './RecommendationProvider.js';

export class ClaudeProvider implements RecommendationProvider {
  readonly id = 'claude';

  constructor(private readonly runtime: CliRuntime = nativeRuntime) {}

  private async models(binary: Installation, signal: AbortSignal) {
    const patch = /^2\.1\.(\d+)$/.exec(binary.version)?.[1];
    if (!patch || Number(patch) < 299) throw new ProviderError('unsupported_version');
    // Login status alone cannot establish that paid overage has been disabled.
    if (!this.runtime.includedOnly(this.id)) throw new ProviderError('usage_unverified');
    const status = await loginStatus(this.id, this.runtime, binary.file, ['auth', 'status', '--json'], signal);
    const login = verifyClaudeLogin(status);
    const channel = await this.runtime.open(this.id, binary.file, claudeArgs(), signal);
    try { return { ...await initializeClaude(channel, binary.version, login), login }; }
    finally { await channel.close(); }
  }

  probe(signal: AbortSignal): Promise<AskProviderInfo> {
    return inspectProvider(this.id, this.runtime, signal, async (binary, deadline) => (await this.models(binary, deadline)).models);
  }

  async *stream(input: RecommendationInput, signal: AbortSignal): AsyncGenerator<string> {
    try {
      const binary = await installation(this.id, this.runtime, signal);
      const { models, login, effective } = await this.models(binary, signal);
      const choice = chooseModel(models, input);
      const args = claudeArgs(choice.id === 'default' ? undefined : choice.id, input.effort);
      const channel = await this.runtime.open(this.id, binary.file, args, signal);
      try {
        // Revalidate the *actual* inference process before sending the private request.
        const session = await initializeClaude(channel, binary.version, login, choice.id === 'default' ? effective : choice.id);
        if (chooseModel(session.models, input).id !== choice.id) throw new ProviderError('safety_blocked');
        if (signal.aborted) throw new ProviderError('cancelled');
        yield* claudeAnswer(channel, session.effective, input.prompt);
      } finally { await channel.close(); }
    } catch (error) { throw providerFailure(error, signal); }
  }
}
