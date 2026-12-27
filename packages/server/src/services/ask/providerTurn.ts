import type { AskSettings } from '@ottlib/shared/ask';
import { askLimits } from '../../config/ask.js';
import { ProviderError } from '../../providers/recommendations/RecommendationProvider.js';
import type { AskConfiguration } from './configuration.js';
import type { EventBuffer } from './eventBuffer.js';
import { RecordDecoder, type RecordLine } from './recordDecoder.js';

/** A retired choice is the only reason to retry. Never repeat a partially emitted turn. */
export async function askProvider(config: AskConfiguration, settings: AskSettings, buffer: EventBuffer, prompt: string,
  receive: (record: RecordLine) => Promise<void>) {
  const provider = config.provider(settings.provider);
  if (!provider) throw new ProviderError('not_installed');
  const initial = await config.probe(settings.provider, false);
  const info = initial.state === 'ready' ? initial : await config.probe(settings.provider);
  if (info.state !== 'ready') throw new ProviderError(info.state);
  let { model, effort } = settings;
  let received = false;
  for (let attempt = 0; attempt < 2; attempt++) {
    if (!buffer.live()) return;
    const decoder = new RecordDecoder();
    const idle = new AbortController();
    const signal = AbortSignal.any([idle.signal, buffer.signal]);
    let timer = setTimeout(() => idle.abort(), askLimits.idleMs);
    try {
      for await (const chunk of provider.stream({ model, effort, prompt }, signal)) {
        if (!buffer.live()) return;
        if (idle.signal.aborted) throw new ProviderError('timeout');
        clearTimeout(timer);
        timer = setTimeout(() => idle.abort(), askLimits.idleMs);
        if (chunk.length) received = true;
        for (const record of decoder.push(chunk)) {
          if (!buffer.live()) return;
          await receive(record);
        }
      }
      clearTimeout(timer);
      if (!buffer.live()) return;
      if (idle.signal.aborted) throw new ProviderError('timeout');
      for (const record of decoder.end()) await receive(record);
      return;
    } catch (error) {
      if (idle.signal.aborted) throw new ProviderError('timeout');
      if (attempt || !settings.fallback || received || buffer.count || !buffer.live() ||
          !(error instanceof ProviderError) || error.code !== 'model_unavailable' || (!model && !effort)) throw error;
      clearTimeout(timer);
      const fresh = await config.probe(settings.provider);
      if (fresh.state !== 'ready') throw new ProviderError(fresh.state);
      const fallback = fresh.models.find(m => m.isDefault);
      const active = model ? fresh.models.find(m => m.id === model) : fallback;
      if (active) {
        // A refresh that still offers the requested combination is not proof of retirement.
        if (!effort || active.efforts.includes(effort)) throw error;
        buffer.notice('EFFORT_FALLBACK', { requestedModel: effort, effectiveModel: active.defaultEffort ?? 'Auto' });
      } else {
        if (!model || !fallback) throw error;
        buffer.notice('MODEL_FALLBACK', { requestedModel: model, effectiveModel: fallback.id });
        model = fallback.id;
      }
      effort = null;
    } finally {
      clearTimeout(timer);
      idle.abort();
    }
  }
}
