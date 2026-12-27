import type { AskProviderInfo } from '@ottlib/shared/ask';
import { assertIsolated, codexArgs, configuredServers, configuredSkills, startThread, verifyThread } from './codexConfig.js';
import { CodexProtocol, verifyAccount, verifyLimits } from './codexProtocol.js';
import { chooseModel, inspectProvider, installation, nativeRuntime, type CliRuntime, type Installation } from './cliSupport.js';
import { ProviderError, providerFailure, type RecommendationInput, type RecommendationProvider } from './RecommendationProvider.js';

export class CodexProvider implements RecommendationProvider {
  readonly id = 'codex';

  constructor(private readonly runtime: CliRuntime = nativeRuntime) {}

  private async begin(binary: Installation, signal: AbortSignal) {
    // Tested app-server protocol family. A new wire version needs its own isolation test.
    if (!/^0\.177\.\d+$/.test(binary.version)) throw new ProviderError('unsupported_version');
    let servers: string[] = [];
    let skills: string[] = [];
    for (let pass = 0; pass < 2; pass++) {
      const cli = await this.runtime.open(this.id, binary.file, codexArgs(servers, skills), signal);
      try {
        const rpc = new CodexProtocol(cli);
        const config = await rpc.configure();
        servers = configuredServers(config);
        skills = configuredSkills(await rpc.call('skills/list', { cwds: [cli.cwd], forceReload: false }));
        if (pass === 0 && (servers.length || skills.length)) {
          await cli.close();
          continue;
        }
        if (skills.length) throw new ProviderError('safety_blocked');
        assertIsolated(config);
        verifyAccount(await rpc.call('account/read', { refreshToken: false }));
        const limits = await rpc.call('account/rateLimits/read', { excludeResetCreditDetails: true, supportsLunaReserve: false });
        verifyLimits(limits);
        return { rpc, models: await rpc.models() };
      } catch (error) {
        await cli.close();
        throw error;
      }
    }
    throw new ProviderError('safety_blocked');
  }

  probe(signal: AbortSignal): Promise<AskProviderInfo> {
    return inspectProvider(this.id, this.runtime, signal, async (binary, deadline) => {
      const { rpc, models } = await this.begin(binary, deadline);
      try { return models.map(({ wire: _wire, ...model }) => model); }
      finally { await rpc.channel.close(); }
    });
  }

  async *stream(input: RecommendationInput, signal: AbortSignal): AsyncGenerator<string> {
    try {
      const binary = await installation(this.id, this.runtime, signal);
      const { rpc, models } = await this.begin(binary, signal);
      try {
        const model = chooseModel(models, input);
        const thread = await rpc.call('thread/start', startThread(rpc.channel.cwd, model.wire));
        const id = await verifyThread(thread, model.wire);
        if (signal.aborted) throw new ProviderError('cancelled');
        yield* rpc.answer(id, model.wire, input.prompt, input.effort ?? model.defaultEffort);
      } finally { await rpc.channel.close(); }
    } catch (error) { throw providerFailure(error, signal); }
  }
}
