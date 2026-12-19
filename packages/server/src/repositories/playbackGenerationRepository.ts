import type Database from 'better-sqlite3';
import type { PlaybackOrder } from '@ottlib/shared';

interface Generation {
  generation: string;
  sequence: number;
  completed: 0 | 1;
  watchedRecorded: 0 | 1;
}

export class PlaybackGenerationRepository {
  public constructor(private readonly db: Database.Database) {}

  public start(movieId: number, profileId: number, generation: string): void {
    this.db.prepare(`INSERT INTO playback_generations (movie_id, profile_id, generation) VALUES (?, ?, ?)
      ON CONFLICT(movie_id, profile_id) DO UPDATE SET generation = excluded.generation, sequence = 0, completed = 0, watched_recorded = 0`)
      .run(movieId, profileId, generation);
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
