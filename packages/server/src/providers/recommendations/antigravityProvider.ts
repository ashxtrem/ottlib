import type { AskProviderInfo } from '@ottlib/shared/ask';
import {
  antigravityAnswer, antigravityArgs, antigravityModels, initializeAntigravity, reportArgs, verifyAntigravityUsage,
  type AntigravitySafetyProbe
} from './antigravityProtocol.js';
import { capture } from './cliProcess.js';
import {
  chooseModel, inspectProvider, installation, loginStatus, nativeRuntime, type CliRuntime, type Installation
} from './cliSupport.js';
import { ProviderError, providerFailure, type RecommendationInput, type RecommendationProvider } from './RecommendationProvider.js';

export class AntigravityProvider implements RecommendationProvider {
  readonly id = 'antigravity';

  constructor(private readonly runtime: CliRuntime = nativeRuntime, private readonly verify?: AntigravitySafetyProbe) {}

  private async models(binary: Installation, signal: AbortSignal) {
    // 1.5.22 introduced the standalone JSON usage check.
    const version = /^1\.(5|6)\.(\d+)$/.exec(binary.version);
    if (!version || (version[1] === '5' && Number(version[2]) < 22)) throw new ProviderError('unsupported_version');
    if (!this.runtime.includedOnly(this.id)) throw new ProviderError('usage_unverified');
    // A known lack of isolation evidence should not start even an empty coding session.
    if (!this.verify) throw new ProviderError('unsupported_version');
    await loginStatus(this.id, this.runtime, binary.file, ['login', '--status', '--no-browser'], signal);
    const run = (args: string[]) => capture(this.runtime.open, this.id, binary.file, args, signal);
    verifyAntigravityUsage(await run(['usage', '--json']));
    return { models: antigravityModels(await run(reportArgs)), verify: this.verify };
  }

  probe(signal: AbortSignal): Promise<AskProviderInfo> {
    return inspectProvider(this.id, this.runtime, signal, async (binary, deadline) => {
      const { models, verify } = await this.models(binary, deadline);
      const model = models.find(m => m.isDefault)!;
      const channel = await this.runtime.open(this.id, binary.file, antigravityArgs(model.id, null), deadline);
      try {
        await initializeAntigravity(channel, model.id, verify);
        return models;
      } finally { await channel.close(); }
    });
  }

  async *stream(input: RecommendationInput, signal: AbortSignal): AsyncGenerator<string> {
    try {
      const binary = await installation(this.id, this.runtime, signal);
      const { models, verify } = await this.models(binary, signal);
      const choice = chooseModel(models, input);
      const args = antigravityArgs(choice.id, input.effort);
      const channel = await this.runtime.open(this.id, binary.file, args, signal);
      try {
        const id = await initializeAntigravity(channel, choice.id, verify);
        if (signal.aborted) throw new ProviderError('cancelled');
        yield* antigravityAnswer(channel, id, choice.id, input.prompt);
      } finally { await channel.close(); }
    } catch (error) { throw providerFailure(error, signal); }
  }
}
