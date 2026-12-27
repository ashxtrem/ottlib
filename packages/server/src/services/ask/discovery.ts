import type { TitleSuggestion } from '@ottlib/shared';
import { askLimits } from '../../config/ask.js';
import type { DiscoveryQuery, MetadataProvider, MovieMetadata, RelatedTitle } from '../../providers/metadata/MetadataProvider.js';
import type { OwnedTitleRepository } from '../../repositories/ownedTitleRepository.js';
import type { PosterCacheService } from '../posterCacheService.js';
import { ownedTitleCheck, releaseYear } from '../suggestions/ownedTitles.js';
import { normalize } from '../catalogProjection.js';
import { requiresLocalCopy, satisfies, type Criteria } from './criteria.js';

type Verified = { expires: number; title: RelatedTitle; details?: MovieMetadata };
const requiresDetails = (c: Criteria) => !!(c.maxMinutes || c.genre || c.avoidGenres?.length || c.actor || c.director);

export class Discovery {
  private readonly cache = new Map<string, Verified>();

  constructor(private readonly provider: () => MetadataProvider | undefined,
    private readonly owned: OwnedTitleRepository, private readonly posters: PosterCacheService) {}

  enabled = () => !!this.provider()?.identifyReleased;

  available(suggestion: TitleSuggestion) {
    return this.enabled() && !ownedTitleCheck(this.owned.list(), 'tmdb')({
      id: suggestion.tmdbId, title: suggestion.title, mediaType: suggestion.mediaType, rating: suggestion.rating,
      releaseDate: suggestion.year ? String(suggestion.year) : null, posterUrl: null, role: null
    });
  }

  async verify(query: DiscoveryQuery, rules: Criteria[], signal: AbortSignal): Promise<TitleSuggestion | undefined> {
    const provider = this.provider();
    if (!provider?.identifyReleased || rules.some(c => c.libraryOnly || requiresLocalCopy(c))) return;
    const id = JSON.stringify([query.mediaType, query.year, normalize(query.title)]);
    let record = this.cache.get(id);
    if (!record || record.expires <= Date.now()) {
      const title = await provider.identifyReleased(query, signal);
      signal.throwIfAborted();
      if (!title || title.mediaType !== query.mediaType || releaseYear(title) !== query.year ||
        !/^[1-9]\d{0,12}$/.test(title.id)) return;
      record = { title, expires: Date.now() + 3600000 };
      if (this.cache.size >= 256) this.cache.delete(this.cache.keys().next().value!);
      this.cache.set(id, record);
    }
    const { title } = record;
    if (ownedTitleCheck(this.owned.list(), 'tmdb')(title)) return;
    if (rules.some(requiresDetails) && !record.details) {
      const details = await provider.getDetails(title.id, title.mediaType, signal);
      signal.throwIfAborted();
      if (!details || details.providerId !== title.id || details.year !== query.year ||
          normalize(details.title) !== normalize(title.title)) return;
      record.details = details;
    }
    const { details } = record;
    if (!rules.every(rule => satisfies({
      kind: title.mediaType === 'tv' ? 'series' : 'movie', minutes: details?.runtime ?? null,
      rating: title.rating, genres: details?.genres ?? [], year: query.year, cast: details?.cast ?? [],
      directors: details?.directors ?? []
    }, rule))) return;
    const key = 'tmdb-suggested-' + title.mediaType + '-' + title.id;
    const poster = await this.posters.cache(title.posterUrl, 'posters', key, false, signal).catch(() => null);
    signal.throwIfAborted();
    const suggestion: TitleSuggestion = {
      tmdbId: title.id, title: title.title, year: query.year, mediaType: title.mediaType, rating: title.rating,
      posterUrl: poster ? '/media/posters/' + encodeURIComponent(poster) : null, role: null
    };
    return this.available(suggestion) ? suggestion : undefined;
  }
}

/** A slow third-party lookup must not stall subsequent catalogue records. */
export class DiscoveryQueue {
  private readonly work: Array<() => Promise<void>> = [];
  private readonly active = new Set<Promise<void>>();
  private attempts = 0;
  private delivered = 0;
  unavailable = false;

  constructor(private readonly discovery: Discovery, private readonly limit: number, private readonly signal: AbortSignal) {}

  add(query: DiscoveryQuery, criteria: Criteria[], emit: (value: TitleSuggestion) => boolean) {
    if (this.attempts >= this.limit * 2 || this.delivered >= this.limit) return;
    this.attempts++;
    this.work.push(async () => {
      const timeout = AbortSignal.timeout(askLimits.externalMs);
      const signal = AbortSignal.any([this.signal, timeout]);
      try {
        const result = await this.discovery.verify(query, criteria, signal);
        if (result && !signal.aborted && this.delivered < this.limit && emit(result)) this.delivered++;
      } catch { if (!this.signal.aborted) this.unavailable = true; }
    });
    this.pump();
  }

  private pump() {
    while (!this.signal.aborted && this.delivered < this.limit && this.active.size < askLimits.externalParallel && this.work.length) {
      const task = this.work.shift()!().finally(() => {
        this.active.delete(task);
        this.pump();
      });
      this.active.add(task);
    }
  }

  async drain() {
    while (this.active.size && !this.signal.aborted) await Promise.race(this.active);
  }
}
