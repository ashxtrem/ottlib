import type { History, historyQuerySchema } from '@ottlib/shared/household';
import type { z } from 'zod';
import { ProfileError } from './profileError.js';
import type { PlayMethod } from '@ottlib/shared';
import type { PlaybackHistoryRepository } from '../repositories/playbackHistoryRepository.js';
import type { PlaybackProgressRepository } from '../repositories/playbackProgressRepository.js';
import type { Viewer } from './viewer.js';

/** A progress save belongs to a play started at most this long ago; older plays are left as they ended. */
const sessionWindowMs = 12 * 60 * 60 * 1000;

export interface ProgressSaved {
  /** Where playback is now; null when the player only said it finished. */
  positionMs: number | null;
  /** Whether the save reached the watched threshold. */
  completed: boolean;
  /** The resume point before this save, used as the start of a play the client never announced. */
  resumedFromMs: number;
}

/** Play history per profile: a row per play, finished by the progress saves that follow it. */
export class PlaybackHistoryService {
  public constructor(private readonly history: PlaybackHistoryRepository, private readonly progress: PlaybackProgressRepository, private readonly now: () => Date = () => new Date(),private readonly trackGeneration=false) {}

  recent(profile:number,query:z.infer<typeof historyQuerySchema>,allowed:(p:number,id:number)=>boolean):History {
    const from=new Date(query.fromMs ?? 0).toISOString();
    const to=query.toMs===undefined ? 'Z' : new Date(query.toMs).toISOString();
    const result:History={items:[],total:0,viewedMs:0,completed:0,handoffs:0};
    for (const row of this.history.recent(profile,from,to)) {
      if (!allowed(profile,row.movieId)) continue;
      const completed=row.method==='android_app' && Boolean(row.completed);
      if (result.total>=query.offset && result.items.length<query.limit) result.items.push({...row,completed});
      result.total++;
      result.viewedMs+=row.viewedMs;
      if (completed) result.completed++;
      if (row.method!=='android_app') result.handoffs++;
    }
    return result;
  }

  clear(profile:number) { this.history.clear(profile); }

  report(viewer:Viewer,movie:number,generation:string,playedMs:number) {
    if (!this.history.activity(viewer.profileId,movie,generation,playedMs,viewer.deviceId))
      throw new ProfileError(409,'Stale generation or invalid playing time.');
  }

  /** Records a play handed off to a player; it starts from `positionMs`, else the profile's resume point. */
  public start(viewer: Viewer, movieId: number, method: PlayMethod, positionMs?: number): number {
    const startPositionMs = positionMs ?? this.progress.get(movieId, viewer.profileId)?.positionMs ?? 0;
    return this.history.start({ profileId: viewer.profileId, movieId, deviceId: viewer.deviceId, method, startPositionMs });
  }

  /**
   * Moves the play this progress belongs to: the latest open play from the last 12 h, else the latest one in that window
   * not yet watched to the end (a play earlier saves already finished). Without one, the save opens an `android_app` play,
   * since the Android app reports progress but does not announce plays yet.
   */
  public progressSaved(viewer: Viewer, movieId: number, saved: ProgressSaved,generation?:string): void {
    const now = this.now();
    if (this.trackGeneration && generation) {
      const id=this.history.generation({profileId:viewer.profileId,movieId,deviceId:viewer.deviceId,
        method:'android_app',startPositionMs:saved.resumedFromMs},generation);
      if (id===undefined) return;
      this.history.finish(id,{endPositionMs:saved.positionMs ?? saved.resumedFromMs,endedAt:now.toISOString(),completed:saved.completed});
      return;
    }
    const since = new Date(now.getTime() - sessionWindowMs).toISOString();
    const play = this.history.latestOpen(viewer.profileId, movieId, since) ?? this.history.latestIncomplete(viewer.profileId, movieId, since);
    const id = play?.id ?? this.history.start({ profileId: viewer.profileId, movieId, deviceId: viewer.deviceId, method: 'android_app', startPositionMs: saved.resumedFromMs });
    const endPositionMs = saved.positionMs ?? play?.endPositionMs ?? play?.startPositionMs ?? saved.resumedFromMs;
    this.history.finish(id, { endPositionMs, endedAt: now.toISOString(), completed: saved.completed });
  }
}
