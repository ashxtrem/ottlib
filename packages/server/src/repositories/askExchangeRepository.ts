import type Database from 'better-sqlite3';
import type { AskHistoryEntry, AskPick } from '@ottlib/shared/ask';
import { askLimits } from '../config/ask.js';

export type SavedPick = { pickId: string; reason: string } & (
  { kind: 'library'; key: string } | { kind: 'discover'; suggestion: Extract<AskPick, {kind:'discover'}>['suggestion'] }
);
export type SavedExchange = { id: string; conversationId: string; createdAtMs: number; text: string; picks: SavedPick[] };

export function describeExchange({ picks, ...entry }: SavedExchange): AskHistoryEntry {
  const libraryCount = picks.filter(p => p.kind === 'library').length;
  return { ...entry, libraryCount, discoverCount: picks.length - libraryCount };
}

export class AskExchangeRepository {
  constructor(private readonly db: Database.Database) {}

  insert(profile: number, requestId: string, exchange: SavedExchange) {
    this.db.prepare(`INSERT INTO ask_exchanges(id, profile_id, request_id, conversation_id, created_at_ms, prompt, picks)
      VALUES (?,?,?,?,?,?,?)`).run(exchange.id, profile, requestId, exchange.conversationId, exchange.createdAtMs,
        exchange.text, JSON.stringify(exchange.picks));
  }

  hasRequest(profile: number, id: string): boolean {
    return !!this.db.prepare('SELECT 1 FROM ask_exchanges WHERE profile_id=? AND request_id=?').get(profile, id);
  }

  list(profile: number): SavedExchange[] {
    const rows = this.db.prepare(`SELECT id, conversation_id AS conversationId, created_at_ms AS createdAtMs,
      prompt AS text, picks FROM ask_exchanges WHERE profile_id=? ORDER BY created_at_ms DESC, rowid DESC LIMIT ?`)
      .all(profile, askLimits.historyCount) as (Omit<SavedExchange, 'picks'> & { picks: string })[];
    return rows.map(row => ({ ...row, picks: JSON.parse(row.picks) as SavedPick[] }));
  }

  prune(profile: number, now: number) {
    this.db.prepare(`DELETE FROM ask_exchanges WHERE profile_id=? AND (created_at_ms < ? OR id NOT IN
      (SELECT id FROM ask_exchanges WHERE profile_id=? ORDER BY created_at_ms DESC, rowid DESC LIMIT ?))`)
      .run(profile, now - askLimits.historyMs, profile, askLimits.historyCount);
  }

  remove(profile: number, id?: string) {
    return this.db.prepare('DELETE FROM ask_exchanges WHERE profile_id=? AND (? IS NULL OR id=?)')
      .run(profile, id ?? null, id ?? null).changes;
  }
}
