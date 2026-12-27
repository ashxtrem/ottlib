import type { DiscoveryQuery, RelatedTitle } from './MetadataProvider.js';
import { toRelated } from './tmdbRelated.js';

const name = (text: string) => text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
  .replace(/&/g, ' and ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** Require enough evidence on the search row itself. An ambiguous answer is not a title identity. */
export function identifyReleased(page: unknown, query: DiscoveryQuery, today = new Date().toISOString().slice(0, 10)) {
  const { results, total_pages: pages } = (page ?? {}) as { results?: unknown; total_pages?: number };
  if (!Array.isArray(results) || pages && pages > 1 || !name(query.title)) return null;
  const found = new Map<string, RelatedTitle>();
  for (const row of results) {
    if (row?.adult !== false || !Number.isSafeInteger(row.id) || row.id < 1 ||
      row.media_type !== undefined && row.media_type !== query.mediaType) continue;
    const item = toRelated(row, query.mediaType);
    if (!item || item.title.length > 240 || name(item.title) !== name(query.title)) continue;
    const date = item.releaseDate;
    if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) || Number(date.slice(0, 4)) !== query.year ||
        date > today || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date) continue;
    if (!/^\/[\w.-]+\.(jpg|png|webp)$/i.test(row.poster_path)) item.posterUrl = null;
    found.set(item.id, item);
  }
  return found.size === 1 ? [...found.values()][0] : null;
}
