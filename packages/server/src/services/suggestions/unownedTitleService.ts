import type { OutsideRating, Settings, UnownedTitle } from '@ottlib/shared';
import { createMetadataProviders } from '../../providers/metadata/metadataProviders.js';
import type { MediaType, MovieMetadata } from '../../providers/metadata/MetadataProvider.js';
import { createRatingsProviders } from '../../providers/metadata/ratingsProviders.js';
import type { OwnedTitleRepository } from '../../repositories/ownedTitleRepository.js';
import type { StoredTitleDetails, TitleDetailsCacheRepository } from '../../repositories/titleDetailsCacheRepository.js';
import type { PosterCacheService } from '../posterCacheService.js';
import { cacheCastPhotos, cacheStableImage } from '../titleImages.js';

const maxAgeMs = 30 * 24 * 60 * 60 * 1000;
/** Outside ratings are an extra: a slow answer is stored for the next visit instead of holding up the page. */
const ratingsWaitMs = 3_000;
/** The ids in suggestions and collections are TMDb's. */
const providerName = 'tmdb';

/** What there is to read about a title the library does not have, before sending it to Find. */
export class UnownedTitleService {
  public constructor(
    private readonly owned: OwnedTitleRepository, private readonly cache: TitleDetailsCacheRepository, private readonly posters: PosterCacheService,
    private readonly settings: () => Settings, private readonly now: () => Date = () => new Date(), private readonly waitMs = ratingsWaitMs
  ) {}

  /** Null when TMDb has no such title (or no key is set). Throws when TMDb cannot be reached and nothing is stored. */
  public async get(mediaType: MediaType, tmdbId: string): Promise<UnownedTitle | null> {
    const key = `${providerName}:${mediaType}:${tmdbId}`;
    const stored = await this.details(key, mediaType, tmdbId);
    if (!stored) return null;
    const { details } = stored;
    const [ratings, images] = await Promise.all([this.ratings(key, stored), this.images(mediaType, tmdbId, details)]);
    const credited = this.owned.creditedNames(images.cast.map((member) => member.name));
    return {
      tmdbId, mediaType, title: details.title, year: details.year, overview: details.overview, genres: details.genres, directors: details.directors ?? [],
      runtime: details.runtime || null, rating: details.rating || null, ratings, imdbId: details.imdbId, trailerKey: details.trailerKey ?? null,
      posterUrl: images.posterUrl, backdropUrl: images.backdropUrl, logoUrl: images.logoUrl,
      cast: images.cast.map((member) => ({ ...member, inLibrary: credited.has(member.name.toLowerCase()) }))
    };
  }

  /** The stored answer while it is fresh, else a new one; an old answer still beats none. */
  private async details(key: string, mediaType: MediaType, tmdbId: string): Promise<StoredTitleDetails | null> {
    const stored = this.cache.get(key);
    if (stored && this.now().getTime() - Date.parse(stored.fetchedAt) < maxAgeMs) return stored;
    const provider = createMetadataProviders(this.settings()).find((item) => item.name === providerName);
    try {
      const details = await provider?.getDetails(tmdbId, mediaType);
      if (!details) return stored ?? null;
      const fetchedAt = this.now().toISOString();
      this.cache.putDetails(key, details, fetchedAt);
      return { details, ratings: null, fetchedAt };
    } catch (error) {
      if (stored) return stored;
      throw error;
    }
  }

  private async ratings(key: string, { details, ratings }: StoredTitleDetails): Promise<OutsideRating[]> {
    const { imdbId } = details;
    const provider = createRatingsProviders(this.settings())[0];
    if (ratings || !imdbId || !provider) return ratings ?? [];
    // Not stored on failure, so the next visit asks again.
    const request = provider.getRatings(imdbId).then((found) => { this.cache.putRatings(key, found); return found; }).catch((): OutsideRating[] => []);
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<OutsideRating[]>((resolve) => { timer = setTimeout(() => resolve([]), this.waitMs); });
    try { return await Promise.race([request, timeout]); } finally { clearTimeout(timer); }
  }

  private async images(mediaType: MediaType, tmdbId: string, details: MovieMetadata): Promise<Pick<UnownedTitle, 'posterUrl' | 'backdropUrl' | 'logoUrl'> & { cast: Array<{ name: string; photoUrl: string | null }> }> {
    // The same file as the suggestion card, so the poster is already there when the page opens.
    const imageKey = `${providerName}-suggested-${mediaType}-${tmdbId}`;
    const members = details.castMembers?.length ? details.castMembers : details.cast.map((name) => ({ name, photoUrl: null }));
    const [poster, backdrop, logo, cast] = await Promise.all([
      this.posters.cache(details.posterUrl, 'posters', imageKey).catch(() => null), this.posters.cache(details.backdropUrl, 'backdrops', imageKey).catch(() => null),
      cacheStableImage(this.posters, details.logoUrl ?? null, 'logos', `${providerName}-logo`), cacheCastPhotos(this.posters, providerName, members)
    ]);
    const path = (folder: string, file: string | null) => file ? `/media/${folder}/${encodeURIComponent(file)}` : null;
    return { posterUrl: path('posters', poster), backdropUrl: path('backdrops', backdrop), logoUrl: path('logos', logo), cast };
  }
}
