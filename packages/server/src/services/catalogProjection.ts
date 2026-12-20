import { setImmediate } from 'node:timers/promises';
import { displayMovieTitle, filenameEpisode } from '../library/filenameEpisode.js';
import type { CatalogRepository, Evidence } from '../repositories/catalogRepository.js';
import type { CatalogTitleRepository } from '../repositories/catalogTitleRepository.js';
import type { ProfileListRepository } from '../repositories/profileListRepository.js';
import type { CatalogSearchRepository } from '../repositories/catalogSearchRepository.js';

export const normalize = (value: string) => value.normalize('NFKD').replace(/\p{Mark}/gu,'')
  .toLowerCase().replace(/[^\p{Letter}\p{Number}]+/gu,' ').trim();

// One insertion, deletion or substitution, bounded by the caller's candidate budget.
export function nearTitle(a:string,b:string) {
  if (Math.abs(a.length-b.length)>1) return false;
  let i=0;
  while (i<a.length && a[i]===b[i]) i++;
  return a.slice(i+Number(a.length>=b.length))===b.slice(i+Number(b.length>=a.length));
}

function identify(file: Evidence) {
  const source = file.metadata_source?.trim();
  const provider = file.provider_id?.trim();
  const imdb = file.imdb_id?.trim();
  const identity = source && provider ? [source,provider] : imdb ? ['imdb',imdb] : null;
  const hint = filenameEpisode(file.raw_filename);
  if (file.metadata_status === 'matched' && identity) {
    if (file.metadata_media_type === 'movie' && hint===undefined) return { identity: JSON.stringify(['movie',identity]), season:null, episode:null };
    if (file.metadata_media_type === 'tv' && file.season !== null && file.season >= 0 && file.episode && file.episode > 0 && hint !== null &&
        (!hint || hint.episode===file.episode && hint.season===file.season))
      return { identity: JSON.stringify(['series',identity]), season:file.season, episode:file.episode };
  }
  return { identity:'file:'+file.edition, season:null, episode:null };
}

export class CatalogProjection {
  constructor(private readonly files: CatalogRepository, private readonly titles: CatalogTitleRepository,
    private readonly search: CatalogSearchRepository, private readonly lists: ProfileListRepository) {}

  async drain() {
    // Dirty rows are durable checkpoints. No scanner transaction can interleave the read and assignment.
    while (this.drainBatch() === 128) await setImmediate();
  }

  drainBatch() {
    return this.files.transaction(() => {
      const batch = this.files.pending();
      for (const file of batch) {
        const { identity, season, episode } = identify(file);
        const title = normalize(displayMovieTitle(file));
        const unresolved = identity.startsWith('file:');
        const titleId = this.titles.resolve(identity, unresolved ? undefined : file.imdb_id?.trim());
        this.files.project(file.id, titleId, season, episode, title);
        // Only the provisional identity of this unchanged edition can follow its first match.
        if (file.unresolvedTitle && !unresolved) this.lists.transferOrphan(file.unresolvedTitle, titleId);
        this.search.index(file.id,normalize([title,file.title_override,file.metadata_title,file.parsed_title,file.year,file.languages,
          file.metadata_status==='matched'?file.cast_json:null,file.metadata_status==='matched'?file.directors_json:null,file.genres_json,
          file.imdb_id,file.collection_name,episode ? 's'+season+'e'+episode+' s'+String(season).padStart(2,'0')+'e'+String(episode).padStart(2,'0') : ''].join(' ')));
      }
      return batch.length;
    });
  }

  searchIds(q: string) { return this.search.find(normalize(q).split(' ').filter(Boolean).slice(0,10)); }
}
