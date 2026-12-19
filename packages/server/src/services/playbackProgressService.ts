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
  public constructor(private readonly progress: PlaybackProgressRepository, private readonly watches: WatchStateRepository, private readonly nextPlayback?: NextPlaybackService, private readonly history?: PlaybackHistoryService, private readonly generations?: PlaybackGenerationRepository) {}

  public async start<T>(movieId: number, profileId: number, load: () => Promise<T>): Promise<{ source: T; generation: string }> {
    const generations = this.generations;
    if (!generations) throw new Error('Playback generations are unavailable');
    const key = `${profileId}:${movieId}`;
    const starts = this.pendingStarts.get(key) ?? { pending: 0, issued: 0, activated: 0 };
    this.pendingStarts.set(key, starts);
    const order = ++starts.issued;
    const generation = randomUUID();
    starts.pending += 1;
    try {
      const source = await load();
      if (order > starts.activated) {
        generations.start(movieId, profileId, generation);
        starts.activated = order;
      }
      // A superseded start still gets a token so its client cannot fall back to legacy writes.
      return { source, generation };
    } finally {
      starts.pending -= 1;
      if (starts.pending === 0) this.pendingStarts.delete(key);
    }
  }

  public record(movieId: number, viewer: Viewer, update: PlaybackProgressUpdate): PlaybackProgressResult {
    if (!update.order) {
      return this.progress.transaction(() => {
        const watchedRecorded = this.reachedWatchedThreshold(update) && this.finishActiveGeneration(movieId, viewer.profileId);
        return this.saveProgress(movieId, viewer, update, watchedRecorded);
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
      return { ...result, applied: true };
    });
  }

  private reachedWatchedThreshold(update: PlaybackProgressUpdate): boolean {
    return update.positionMs >= update.durationMs * playbackProgressRules.watchedFraction;
  }

  /** A legacy completion still ends the active generation, if any. */
  private finishActiveGeneration(movieId: number, profileId: number): boolean {
    const current = this.generations?.get(movieId, profileId);
    if (current && !current.completed) this.generations?.advance(movieId, profileId, current, true, true);
    return Boolean(current?.watchedRecorded);
  }

  private saveProgress(movieId: number, viewer: Viewer, update: PlaybackProgressUpdate, watchedRecorded: boolean): PlaybackProgressResult {
    const { profileId, deviceId } = viewer;
    const positionMs = Math.min(update.positionMs, update.durationMs);
    const resumedFromMs = this.progress.get(movieId, profileId)?.positionMs ?? 0;
    if (this.reachedWatchedThreshold(update)) {
      // Crossing the threshold records completion once without closing an ordered session to later seeks.
      this.completeTitle(movieId, viewer, update.shelfId, !watchedRecorded);
      if (!watchedRecorded) this.history?.progressSaved(viewer, movieId, { positionMs, completed: true, resumedFromMs });
      return { resumePositionMs: null, watched: true };
    }
    if (positionMs < playbackProgressRules.minimumPositionMs) {
      const existing = this.progress.get(movieId, profileId);
      const collection = this.nextPlayback?.collectionId(movieId, profileId, update.shelfId);
      if (existing?.positionMs === 0 || collection !== undefined) this.progress.set(movieId, profileId, deviceId, 0, update.durationMs, collection);
      else this.progress.clear(movieId, profileId);
    }
    else this.progress.set(movieId, profileId, deviceId, positionMs, update.durationMs, this.nextPlayback?.collectionId(movieId, profileId, update.shelfId));
    if (!watchedRecorded) this.history?.progressSaved(viewer, movieId, { positionMs, completed: false, resumedFromMs });
    return this.result(movieId, profileId);
  }

  private result(movieId: number, profileId: number): PlaybackProgressResult {
    return { resumePositionMs: this.progress.get(movieId, profileId)?.positionMs ?? null, watched: this.watches.get(movieId, profileId) };
  }

  public clear(movieId: number, profileId: number): void {
    this.progress.transaction(() => {
      this.generations?.invalidate(movieId, profileId);
      this.progress.clear(movieId, profileId);
    });
  }

  /** A retry after terminal completion is acknowledged without repeating completion. */
  public complete(movieId: number, viewer: Viewer, shelfId?: number, order?: PlaybackOrder): boolean {
    return this.progress.transaction(() => {
      let watchedRecorded: boolean;
      if (order) {
        const current = this.generations?.get(movieId, viewer.profileId);
        if (current?.generation !== order.generation) return false;
        if (current.completed) return true;
        if (order.sequence <= current.sequence) return false;
        watchedRecorded = Boolean(current.watchedRecorded);
        this.generations?.advance(movieId, viewer.profileId, order, true, true);
      } else {
        watchedRecorded = this.finishActiveGeneration(movieId, viewer.profileId);
      }
      const resumedFromMs = this.progress.get(movieId, viewer.profileId)?.positionMs ?? 0;
      this.completeTitle(movieId, viewer, shelfId, !watchedRecorded);
      if (!watchedRecorded) this.history?.progressSaved(viewer, movieId, { positionMs: null, completed: true, resumedFromMs });
      return true;
    });
  }

  /** Marking a title watched also removes it from "continue watching". */
  public setWatched(movieId: number, viewer: Viewer, watched: boolean): void {
    this.progress.transaction(() => {
      this.generations?.invalidate(movieId, viewer.profileId);
      this.watches.set(movieId, viewer.profileId, watched, viewer.deviceId);
      if (watched) this.progress.clear(movieId, viewer.profileId);
    });
  }

  private completeTitle(movieId: number, viewer: Viewer, shelfId: number | undefined, queueNext: boolean): void {
    const { profileId, deviceId } = viewer;
    this.progress.transaction(() => {
      const collectionId = this.nextPlayback?.collectionId(movieId, profileId, shelfId);
      const next = queueNext ? this.nextPlayback?.next(movieId, profileId, collectionId) : undefined;
      this.watches.set(movieId, profileId, true, deviceId);
      this.progress.clear(movieId, profileId);
      if (collectionId !== undefined) this.watches.setCollection(movieId, profileId, collectionId);
      if (next && !next.watched) this.progress.queue(next.id, profileId, deviceId, next.mediaInfo?.durationMs ?? 1, next.mediaType === 'tv' ? undefined : collectionId);
    });
  }
}
