import type { HistoryItem } from '@ottlib/shared/household';
import type Database from 'better-sqlite3';
import type { PlayMethod } from '@ottlib/shared';

export interface PlaybackHistoryEntry {
  id: number; profileId: number; movieId: number; deviceId: string | null; method: PlayMethod;
  startedAt: string; endedAt: string | null; startPositionMs: number; endPositionMs: number | null; completed: boolean;
}

interface HistoryRow extends Omit<PlaybackHistoryEntry, 'completed'> { completed: number }

export interface StartPlayback { profileId: number; movieId: number; deviceId: string | null; method: PlayMethod; startPositionMs: number }
export interface FinishPlayback { endPositionMs: number; endedAt: string; completed: boolean }

/** One row per playback session a profile starts; finished when the player reports back. */
export class PlaybackHistoryRepository {
  public constructor(private readonly db: Database.Database) {}

  recent(profile:number,from:string,to:string) {
    return this.db.prepare(`SELECT movie_id AS movieId,coalesce(title_override,metadata_title,parsed_title) AS title,
        started_at AS startedAt,completed,viewed_ms AS viewedMs,method
      FROM playback_history h JOIN movies m ON m.id=h.movie_id
      WHERE profile_id=? AND displaced_origin IS NULL AND started_at>=? AND started_at<?
        AND (ended_at IS NOT NULL OR viewed_ms>0 OR method<>'android_app')
      ORDER BY started_at DESC,h.id DESC`).iterate(profile,from,to) as IterableIterator<Omit<HistoryItem,'completed'> & {completed:number}>;
  }

  clear(profile:number) {
    this.db.transaction(()=>{
      // A late heartbeat, save or completion may still update progress but cannot reopen cleared history.
      this.db.prepare('UPDATE playback_generations SET history_cleared=1 WHERE profile_id=?').run(profile);
      this.db.prepare('DELETE FROM playback_history WHERE profile_id=?').run(profile);
    })();
  }

  generation(input:StartPlayback, generation:string) {
    if (this.db.prepare(`SELECT 1 FROM playback_generations WHERE profile_id=? AND movie_id=?
      AND generation=? AND history_cleared=1`).get(input.profileId,input.movieId,generation)) return;
    const existing=this.db.prepare('SELECT id FROM playback_history WHERE generation=? AND displaced_origin IS NULL').pluck().get(generation);
    if (existing) return Number(existing);
    const id=this.start(input);
    this.db.prepare('UPDATE playback_history SET generation=? WHERE id=?').run(generation,id);
    return id;
  }

  activity(profile:number,movie:number,generation:string,playedMs:number,deviceId:string|null) {
    const active=this.db.prepare(`SELECT activated_ms FROM playback_generations
      WHERE profile_id=? AND movie_id=? AND generation=? AND completed=0 AND history_cleared=0`).get(profile,movie,generation) as
      {activated_ms:number|null}|undefined;
    if (!active?.activated_ms) return false;
    if (playedMs>Date.now()-active.activated_ms+1000) return false;
    if (playedMs===0) return true;
    const id=this.generation({profileId:profile,movieId:movie,deviceId,startPositionMs:0,method:'android_app'},generation);
    if (!id) return false;
    this.db.prepare('UPDATE playback_history SET viewed_ms=max(viewed_ms,?) WHERE id=?').run(playedMs,id);
    return true;
  }

  public start(input: StartPlayback): number {
    const result = this.db.prepare(`INSERT INTO playback_history (profile_id, movie_id, device_id, method, started_at, start_position_ms)
      VALUES (?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), ?)`).run(input.profileId, input.movieId, input.deviceId, input.method, input.startPositionMs);
    return Number(result.lastInsertRowid);
  }

  /** The most recent unfinished session for this title that started at or after `sinceIso`. */
  public latestOpen(profileId: number, movieId: number, sinceIso: string): PlaybackHistoryEntry | null {
    return this.latestWhere('ended_at IS NULL', profileId, movieId, sinceIso);
  }

  /** The most recent session not yet watched to the end (ended or not) that started at or after `sinceIso`. */
  public latestIncomplete(profileId: number, movieId: number, sinceIso: string): PlaybackHistoryEntry | null {
    return this.latestWhere('completed = 0', profileId, movieId, sinceIso);
  }

  public finish(id: number, result: FinishPlayback): void {
    this.db.prepare('UPDATE playback_history SET end_position_ms = ?, ended_at = ?, completed = ? WHERE id = ? AND displaced_origin IS NULL')
      .run(result.endPositionMs, result.endedAt, result.completed ? 1 : 0, id);
  }

  public countFor(profileId: number, movieId: number): number {
    return (this.db.prepare('SELECT COUNT(*) AS count FROM playback_history WHERE displaced_origin IS NULL AND profile_id = ? AND movie_id = ?').get(profileId, movieId) as { count: number }).count;
  }

  public lastPlayedAt(profileId: number, movieId: number): string | null {
    const row = this.db.prepare('SELECT MAX(started_at) AS lastPlayedAt FROM playback_history WHERE displaced_origin IS NULL AND profile_id = ? AND movie_id = ?').get(profileId, movieId) as { lastPlayedAt: string | null };
    return row.lastPlayedAt;
  }

  private latestWhere(condition: 'ended_at IS NULL' | 'completed = 0', profileId: number, movieId: number, sinceIso: string): PlaybackHistoryEntry | null {
    const row = this.db.prepare(`SELECT id, profile_id AS profileId, movie_id AS movieId, device_id AS deviceId, method, started_at AS startedAt, ended_at AS endedAt,
        start_position_ms AS startPositionMs, end_position_ms AS endPositionMs, completed
      FROM playback_history WHERE displaced_origin IS NULL AND profile_id = ? AND movie_id = ? AND generation IS NULL AND ${condition} AND started_at >= ?
      ORDER BY started_at DESC, id DESC LIMIT 1`).get(profileId, movieId, sinceIso) as HistoryRow | undefined;
    return row ? { ...row, completed: row.completed === 1 } : null;
  }
}
