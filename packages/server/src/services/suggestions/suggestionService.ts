import type { Settings, TitleSuggestion } from '@ottlib/shared';
import { createMetadataProviders } from '../../providers/metadata/metadataProviders.js';
import type { MetadataProvider, RelatedTitle } from '../../providers/metadata/MetadataProvider.js';
import type { OwnedTitleRepository } from '../../repositories/ownedTitleRepository.js';
import type { SuggestionCacheRepository, SuggestionKind } from '../../repositories/suggestionCacheRepository.js';
import type { CollectionService } from '../collectionService.js';
import type { PosterCacheService } from '../posterCacheService.js';
import { ownedTitleCheck, releaseYear } from './ownedTitles.js';

const maxAgeMs = 30 * 24 * 60 * 60 * 1000;
const shownLimit = 24;

/** Films and shows the library lacks, picked from a title or a person in it. Empty when no provider can answer. */
export class SuggestionService {
  public constructor(
    private readonly owned: OwnedTitleRepository, private readonly cache: SuggestionCacheRepository,
    private readonly collections: Pick<CollectionService, 'partIds'>, private readonly posters: PosterCacheService,
    private readonly settings: () => Settings, private readonly now: () => Date = () => new Date()
  ) {}

  /** Titles like this one. The parts of its own collection are left out: the title page lists those separately. */
  public async forMovie(movieId: number): Promise<TitleSuggestion[]> {
    const movie = this.owned.source(movieId);
    const provider = this.provider('getRelatedTitles');
    if (!provider || !movie?.providerId || !movie.mediaType || movie.source !== provider.name) return [];
    const { providerId, mediaType } = movie;
    const [titles, parts] = await Promise.all([
      this.titles('related', `${provider.name}:${mediaType}:${providerId}`, () => provider.getRelatedTitles!(providerId, mediaType)),
      this.collections.partIds(movieId)
    ]);
    const collection = new Set(parts);
    return this.present(titles.filter((title) => title.mediaType !== 'movie' || !collection.has(title.id)), provider.name);
  }

  /** What else someone credited in the library acts in; empty for a name the library does not know. */
  public async forPerson(name: string): Promise<TitleSuggestion[]> {
    const provider = this.provider('getPersonTitles');
    const credited = provider && this.owned.titleWithCast(name, provider.name);
    if (!provider || !credited) return [];
    const { source, providerId, mediaType } = credited;
    const knownFor = source === provider.name && providerId ? { providerId, mediaType: mediaType ?? 'movie' as const } : undefined;
    return this.present(await this.titles('person', `${provider.name}:${name.toLowerCase()}`, () => provider.getPersonTitles!(name, knownFor)), provider.name);
  }

  private provider(ability: 'getRelatedTitles' | 'getPersonTitles'): MetadataProvider | undefined {
    return createMetadataProviders(this.settings()).find((item) => item[ability]);
  }

  /** The cached answer while it is fresh, else a new one; an old answer still beats none when the provider is down. */
  private async titles(kind: SuggestionKind, key: string, fetch: () => Promise<RelatedTitle[]>): Promise<RelatedTitle[]> {
    const cached = this.cache.get(kind, key);
    if (cached && this.now().getTime() - Date.parse(cached.fetchedAt) < maxAgeMs) return cached.titles;
    try {
      const titles = await fetch();
      this.cache.put(kind, key, titles, this.now().toISOString());
      return titles;
    } catch { return cached?.titles ?? []; }
  }

  private async present(titles: RelatedTitle[], provider: string): Promise<TitleSuggestion[]> {
    const isOwned = ownedTitleCheck(this.owned.list(), provider);
    const today = this.now().toISOString().slice(0, 10);
    const shown = titles.filter((title) => title.releaseDate !== null && title.releaseDate <= today && !isOwned(title)).slice(0, shownLimit);
    return Promise.all(shown.map(async (title) => {
      const file = await this.posters.cache(title.posterUrl, 'posters', `${provider}-suggested-${title.mediaType}-${title.id}`).catch(() => null);
      return { tmdbId: title.id, mediaType: title.mediaType, title: title.title, year: releaseYear(title), posterUrl: file ? `/media/posters/${encodeURIComponent(file)}` : null, rating: title.rating, role: title.role };
    }));
  }
}
