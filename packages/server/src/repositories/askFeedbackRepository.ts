import type Database from 'better-sqlite3';
import type { AskFeedback } from '@ottlib/shared/ask';

export type AskVote = { key: string; title: string; vote: 'like' | 'dislike' };

export class AskFeedbackRepository {
  constructor(private readonly db: Database.Database) {}

  recent(profile: number): AskVote[] {
    return this.db.prepare(`SELECT title_key AS key,title,vote FROM ask_feedback
      WHERE profile_id=? ORDER BY created_at_ms DESC, rowid DESC LIMIT 100`).all(profile) as AskVote[];
  }

  put(profile: number, key: string, title: string, vote: AskFeedback['vote']) {
    if (vote === 'clear') {
      this.db.prepare('DELETE FROM ask_feedback WHERE profile_id=? AND title_key=?').run(profile, key);
      return;
    }
    this.db.prepare(`INSERT INTO ask_feedback(profile_id,title_key,title,vote,created_at_ms) VALUES(?,?,?,?,?)
      ON CONFLICT(profile_id,title_key) DO UPDATE SET vote=excluded.vote,created_at_ms=excluded.created_at_ms,title=excluded.title`)
      .run(profile, key, title, vote, Date.now());
  }

  clear(profile: number) { this.db.prepare('DELETE FROM ask_feedback WHERE profile_id=?').run(profile); }
}
