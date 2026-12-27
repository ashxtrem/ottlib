import type { MediaType, RelatedTitle } from './MetadataProvider.js';

const posterBase = 'https://image.tmdb.org/t/p/w342';
const storedLimit = 60;
/** TMDb's "similar" list is loose; only titles enough people rated are worth suggesting. */
const similarMinVotes = 50;
/** Fewer episodes than this is a guest spot, not a show the person is in. */
const minTvEpisodes = 3;
const newsGenre = 10763;
const realityGenre = 10764;
const talkGenre = 10767;
const nonActingGenres = new Set([newsGenre, realityGenre, talkGenre]);
const asThemselves = /^(self|himself|herself|themselves|themself)\b|archive footage/i;

export function toRelated(item: any, mediaType: MediaType, role: string | null = null): RelatedTitle | null {
  const title = mediaType === 'movie' ? item?.title : item?.name;
  if (!item?.id || typeof title !== 'string' || !title.trim() || item.adult) return null;
  return {
    id: String(item.id), mediaType, title: title.trim(), releaseDate: (mediaType === 'movie' ? item.release_date : item.first_air_date) || null,
    posterUrl: item.poster_path ? `${posterBase}${item.poster_path}` : null, rating: item.vote_count > 0 && typeof item.vote_average === 'number' ? item.vote_average : null, role
  };
}

function unique(titles: Array<RelatedTitle | null>): RelatedTitle[] {
  const seen = new Set<string>();
  return titles.filter((title): title is RelatedTitle => {
    if (!title || seen.has(`${title.mediaType}:${title.id}`)) return false;
    seen.add(`${title.mediaType}:${title.id}`);
    return true;
  }).slice(0, storedLimit);
}

/** Recommendations in TMDb's order, then well-rated similar titles. */
export function relatedTitles(recommended: any[], similar: any[], mediaType: MediaType): RelatedTitle[] {
  const known = similar.filter((item) => (item?.vote_count ?? 0) >= similarMinVotes);
  return unique([...recommended, ...known].map((item) => toRelated(item, mediaType)));
}

/** A person's acting credits, most-voted first, without talk shows, appearances as themselves and guest spots. */
export function personTitles(cast: any[]): RelatedTitle[] {
  const acting = cast.filter((credit) => {
    if (credit?.media_type !== 'movie' && credit?.media_type !== 'tv') return false;
    if (asThemselves.test(credit.character ?? '')) return false;
    if ((credit.genre_ids ?? []).some((genre: number) => nonActingGenres.has(genre))) return false;
    return credit.media_type === 'movie' || (credit.episode_count ?? 0) >= minTvEpisodes;
  });
  return unique(acting.sort((a, b) => (b.vote_count ?? 0) - (a.vote_count ?? 0)).map((credit) => toRelated(credit, credit.media_type, credit.character?.trim() || null)));
}

/** The id of the person with exactly this name; the first one wins (credits are in billing order, search in popularity order). */
export function personIdNamed(name: string, people: any[] | undefined): number | null {
  const wanted = name.trim().toLowerCase();
  return (people ?? []).find((person) => person?.name?.trim().toLowerCase() === wanted)?.id ?? null;
}
