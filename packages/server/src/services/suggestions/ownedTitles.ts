import { hiddenDisplayTitle } from '@ottlib/shared';
import type { RelatedTitle } from '../../providers/metadata/MetadataProvider.js';
import type { OwnedTitleRow } from '../../repositories/ownedTitleRepository.js';

/** "Amélie" and "Amelie!" compare equal. */
function comparable(title: string): string {
  return title.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/&/g, ' and ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

export function releaseYear(title: Pick<RelatedTitle, 'releaseDate'>): number | null {
  return title.releaseDate ? Number(title.releaseDate.slice(0, 4)) : null;
}

/**
 * Answers whether the library has a provider's title. Titles matched on the same provider compare by id. The rest (another
 * provider, or not matched yet) compare by name: films within a year of each other, shows by name alone.
 */
export function ownedTitleCheck(rows: OwnedTitleRow[], provider: string): (title: RelatedTitle) => boolean {
  const ids = new Set<string>();
  const shows = new Set<string>();
  const films = new Map<string, Array<number | null>>();
  for (const row of rows) {
    if (row.source === provider && row.providerId) { ids.add(`${row.mediaType ?? 'movie'}:${row.providerId}`); continue; }
    if (row.mediaType === 'tv' || row.season !== null) { shows.add(comparable(hiddenDisplayTitle(row.title, 'show'))); continue; }
    const name = comparable(row.title);
    films.set(name, [...(films.get(name) ?? []), row.year]);
  }
  return (title) => {
    if (ids.has(`${title.mediaType}:${title.id}`)) return true;
    const name = comparable(title.title);
    if (title.mediaType === 'tv') return shows.has(name);
    const year = releaseYear(title);
    return (films.get(name) ?? []).some((owned) => owned === null || year === null || Math.abs(owned - year) <= 1);
  };
}
