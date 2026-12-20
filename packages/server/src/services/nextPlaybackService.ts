import { createHash } from 'node:crypto';
import type { QueueIntent, NextDecision } from '@ottlib/shared/catalog';
import type { QueueContext } from '../repositories/playbackGenerationRepository.js';
import type { ProfilePreferenceRepository } from '../repositories/profilePreferenceRepository.js';
import type { CatalogRepository } from '../repositories/catalogRepository.js';
import type { CatalogProjection } from './catalogProjection.js';
import type { Movie } from '@ottlib/shared';
import { MovieRepository } from '../repositories/movieRepository.js';
import { ShelfMovieRepository } from '../repositories/shelfMovieRepository.js';
import { PlaybackProgressRepository } from '../repositories/playbackProgressRepository.js';
import { WatchStateRepository } from '../repositories/watchStateRepository.js';

/** Episode order comes from metadata; movie collection order comes from an explicitly selected shelf. */
export class NextPlaybackService {
  public constructor(private readonly movies: MovieRepository, private readonly shelves: ShelfMovieRepository, private readonly progress: PlaybackProgressRepository, private readonly watches: WatchStateRepository, private readonly preferences?: ProfilePreferenceRepository,
    private readonly catalog?:CatalogRepository,private readonly projection?:CatalogProjection,private readonly restricted:(id:number)=>boolean=()=>false) {}

  async drainProjection() { await this.projection?.drain(); }

  private shelfDigest(ids: number[]) {
    return createHash('sha256').update(JSON.stringify(ids)).digest('hex');
  }

  public capture(id: number, profile: number, intent: QueueIntent, shelfId?: number): QueueContext {
    if (this.restricted(profile)) return {intent:'single'};
    if (intent==='resume') {
      const persisted=this.progress.context(id,profile);
      if (!persisted) return {intent:'single'};
      if (persisted.targetId!==undefined) return persisted;
      const next=this.decide(id,profile,persisted).target;
      return {...persisted,targetId:next?.id ?? null,targetEdition:next && this.catalog?.edition(next.id) || undefined};
    }
    const context: QueueContext = { intent };
    if (intent === 'orderedShelf' && shelfId) {
      context.shelfId = shelfId;
      context.revision = this.shelfDigest(this.shelves.listMovieIds(shelfId));
    }
    context.targetId = this.decide(id,profile,context).target?.id ?? null;
    if (context.targetId) context.targetEdition=this.catalog?.edition(context.targetId);
    return context;
  }

  public decide(id: number, profile: number, context: QueueContext): NextDecision {
    const effective={intent:context.intent,shelfId:context.intent==='orderedShelf' ? context.shelfId ?? null : null};
    const none: NextDecision = { ...effective,target: null, gap: false, autoplay: false, requiresConfirmation: false, reason: context.intent };
    if (this.restricted(profile)) return none;
    const current = this.movies.get(id,profile);
    if (!current || current.missing || context.intent === 'single') return none;
    let target: Movie|null = null;
    let gap = false;
    let changed = false;
    let uncertain=false;
    if (context.intent === 'orderedShelf' && context.shelfId) {
      const ids = this.shelves.listMovieIds(context.shelfId);
      const index = ids.indexOf(id);
      if (index < 0) return { ...none, reason: 'removed', requiresConfirmation: true };
      changed = context.revision !== this.shelfDigest(ids);
      const peers=new Set(this.catalog?.peers(id));
      for (const next of ids.slice(index+1)) {
        if (next===id || peers.has(next)) continue;
        const candidate = this.movies.get(next,profile);
        if (candidate && !candidate.missing) { target = candidate; break; }
        gap = true;
      }
    } else if (context.intent === 'series') {
      const candidates=this.catalog?.successors(id,profile) ?? [];
      const currentEdition=this.catalog?.edition(id);
      const first=candidates.find(f=>!f.missing && f.edition!==currentEdition);
      if (first) {
        const work=candidates.filter(f=>f.season===first.season && f.episode===first.episode);
        const resume=work.find(f=>f.position);
        const selected=work.find(f=>!f.missing && f.edition===resume?.edition) ?? first;
        target=this.movies.get(selected.id,profile) ?? null;
        gap=first.currentSeason!==first.season || first.episode!==first.currentEpisode+1;
        uncertain=work.some(f=>f.watched) || (resume ? selected.edition!==resume.edition :
          new Set(work.map(f=>f.edition)).size>1);
      } else if (candidates.length) gap=true;
    } else if (context.intent === 'collection' && current.collection) {
      const group = this.movies.list(profile,{collection: current.collection.id,sort:'year'});
      const index = group.findIndex(movie => movie.id === id);
      if (index >= 0) target = group.slice(index+1).find(movie => !movie.missing &&
        !this.catalog?.verified(id,movie.id) && (!movie.imdbId || movie.imdbId !== current.imdbId)) ?? null;
    }
    changed ||= context.targetId !== undefined && context.targetId !== (target?.id ?? null);
    if (target && context.targetEdition && context.targetEdition!==this.catalog?.edition(target.id)) changed=true;
    const requiresConfirmation = changed || gap || uncertain || Boolean(target && (target.watched || context.intent === 'collection'));
    const prefs = this.preferences?.get(profile);
    const enabled = context.intent === 'series' ? prefs?.autoplaySeries : prefs?.autoplayShelf;
    return { ...effective,target, gap, requiresConfirmation, reason: changed ? 'changed' : gap ? 'gap' : uncertain ? 'edition' : context.intent,
      autoplay: Boolean(target && !requiresConfirmation && enabled !== false) };
  }

  public collectionId(id: number, profileId: number, selected?: number): number | undefined {
    if (this.restricted(profileId)) return undefined;
    const shelf = selected ?? this.progress.get(id, profileId)?.shelfId ?? this.watches.collectionId(id, profileId);
    return shelf !== undefined && this.shelves.listMovieIds(shelf).includes(id) ? shelf : undefined;
  }

  public next(id: number, profileId: number, shelfId?: number): Movie | null {
    if (this.restricted(profileId)) return null;
    const current = this.movies.get(id, profileId);
    if (!current) return null;
    if (current.mediaType === 'tv') {
      const nextId = this.movies.nextEpisodeId(id);
      return nextId === undefined ? null : this.movies.get(nextId, profileId) ?? null;
    }
    shelfId = this.collectionId(id, profileId, shelfId);
    if (shelfId === undefined) return null;
    const ids = this.shelves.listMovieIds(shelfId);
    const index = ids.indexOf(id);
    if (index < 0) return null;
    return this.movies.listByIds(ids.slice(index + 1), profileId).find(movie => !movie.missing) ?? null;
  }
}
