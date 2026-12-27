import { randomUUID } from 'node:crypto';
import type { AskPick, AskStart } from '@ottlib/shared/ask';
import type { SavedPick } from '../../repositories/askExchangeRepository.js';
import { ProviderError } from '../../providers/recommendations/RecommendationProvider.js';
import { normalize } from '../catalogProjection.js';
import type { AskConfiguration } from './configuration.js';
import type { AskLibrary } from './library.js';
import type { ProfileMemory } from './profileMemory.js';
import { mayLearnPreference, type FactChange } from './learning.js';
import type { EventBuffer } from './eventBuffer.js';
import { candidates, type Candidate } from './candidates.js';
import { interpret, requiresLocalCopy } from './criteria.js';
import { DiscoveryQueue } from './discovery.js';
import { recall } from './recall.js';
import { buildPrompt } from './prompt.js';
import { askProvider } from './providerTurn.js';
import { AskError } from './errors.js';

const localFallback = new Set(['NEEDS_LOGIN', 'NOT_INSTALLED', 'UNAVAILABLE', 'UNSUPPORTED_VERSION', 'LIMITED',
  'USAGE_UNVERIFIED', 'MODEL_UNAVAILABLE', 'SAFETY_BLOCKED']);
const publicCodes = new Set([...localFallback, 'CANCELLED', 'TIMEOUT', 'PROTOCOL_ERROR', 'PROVIDER_FAILED']);

export function errorCode(error: unknown) {
  if (error instanceof AskError) return error.code;
  const code = error instanceof ProviderError ? error.code.toUpperCase() : '';
  return publicCodes.has(code) ? code : 'PROVIDER_FAILED';
}

function identity(pick: AskPick) {
  const title = pick.kind === 'library' ? pick.item : pick.suggestion;
  const movie = pick.kind === 'library' ? pick.item.kind === 'movie' : pick.suggestion.mediaType === 'movie';
  return (movie ? 'movie:' + title.year : 'tv') + ':' + normalize(title.title);
}

export class Recommender {
  constructor(private readonly config: AskConfiguration, private readonly memory: ProfileMemory, private readonly library: AskLibrary) {}

  async run(buffer: EventBuffer, input: AskStart, recent: (id: string) => SavedPick | undefined) {
    const { viewer, signal, run } = buffer;
    const profile = viewer.scope.profileId;
    const settings = this.config.settings();
    await this.library.syncCatalog(viewer);
    if (!buffer.live()) return;
    buffer.progress('library');
    const excluded = input.excludedKeys ?? [];
    const groups = this.library.groups(viewer, excluded);
    const taste = this.memory.capture(profile, input, groups);
    if (!taste.fileOk) buffer.notice('MEMORY_SAVE_FAILED');
    const { context, exact } = await recall(input, taste.exchanges, this.library, viewer, recent);
    if (!buffer.live()) return;
    if (exact) {
      buffer.add({ ...exact, pickId: randomUUID() });
      buffer.finish('complete');
      return;
    }

    const { hard, preferred } = interpret(input);
    const pool = input.scopes.includes('library') ? candidates(groups, input, hard, preferred, taste, context.reference)
      : new Map<string, Candidate>();
    const outside = input.scopes.includes('discover') && !hard.libraryOnly;
    const requested = outside && !requiresLocalCopy(hard);
    if (outside && !requested) buffer.notice('LOCAL_FORMAT_REQUIRED');
    const discover = requested && this.library.discovery.enabled();
    if (requested && !discover) buffer.notice('DISCOVERY_UNAVAILABLE');
    const limits = { library: Math.min(pool.size, settings.libraryLimit), discover: discover ? settings.discoverLimit : 0 };
    const delivered = new Set<string>();
    const used = new Set<string>();
    const append = (pick: AskPick) => {
      const key = identity(pick);
      if (delivered.has(key) || !buffer.live() || !buffer.add(pick)) return false;
      delivered.add(key);
      return true;
    };
    const rules = buffer.rules;
    rules.push(hard);
    const emitLibrary = async (ref: string, why: string) => {
      if (used.has(ref) || buffer.libraryCount >= limits.library) return;
      const candidate = pool.get(ref);
      if (!candidate) throw new ProviderError('protocol_error');
      used.add(ref);
      const item = await this.library.verify(viewer, candidate.group, excluded, rules);
      if (item && buffer.live()) append({ kind: 'library', item, reason: why, pickId: randomUUID() });
    };

    let changes: FactChange[] = [];
    const lookups = new DiscoveryQueue(this.library.discovery, limits.discover, signal);
    let providerIssue: string | undefined;
    if (limits.library || limits.discover || taste.remember && mayLearnPreference(input.text)) {
      buffer.progress('ranking');
      const prompt = buildPrompt(input, taste, context, pool, hard, limits);
      try {
        await askProvider(this.config, settings, buffer, prompt, async record => {
          switch (record.type) {
            case 'criteria': {
              const { type: _, ...constraints } = record;
              rules.push(constraints);
              break;
            }
            case 'library': await emitLibrary(record.ref, record.why); break;
            case 'discover':
              if (limits.discover && !rules.some(c => c.libraryOnly)) {
                buffer.progress('discovery');
                lookups.add({ title: record.title, year: record.year, mediaType: record.mediaType }, rules,
                  suggestion => append({ kind: 'discover', suggestion, reason: record.why, pickId: randomUUID() }));
              }
              break;
            case 'memory': if (taste.remember) changes = record.changes;
          }
        });
      } catch (error) {
        if (!buffer.live()) return;
        providerIssue = errorCode(error);
        if (!buffer.count && rules.length === 1 && localFallback.has(providerIssue)) {
          buffer.notice(providerIssue);
          if (limits.library) {
            buffer.notice('LOCAL_ONLY');
            for (const [ref, { group }] of pool) {
              if (!buffer.live() || buffer.libraryCount >= limits.library) break;
              const genres = group.item.genres.slice(0, 2).join(' · ').slice(0, 120);
              await emitLibrary(ref, genres ? 'Local match · ' + genres : 'Available in your library');
            }
          }
        }
      }
    }
    if (!buffer.live()) return;
    await lookups.drain();
    if (!buffer.live()) return;
    if (lookups.unavailable) buffer.notice('DISCOVERY_UNAVAILABLE');
    buffer.progress('finishing');
    if (providerIssue) {
      buffer.fail(providerIssue, !['SAFETY_BLOCKED', 'NOT_INSTALLED', 'USAGE_UNVERIFIED'].includes(providerIssue));
      return;
    }
    if (!buffer.count && requested && (!discover || lookups.unavailable) && !limits.library) {
      buffer.fail('DISCOVERY_UNAVAILABLE');
      return;
    }
    if (!buffer.count) buffer.notice('NO_MATCHES');
    if (!input.private && buffer.live()) {
      try {
        const fresh = this.library.groups(viewer, excluded);
        if (!this.memory.commit(profile, input, run.conversationId, taste, fresh, buffer.picks, changes)) {
          buffer.notice('MEMORY_SAVE_FAILED');
        }
      } catch { buffer.notice('MEMORY_SAVE_FAILED'); }
    }
    buffer.finish('complete');
  }
}
