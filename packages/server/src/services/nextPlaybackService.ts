import { createHash } from 'node:crypto';
import type { QueueIntent, NextDecision } from '@ottlib/shared/catalog';
import type { QueueContext } from '../repositories/playbackGenerationRepository.js';
import type { ProfilePreferenceRepository } from '../repositories/profilePreferenceRepository.js';
import { filenameEpisode } from '../library/filenameEpisode.js';
import type { Movie } from '@ottlib/shared';
import { MovieRepository } from '../repositories/movieRepository.js';
import { ShelfMovieRepository } from '../repositories/shelfMovieRepository.js';
import { PlaybackProgressRepository } from '../repositories/playbackProgressRepository.js';
import { WatchStateRepository } from '../repositories/watchStateRepository.js';

/** Episode order comes from metadata; movie collection order comes from an explicitly selected shelf. */
export class NextPlaybackService {
  public constructor(private readonly movies: MovieRepository, private readonly shelves: ShelfMovieRepository, private readonly progress: PlaybackProgressRepository, private readonly watches: WatchStateRepository, private readonly preferences?: ProfilePreferenceRepository) {}

  private shelfDigest(ids: number[]) {
    return createHash('sha256').update(JSON.stringify(ids)).digest('hex');
  }

  public capture(id: number, profile: number, intent: QueueIntent, shelfId?: number): QueueContext {
    const context: QueueContext = { intent };
    if (intent === 'orderedShelf' && shelfId) {
      context.shelfId = shelfId;
      context.revision = this.shelfDigest(this.shelves.listMovieIds(shelfId));
    }
    context.targetId = this.decide(id,profile,context).target?.id ?? null;
    return context;
  }

  public decide(id: number, profile: number, context: QueueContext): NextDecision {
    const none: NextDecision = { target: null, gap: false, autoplay: false, requiresConfirmation: false, reason: context.intent };
    const current = this.movies.get(id,profile);
    if (!current || current.missing || context.intent === 'single') return none;
    let target: Movie|null = null;
    let gap = false;
    let changed = false;
    const ambiguous = (movie:Movie) => {
      const hint = filenameEpisode(movie.rawFilename);
      return hint===null || Boolean(hint && (hint.episode!==movie.episode || hint.season!==movie.season));
    };
    if (context.intent === 'orderedShelf' && context.shelfId) {
      const ids = this.shelves.listMovieIds(context.shelfId);
      const index = ids.indexOf(id);
      if (index < 0) return { ...none, reason: 'removed', requiresConfirmation: true };
      changed = context.revision !== this.shelfDigest(ids);
      for (const next of ids.slice(index+1)) {
        const candidate = this.movies.get(next,profile);
        if (candidate && !candidate.missing) { target = candidate; break; }
        gap = true;
      }
    } else if (context.intent === 'series') {
      if (!current.showKey || !current.episode || !current.season || current.metadataStatus !== 'matched' ||
          ambiguous(current)) return none;
      target = this.next(id,profile);
      if (target) {
        if (target.showKey !== current.showKey || target.metadataStatus !== 'matched' || ambiguous(target)) return none;
        gap = target.season !== current.season || target.episode !== current.episode+1;
      }
    } else if (context.intent === 'collection' && current.collection) {
      const group = this.movies.list(profile,{collection: current.collection.id,sort:'year'});
      const index = group.findIndex(movie => movie.id === id);
      if (index >= 0) target = group.slice(index+1).find(movie => !movie.missing && (!movie.imdbId || movie.imdbId !== current.imdbId)) ?? null;
    }
    changed ||= context.targetId !== undefined && context.targetId !== (target?.id ?? null);
    const requiresConfirmation = changed || gap || Boolean(target && (target.watched || context.intent === 'collection'));
    const prefs = this.preferences?.get(profile);
    const enabled = context.intent === 'series' ? prefs?.autoplaySeries : prefs?.autoplayShelf;
    return { target, gap, requiresConfirmation, reason: changed ? 'changed' : gap ? 'gap' : context.intent,
      autoplay: Boolean(target && !requiresConfirmation && enabled !== false) };
  }

  public collectionId(id: number, profileId: number, selected?: number): number | undefined {
    const shelf = selected ?? this.progress.get(id, profileId)?.shelfId ?? this.watches.collectionId(id, profileId);
    return shelf !== undefined && this.shelves.listMovieIds(shelf).includes(id) ? shelf : undefined;
  }

  public next(id: number, profileId: number, shelfId?: number): Movie | null {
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
