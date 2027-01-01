import type { CastMember } from '@ottlib/shared';
import type { DiscoveryQuery } from './MetadataProvider.js';
import { identifyReleased } from './tmdbDiscovery.js';
import type { EpisodeMetadata, MediaType, MetadataCandidate, MetadataProvider, MovieMetadata, RelatedTitle, TitleCollection } from './MetadataProvider.js';
import { personIdNamed, personTitles, relatedTitles } from './tmdbRelated.js';
import { externalRequestTimeoutMs } from '../../config/defaults.js';

const imageBase = 'https://image.tmdb.org/t/p';
const castMemberLimit = 8;

/** The first billed cast that have a photo. */
function castMembers(cast: any[] | undefined): CastMember[] {
  return (cast ?? []).filter((person) => person?.profile_path && person.name).slice(0, castMemberLimit).map((person) => ({ name: person.name, photoUrl: `${imageBase}/w185${person.profile_path}` }));
}

/** The best-voted English PNG logo, else the best language-less one. */
function logoUrl(logos: any[] | undefined): string | null {
  const pngs = (logos ?? []).filter((logo) => typeof logo?.file_path === 'string' && logo.file_path.toLowerCase().endsWith('.png'));
  const best = (language: string | null) => pngs.filter((logo) => (logo.iso_639_1 ?? null) === language).sort((a, b) => (b.vote_average ?? 0) - (a.vote_average ?? 0))[0];
  const logo = best('en') ?? best(null);
  return logo ? `${imageBase}/w500${logo.file_path}` : null;
}

/** A YouTube trailer, official first; a teaser when there is no trailer. */
function trailerKey(videos: any[] | undefined): string | null {
  const youTube = (videos ?? []).filter((video) => video?.site === 'YouTube' && video.key);
  for (const type of ['Trailer', 'Teaser']) {
    const ofType = youTube.filter((video) => video.type === type);
    const pick = ofType.find((video) => video.official) ?? ofType[0];
    if (pick) return pick.key;
  }
  return null;
}

export class TmdbProvider implements MetadataProvider {
  public readonly name = 'tmdb';
  public constructor(private readonly apiKey: string) {}

  public async searchCandidates(title: string, year?: number, limit = 5): Promise<MetadataCandidate[]> {
    const [movies, shows] = await Promise.all([this.searchByType(title, year, 'movie'), this.searchByType(title, year, 'tv')]);
    if (year && movies.length === 0 && shows.length === 0) {
      // A filename year can be part of the title. Retry once without a filter or score bonus.
      return this.searchCandidates(title, undefined, limit);
    }
    return [...movies, ...shows].sort((a, b) => b.score - a.score).slice(0, limit);
  }

  private async searchByType(title: string, year: number | undefined, mediaType: MediaType): Promise<MetadataCandidate[]> {
    const params = new URLSearchParams({ query: title }); if (!this.isAccessToken()) params.set('api_key', this.apiKey);
    if (year) params.set(mediaType === 'movie' ? 'year' : 'first_air_date_year', String(year));
    const response = await this.request(`https://api.themoviedb.org/3/search/${mediaType}?${params}`); if (!response.ok) throw new Error(`TMDb search failed (${response.status})`);
    const results = (await response.json() as any).results ?? [];
    const normalized = title.toLowerCase();
    return results.map((item: any) => {
      const itemTitle = mediaType === 'movie' ? item.title : item.name;
      const itemYear = (mediaType === 'movie' ? item.release_date : item.first_air_date) ? Number((mediaType === 'movie' ? item.release_date : item.first_air_date).slice(0, 4)) : null;
      const score = (itemTitle?.toLowerCase() === normalized ? 0.75 : itemTitle?.toLowerCase().includes(normalized) ? 0.55 : 0.3) + (year && itemYear === year ? 0.25 : 0);
      return { id: String(item.id), title: itemTitle, year: itemYear, score, mediaType };
    });
  }

  public async identifyReleased(query: DiscoveryQuery, signal: AbortSignal): Promise<RelatedTitle | null> {
    const key = query.mediaType === 'movie' ? 'year' : 'first_air_date_year';
    const page = await this.read('search/' + query.mediaType,
      { query: query.title, [key]: String(query.year), include_adult: 'false' }, signal);
    return identifyReleased(page, query);
  }

  public async getDetails(providerId: string, mediaType: MediaType, signal?: AbortSignal): Promise<MovieMetadata | null> {
    const params = new URLSearchParams({ append_to_response: 'credits,external_ids,images,videos', include_image_language: 'en,null' }); if (!this.isAccessToken()) params.set('api_key', this.apiKey);
    const response = await this.request(`https://api.themoviedb.org/3/${mediaType}/${encodeURIComponent(providerId)}?${params}`, signal);
    if (!response.ok) return null; const item = await response.json() as any;
    const releaseDate = mediaType === 'movie' ? item.release_date : item.first_air_date;
    return { providerId, title: mediaType === 'movie' ? item.title : item.name, year: releaseDate ? Number(releaseDate.slice(0, 4)) : null, overview: item.overview || null,
      posterUrl: item.poster_path ? `https://image.tmdb.org/t/p/w500${item.poster_path}` : null, backdropUrl: item.backdrop_path ? `https://image.tmdb.org/t/p/w1280${item.backdrop_path}` : null,
      genres: (item.genres ?? []).map((genre: any) => genre.name), cast: (item.credits?.cast ?? []).slice(0, 12).map((person: any) => person.name), rating: item.vote_average ?? null,
      runtime: mediaType === 'movie' ? (item.runtime ?? null) : (item.episode_run_time?.[0] ?? null), imdbId: item.external_ids?.imdb_id ?? null,
      ...(Array.isArray(item.credits?.crew) ? { directors: item.credits.crew.filter((person:any)=>person?.job==='Director' &&
        typeof person.name==='string' && person.name.trim()).map((person:any)=>person.name.trim()).slice(0,20) } : {}),
      castMembers: castMembers(item.credits?.cast), logoUrl: logoUrl(item.images?.logos), trailerKey: trailerKey(item.videos?.results),
      collection: item.belongs_to_collection?.id ? { id: Number(item.belongs_to_collection.id), name: item.belongs_to_collection.name ?? '' } : null };
  }

  public async getCollection(collectionId: number): Promise<TitleCollection | null> {
    const params = new URLSearchParams(); if (!this.isAccessToken()) params.set('api_key', this.apiKey);
    const response = await this.request(`https://api.themoviedb.org/3/collection/${encodeURIComponent(String(collectionId))}?${params}`);
    if (!response.ok) return null; const item = await response.json() as any;
    return { id: Number(item.id ?? collectionId), name: item.name ?? '', parts: (item.parts ?? []).map((part: any) => ({ id: String(part.id), title: part.title ?? part.name ?? '',
      year: part.release_date ? Number(part.release_date.slice(0, 4)) : null, posterUrl: part.poster_path ? `${imageBase}/w500${part.poster_path}` : null })) };
  }

  public async getEpisodeDetails(providerId: string, season: number, episode: number): Promise<EpisodeMetadata | null> {
    const params = new URLSearchParams(); if (!this.isAccessToken()) params.set('api_key', this.apiKey);
    const response = await this.request(`https://api.themoviedb.org/3/tv/${encodeURIComponent(providerId)}/season/${season}/episode/${episode}?${params}`);
    if (!response.ok) return null; const item = await response.json() as any;
    return { title: item.name ?? null, overview: item.overview || null, stillUrl: item.still_path ? `https://image.tmdb.org/t/p/w780${item.still_path}` : null, rating: item.vote_average ?? null };
  }

  public async getRecommendations(providerId: string, mediaType: MediaType): Promise<string[]> {
    const params = new URLSearchParams(); if (!this.isAccessToken()) params.set('api_key', this.apiKey);
    const response = await this.request(`https://api.themoviedb.org/3/${mediaType}/${encodeURIComponent(providerId)}/recommendations?${params}`);
    if (!response.ok) throw new Error(`TMDb recommendations failed (${response.status})`);
    return ((await response.json() as any).results ?? []).slice(0, 40).map((item: any) => String(item.id));
  }

  public async getRelatedTitles(providerId: string, mediaType: MediaType): Promise<RelatedTitle[]> {
    const path = `${mediaType}/${encodeURIComponent(providerId)}`;
    const [first, second, similar] = await Promise.all([this.read(`${path}/recommendations`), this.read(`${path}/recommendations`, { page: '2' }), this.read(`${path}/similar`)]);
    return relatedTitles([...(first.results ?? []), ...(second.results ?? [])], similar.results ?? [], mediaType);
  }

  public async getPersonTitles(name: string, knownFor?: { providerId: string; mediaType: MediaType }): Promise<RelatedTitle[]> {
    const credited = knownFor ? personIdNamed(name, (await this.read(`${knownFor.mediaType}/${encodeURIComponent(knownFor.providerId)}/credits`)).cast) : null;
    const personId = credited ?? personIdNamed(name, (await this.read('search/person', { query: name })).results);
    return personId === null ? [] : personTitles((await this.read(`person/${personId}/combined_credits`)).cast ?? []);
  }

  public async getByImdbId(imdbId: string): Promise<MetadataCandidate | null> {
    const params = new URLSearchParams({ external_source: 'imdb_id' }); if (!this.isAccessToken()) params.set('api_key', this.apiKey);
    const response = await this.request(`https://api.themoviedb.org/3/find/${encodeURIComponent(imdbId)}?${params}`);
    if (!response.ok) return null; const found = await response.json() as any;
    const movie = found.movie_results?.[0]; if (movie) return { id: String(movie.id), title: movie.title, year: movie.release_date ? Number(movie.release_date.slice(0, 4)) : null, score: 1, mediaType: 'movie' };
    const show = found.tv_results?.[0]; if (show) return { id: String(show.id), title: show.name, year: show.first_air_date ? Number(show.first_air_date.slice(0, 4)) : null, score: 1, mediaType: 'tv' };
    const episode = found.tv_episode_results?.[0];
    if (episode) {
      const parentShow = await this.getDetails(String(episode.show_id), 'tv');
      if (parentShow && Number.isInteger(episode.season_number) && Number.isInteger(episode.episode_number)) {
        return { id: String(episode.show_id), title: parentShow.title, year: parentShow.year, score: 1, mediaType: 'tv', season: episode.season_number, episode: episode.episode_number };
      }
    }
    return null;
  }

  /** A JSON answer from the TMDb API; throws unless it is a success. */
  private async read(path: string, query: Record<string, string> = {}, signal?: AbortSignal): Promise<any> {
    const params = new URLSearchParams(query); if (!this.isAccessToken()) params.set('api_key', this.apiKey);
    const response = await this.request(`https://api.themoviedb.org/3/${path}?${params}`, signal);
    if (!response.ok) throw new Error(`TMDb request failed (${response.status})`);
    return response.json();
  }

  private isAccessToken(): boolean { return this.apiKey.split('.').length === 3; }
  private request(url: string, signal?: AbortSignal): Promise<Response> {
    const timeout = AbortSignal.timeout(externalRequestTimeoutMs);
    return fetch(url, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout, headers: this.isAccessToken() ? { authorization: `Bearer ${this.apiKey}`, accept: 'application/json' } : { accept: 'application/json' } });
  }
}
