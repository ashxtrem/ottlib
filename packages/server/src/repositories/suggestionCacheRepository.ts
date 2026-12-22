import type Database from 'better-sqlite3';
import type { RelatedTitle } from '../providers/metadata/MetadataProvider.js';

export type SuggestionKind = 'related' | 'person';
export interface StoredSuggestions { titles: RelatedTitle[]; fetchedAt: string }

export class SuggestionCacheRepository {
  public constructor(private readonly db: Database.Database) {}

  public get(kind: SuggestionKind, sourceKey: string): StoredSuggestions | undefined {
    const row = this.db.prepare('SELECT titles_json, fetched_at FROM suggestion_cache WHERE kind = ? AND source_key = ?')
      .get(kind, sourceKey) as { titles_json: string; fetched_at: string } | undefined;
    return row && { titles: JSON.parse(row.titles_json) as RelatedTitle[], fetchedAt: row.fetched_at };
  }

  public put(kind: SuggestionKind, sourceKey: string, titles: RelatedTitle[], fetchedAt: string): void {
    this.db.prepare(`INSERT INTO suggestion_cache (kind, source_key, titles_json, fetched_at) VALUES (?, ?, ?, ?)
      ON CONFLICT(kind, source_key) DO UPDATE SET titles_json = excluded.titles_json, fetched_at = excluded.fetched_at`)
      .run(kind, sourceKey, JSON.stringify(titles), fetchedAt);
  }
}
