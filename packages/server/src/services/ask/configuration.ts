import {
  askProviderIdSchema, askProviderInfoSchema, type AskProviderId, type AskProviderInfo,
  type AskSettings, type AskSettingsResponse, type AskStatus
} from '@ottlib/shared/ask';
import { askLimits } from '../../config/ask.js';
import type { AskSettingsRepository } from '../../repositories/askSettingsRepository.js';
import type { AskProfileRepository } from '../../repositories/askProfileRepository.js';
import type { ProfileRepository } from '../../repositories/profileRepository.js';
import type { RecommendationProvider } from '../../providers/recommendations/RecommendationProvider.js';
import type { HouseholdPolicy } from '../householdPolicy.js';
import { accessDenied, AskError, stale } from './errors.js';

const unavailable = (id: AskProviderId): AskProviderInfo => ({ id, state: 'unavailable', version: null, models: [] });

export class AskConfiguration {
  private readonly cache = new Map<AskProviderId, { expires: number; info: AskProviderInfo }>();
  private readonly pending = new Map<AskProviderId, Promise<AskProviderInfo>>();
  private readonly closing = new AbortController();

  constructor(private readonly options: AskSettingsRepository, private readonly access: AskProfileRepository,
    private readonly profiles: ProfileRepository, private readonly policy: HouseholdPolicy,
    private readonly providers: RecommendationProvider[], private readonly canDiscover: () => boolean) {}

  settings(): AskSettings {
    const options = this.options.get();
    const owner = this.profiles.getOwner();
    return options ? { ...options, allowedProfileIds: this.access.allowed() } : {
      revision: 0, enabled: false, provider: 'codex', model: null, effort: null, fallback: true,
      libraryLimit: 10, discoverLimit: 5, allowedProfileIds: owner ? [owner.id] : []
    };
  }

  features(id: number) {
    const result: Record<string, number> = {};
    this.policy.refresh();
    if (this.policy.restricted(id) || this.policy.active && !this.policy.adultWithPin(id)) return result;
    if (this.profiles.get(id)?.isOwner) result.askAdmin = 1;
    if (this.options.get()?.enabled && this.access.allowed().includes(id)) result.ask = 1;
    return result;
  }

  provider(id: AskProviderId) { return this.providers.find(p => p.id === id); }

  private async read(id: AskProviderId): Promise<AskProviderInfo> {
    const provider = this.provider(id);
    if (!provider) return { ...unavailable(id), state: 'not_installed' };
    const signal = AbortSignal.any([this.closing.signal, AbortSignal.timeout(askLimits.probeMs)]);
    try {
      const info = await Promise.race([provider.probe(signal),
        new Promise<AskProviderInfo>(resolve => signal.addEventListener('abort', () => resolve(unavailable(id)), { once: true }))]);
      const result = askProviderInfoSchema.safeParse(info);
      return result.success && result.data.id === id ? result.data : unavailable(id);
    } catch { return unavailable(id); }
  }

  async probe(id: AskProviderId, refresh = true) {
    const cached = this.cache.get(id);
    if (!refresh && cached && cached.expires > Date.now()) return cached.info;
    const active = this.pending.get(id);
    if (active) return active;
    const promise = this.read(id);
    this.pending.set(id, promise);
    try {
      const info = await promise;
      this.cache.set(id, { info, expires: Date.now() + askLimits.modelCacheMs });
      return info;
    } finally { this.pending.delete(id); }
  }

  async inventory(): Promise<AskSettingsResponse> {
    const providers = await Promise.all(askProviderIdSchema.options.map(id => this.probe(id, false)));
    return { settings: this.settings(), providers };
  }

  async status(): Promise<AskStatus> {
    const { enabled, provider, model } = this.settings();
    const info = await this.probe(provider, false);
    return { enabled, provider, model: model ?? info.models.find(m => m.isDefault)?.id ?? null, state: info.state,
      scopes: this.canDiscover() ? ['library', 'discover'] : ['library'] };
  }

  async save(change: AskSettings, live: () => boolean) {
    const previous = this.settings();
    if (previous.revision !== change.revision) throw stale();
    const { revision, allowedProfileIds, ...options } = change;
    const changedChoice = options.provider !== previous.provider || options.model !== previous.model ||
      options.effort !== previous.effort;
    if (changedChoice || options.enabled && !previous.enabled) {
      const info = await this.probe(options.provider);
      if (info.state !== 'ready') throw new AskError(503, info.state.toUpperCase(), 'Refresh the server CLI before selecting it.');
      const model = info.models.find(m => options.model ? m.id === options.model : m.isDefault);
      if (options.model && !model || options.effort && !model?.efforts.includes(options.effort)) {
        throw new AskError(400, 'INVALID_MODEL', 'Choose an available model and supported effort.');
      }
    }
    if (!live()) throw accessDenied();
    if (new Set(allowedProfileIds).size !== allowedProfileIds.length ||
      allowedProfileIds.some(id => !this.profiles.get(id) || this.policy.restricted(id))) {
      throw new AskError(400, 'INVALID_PROFILES', 'Choose existing unrestricted profiles.');
    }
    if (!this.options.save(options, revision, () => this.access.setAccess(allowedProfileIds))) throw stale();
    return this.inventory();
  }

  close() { this.closing.abort(); }
}
