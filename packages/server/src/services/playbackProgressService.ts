import type { CatalogRepository } from '../repositories/catalogRepository.js';
import type { QueueIntent } from '@ottlib/shared/catalog';
import type { QueueContext } from '../repositories/playbackGenerationRepository.js';
import { randomUUID } from 'node:crypto';
import type { PlaybackOrder, PlaybackProgressResult, PlaybackProgressUpdate } from '@ottlib/shared';
import { playbackProgressRules } from '../config/defaults.js';
import type { PlaybackGenerationRepository } from '../repositories/playbackGenerationRepository.js';
import { PlaybackProgressRepository } from '../repositories/playbackProgressRepository.js';
import { WatchStateRepository } from '../repositories/watchStateRepository.js';
import type { NextPlaybackService } from './nextPlaybackService.js';
import type { PlaybackHistoryService } from './playbackHistoryService.js';
import type { Viewer } from './viewer.js';

/** Progress and watched marks belong to the viewer's profile; the viewer's device is kept as the last device. */
export class PlaybackProgressService {
  private readonly pendingStarts = new Map<string, { pending: number; issued: number; activated: number }>();
  public constructor(private readonly progress: PlaybackProgressRepository, private readonly watches: WatchStateRepository, private readonly nextPlayback?: NextPlaybackService, private readonly history?: PlaybackHistoryService, private readonly generations?: PlaybackGenerationRepository, private readonly catalog?: CatalogRepository) {}

  public async start<T>(movieId: number, profileId: number, load: () => Promise<T>, intent?: QueueIntent, shelfId?: number): Promise<{ source: T; generation: string }> {
    const generations = this.generations;
    if (!generations) throw new Error('Playback generations are unavailable');
    const timeline = this.catalog?.edition(movieId);
    const key = `${profileId}:${timeline ?? movieId}`;
    const starts = this.pendingStarts.get(key) ?? { pending: 0, issued: 0, activated: 0 };
    this.pendingStarts.set(key, starts);
    const order = ++starts.issued;
    const generation = randomUUID();

    starts.pending += 1;
    try {
      if (intent==='series' || intent==='resume') await this.nextPlayback?.drainProjection();
      const context = intent && this.nextPlayback?.capture(movieId,profileId,intent,shelfId);
      const source = await load();
      if (order > starts.activated && this.catalog?.edition(movieId) === timeline) {
        this.progress.transaction(() => {
          for (const peer of this.catalog?.peers(movieId) ?? []) generations.invalidate(peer,profileId);
          generations.start(movieId, profileId, generation, context);
          if (context) {
            this.progress.saveContext(movieId,profileId,context,this.shelf(movieId,profileId,context));
            this.watches.setCollection(movieId,profileId,this.shelf(movieId,profileId,context) ?? null);
            this.catalog?.mirror(movieId,profileId);
          }
        });
        starts.activated = order;
      }
      // A superseded start still gets a token so its client cannot fall back to legacy writes.
      return { source, generation };
    } finally {
      starts.pending -= 1;
      if (starts.pending === 0) this.pendingStarts.delete(key);
    }
  }

  private shelf(movieId:number,profile:number,context:QueueContext) {
    return context.intent==='orderedShelf' && context.shelfId
      ? this.nextPlayback?.collectionId(movieId,profile,context.shelfId) : undefined;
  }

  public decisionContext(movieId: number, profileId: number, generation?: string): QueueContext | undefined {
    if (generation && generation !== this.generations?.get(movieId,profileId)?.generation) return undefined;
    const existing=this.progress.context(movieId,profileId);
    if (!generation && existing && this.progress.get(movieId,profileId)?.positionMs===0) return existing;
    return this.generations?.context(movieId,profileId) ?? (!generation ? existing : undefined);
  }

  public record(movieId: number, viewer: Viewer, update: PlaybackProgressUpdate): PlaybackProgressResult {
    if (!update.order) {
      return this.progress.transaction(() => {
        if (this.reachedWatchedThreshold(update)) this.finishActiveGeneration(movieId, viewer.profileId);
        for (const peer of this.catalog?.peers(movieId) ?? []) this.generations?.invalidate(peer,viewer.profileId);
        const result = this.saveProgress(movieId, viewer, update, false);
        this.catalog?.mirror(movieId,viewer.profileId);
        return result;
      });
    }
    const order = update.order;
    return this.progress.transaction(() => {
      const current = this.generations?.get(movieId, viewer.profileId);
      if (current?.generation !== order.generation || current.completed || order.sequence <= current.sequence) {
        return { ...this.result(movieId, viewer.profileId), applied: false };
      }
      const result = this.saveProgress(movieId, viewer, update, Boolean(current.watchedRecorded));
      this.generations?.advance(movieId, viewer.profileId, order, false, Boolean(current.watchedRecorded) || this.reachedWatchedThreshold(update));
      this.catalog?.mirror(movieId,viewer.profileId);
      return { ...result, applied: true };
    });
  }

  public async prepareDecision(movieId:number,profile:number,update?:PlaybackProgressUpdate) {
    if (update && !this.reachedWatchedThreshold(update)) return;
    if (this.generations?.context(movieId,profile)?.intent==='series') await this.nextPlayback?.drainProjection();
  }

  private reachedWatchedThreshold(update: PlaybackProgressUpdate): boolean {
    return update.positionMs >= update.durationMs * playbackProgressRules.watchedFraction;
  }

  /** A legacy completion still ends the active generation, if any. */
  private finishActiveGeneration(movieId: number, profileId: number): void {
    const current = this.generations?.get(movieId, profileId);
    if (current && !current.completed) this.generations?.advance(movieId, profileId, current, true, true);
  }

  private saveProgress(movieId: number, viewer: Viewer, update: PlaybackProgressUpdate, watchedRecorded: boolean): PlaybackProgressResult {
    const { profileId, deviceId } = viewer;
    const context = update.order ? this.generations?.context(movieId,profileId) : undefined;
    const positionMs = Math.min(update.positionMs, update.durationMs);
    const resumedFromMs = this.progress.get(movieId, profileId)?.positionMs ?? 0;
    if (this.reachedWatchedThreshold(update)) {
      // Crossing the threshold records completion once without closing an ordered session to later seeks.
      this.completeTitle(movieId, viewer, update.shelfId, !watchedRecorded, context);
      if (!watchedRecorded) this.history?.progressSaved(viewer, movieId, { positionMs, completed: true, resumedFromMs },update.order?.generation);
      return { resumePositionMs: null, watched: true };
    }
    if (positionMs < playbackProgressRules.minimumPositionMs) {
      const existing = this.progress.get(movieId, profileId);
      const collection = context ? this.shelf(movieId,profileId,context) : this.nextPlayback?.collectionId(movieId, profileId, update.shelfId);
      if (existing?.positionMs === 0 || collection !== undefined) this.progress.set(movieId, profileId, deviceId, 0, update.durationMs, collection);
      else this.progress.clear(movieId, profileId);
    }
    else this.progress.set(movieId, profileId, deviceId, positionMs, update.durationMs, context ? this.shelf(movieId,profileId,context) : this.nextPlayback?.collectionId(movieId, profileId, update.shelfId));
    if (context) this.progress.saveContext(movieId,profileId,context,this.shelf(movieId,profileId,context));
    if (!watchedRecorded) this.history?.progressSaved(viewer, movieId, { positionMs, completed: false, resumedFromMs },update.order?.generation);
    return this.result(movieId, profileId);
  }

  private result(movieId: number, profileId: number): PlaybackProgressResult {
    return { resumePositionMs: this.progress.get(movieId, profileId)?.positionMs ?? null, watched: this.watches.get(movieId, profileId) };
  }

  public clear(movieId: number, profileId: number): void {
    this.progress.transaction(() => {
      this.generations?.invalidate(movieId, profileId);
      for (const peer of this.catalog?.peers(movieId) ?? []) this.generations?.invalidate(peer,profileId);
      this.progress.clear(movieId, profileId);
      this.catalog?.mirror(movieId,profileId);
    });
  }

  /** A retry after terminal completion is acknowledged without repeating completion. */
  public complete(movieId: number, viewer: Viewer, shelfId?: number, order?: PlaybackOrder): boolean {
    return this.progress.transaction(() => {
      let watchedRecorded = false;
      if (order) {
        const current = this.generations?.get(movieId, viewer.profileId);
        if (current?.generation !== order.generation) return false;
        if (current.completed) return true;
        if (order.sequence <= current.sequence) return false;
        watchedRecorded = Boolean(current.watchedRecorded);
        this.generations?.advance(movieId, viewer.profileId, order, true, true);
      } else {
        this.finishActiveGeneration(movieId, viewer.profileId);
        for (const peer of this.catalog?.peers(movieId) ?? []) this.generations?.invalidate(peer,viewer.profileId);
      }
      const resumedFromMs = this.progress.get(movieId, viewer.profileId)?.positionMs ?? 0;
      this.completeTitle(movieId, viewer, shelfId, !watchedRecorded, order ? this.generations?.context(movieId, viewer.profileId) : undefined);
      if (!watchedRecorded) this.history?.progressSaved(viewer, movieId, { positionMs: null, completed: true, resumedFromMs },order?.generation);
      this.catalog?.mirror(movieId,viewer.profileId);
      return true;
    });
  }

  /** Marking a title watched also removes it from "continue watching". */
  public setWatched(movieId: number, viewer: Viewer, watched: boolean): void {
    this.progress.transaction(() => {
      this.generations?.invalidate(movieId, viewer.profileId);
      this.watches.set(movieId, viewer.profileId, watched, viewer.deviceId);
      for (const peer of this.catalog?.peers(movieId) ?? []) this.generations?.invalidate(peer,viewer.profileId);
      if (watched) this.progress.clear(movieId, viewer.profileId);
      this.catalog?.mirror(movieId,viewer.profileId);
    });
  }

  private completeTitle(movieId: number, viewer: Viewer, shelfId: number | undefined, queueNext: boolean, context?: QueueContext): void {
    const { profileId, deviceId } = viewer;
    this.progress.transaction(() => {
      const collectionId = context ? this.shelf(movieId,profileId,context) : this.nextPlayback?.collectionId(movieId, profileId, shelfId);
      const decision = queueNext && context ? this.nextPlayback?.decide(movieId,profileId,context) : undefined;
      const next = context ? (decision?.requiresConfirmation ? null : decision?.target)
        : queueNext ? this.nextPlayback?.next(movieId, profileId, collectionId) : undefined;
      this.watches.set(movieId, profileId, true, deviceId);
      this.progress.clear(movieId, profileId);
      if (collectionId !== undefined) this.watches.setCollection(movieId, profileId, collectionId);
      if (next && next.id!==movieId && !this.catalog?.verified(movieId,next.id) &&
          !next.watched && !this.progress.get(next.id,profileId)) {
        this.progress.queue(next.id, profileId, deviceId, next.mediaInfo?.durationMs ?? 1, !context && next.mediaType === 'tv' ? undefined : collectionId);
        if (context) this.progress.saveContext(next.id,profileId,{ ...context, targetId: undefined,targetEdition:undefined },collectionId);
        this.catalog?.mirror(next.id,profileId);
      }
    });
  }
}
