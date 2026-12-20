import type Database from 'better-sqlite3';
import type { PlaybackOrder } from '@ottlib/shared';

import type { QueueIntent } from '@ottlib/shared/catalog';

export interface QueueContext {
  intent: QueueIntent;
  shelfId?: number;
  revision?: string;
  targetId?: number | null;
  targetEdition?:string;
}
interface Generation {
  generation: string;
  sequence: number;
  completed: 0 | 1;
  watchedRecorded: 0 | 1;
}

export class PlaybackGenerationRepository {
  public constructor(private readonly db: Database.Database) {}

  public start(movieId: number, profileId: number, generation: string, context?: QueueContext): void {
    this.db.prepare(`INSERT INTO playback_generations (movie_id, profile_id, generation, queue_context, activated_ms) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(movie_id, profile_id) DO UPDATE SET generation = excluded.generation, activated_ms=excluded.activated_ms, history_cleared=0, queue_context=excluded.queue_context, sequence = 0, completed = 0, watched_recorded = 0`)
      .run(movieId, profileId, generation, context ? JSON.stringify(context) : null, Date.now());
  }

  public context(movieId: number, profileId: number): QueueContext | undefined {
    const value = this.db.prepare('SELECT queue_context FROM playback_generations WHERE movie_id=? AND profile_id=?').pluck().get(movieId,profileId);
    return typeof value === 'string' ? JSON.parse(value) : undefined;
  }

  public get(movieId: number, profileId: number): Generation | undefined {
    return this.db.prepare(`SELECT generation, sequence, completed, watched_recorded AS watchedRecorded FROM playback_generations
      WHERE movie_id = ? AND profile_id = ?`).get(movieId, profileId) as Generation | undefined;
  }

  public advance(movieId: number, profileId: number, order: PlaybackOrder, completed: boolean, watchedRecorded: boolean): void {
    this.db.prepare('UPDATE playback_generations SET sequence = ?, completed = ?, watched_recorded = ? WHERE movie_id = ? AND profile_id = ?')
      .run(order.sequence, Number(completed), Number(watchedRecorded), movieId, profileId);
  }

  public invalidate(movieId: number, profileId: number): void {
    this.db.prepare('DELETE FROM playback_generations WHERE movie_id = ? AND profile_id = ?').run(movieId, profileId);
  }
}
