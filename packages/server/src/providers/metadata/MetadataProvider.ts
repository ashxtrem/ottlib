import type { CastMember, OutsideRating } from '@ottlib/shared';

export type MediaType = 'movie' | 'tv';
export interface MetadataCandidate { id: string; title: string; year: number | null; score: number; mediaType: MediaType; season?: number; episode?: number }
export interface MovieMetadata {
  providerId: string; title: string; year: number | null; overview: string | null; posterUrl: string | null; backdropUrl: string | null;
  genres: string[]; cast: string[]; rating: number | null; runtime: number | null; imdbId: string | null;
  /** Remote photo urls; only providers with person images fill these. */
  directors?: string[]; castMembers?: CastMember[]; logoUrl?: string | null; collection?: { id: number; name: string } | null; trailerKey?: string | null;
  ratings?: OutsideRating[];
}
export interface CollectionPart { id: string; title: string; year: number | null; posterUrl: string | null }
export interface TitleCollection { id: number; name: string; parts: CollectionPart[] }
/** A title the provider links to another title or to a person. `releaseDate` is ISO, or null when it has none yet. */
export interface RelatedTitle { id: string; mediaType: MediaType; title: string; releaseDate: string | null; posterUrl: string | null; rating: number | null; role: string | null }
export interface DiscoveryQuery { title: string; year: number; mediaType: MediaType }
export interface EpisodeMetadata { title: string; overview: string | null; stillUrl: string | null; rating: number | null }
export interface MetadataProvider {
  name: string;
  searchCandidates(title: string, year?: number, limit?: number): Promise<MetadataCandidate[]>;
  getDetails(providerId: string, mediaType: MediaType, signal?: AbortSignal): Promise<MovieMetadata | null>;
  /** An exact, unambiguous, released, non-adult title. Never choose the nearest search result. */
  identifyReleased?(query: DiscoveryQuery, signal: AbortSignal): Promise<RelatedTitle | null>;
  getByImdbId?(imdbId: string): Promise<MetadataCandidate | null>;
  getEpisodeDetails?(providerId: string, season: number, episode: number): Promise<EpisodeMetadata | null>;
  /** Provider ids of titles viewers of this one also liked, best first. Optional: only some providers have the data. */
  getRecommendations?(providerId: string, mediaType: MediaType): Promise<string[]>;
  /** The titles of a film collection (saga). Optional: only some providers have collections. */
  getCollection?(collectionId: number): Promise<TitleCollection | null>;
  /** Titles like this one with their details, best first. Throws when the provider cannot answer. */
  getRelatedTitles?(providerId: string, mediaType: MediaType): Promise<RelatedTitle[]>;
  /** What a person acts in, best known first. `knownFor` is a title crediting them, which settles who is meant by the name. */
  getPersonTitles?(name: string, knownFor?: { providerId: string; mediaType: MediaType }): Promise<RelatedTitle[]>;
}
