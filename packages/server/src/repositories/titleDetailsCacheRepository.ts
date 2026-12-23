import type Database from 'better-sqlite3';
import type { OutsideRating } from '@ottlib/shared';
import type { MovieMetadata } from '../providers/metadata/MetadataProvider.js';

/** `ratings` is null until a ratings provider answered; an empty list means it has none. */
export interface StoredTitleDetails { details: MovieMetadata; ratings: OutsideRating[] | null; fetchedAt: string }

export class TitleDetailsCacheRepository {
  public constructor(private readonly db: Database.Database) {}

  public get(sourceKey: string): StoredTitleDetails | undefined {
    const row = this.db.prepare('SELECT details_json, ratings_json, fetched_at FROM title_details_cache WHERE source_key = ?')
      .get(sourceKey) as { details_json: string; ratings_json: string | null; fetched_at: string } | undefined;
    return row && {
      details: JSON.parse(row.details_json) as MovieMetadata, fetchedAt: row.fetched_at,
      ratings: row.ratings_json === null ? null : JSON.parse(row.ratings_json) as OutsideRating[]
    };
  }

  /** Stores new details and forgets the old ratings, which are asked for again. */
  public putDetails(sourceKey: string, details: MovieMetadata, fetchedAt: string): void {
    this.db.prepare(`INSERT INTO title_details_cache (source_key, details_json, ratings_json, fetched_at) VALUES (?, ?, NULL, ?)
      ON CONFLICT(source_key) DO UPDATE SET details_json = excluded.details_json, ratings_json = NULL, fetched_at = excluded.fetched_at`)
      .run(sourceKey, JSON.stringify(details), fetchedAt);
  }

  public putRatings(sourceKey: string, ratings: OutsideRating[]): void {
    this.db.prepare('UPDATE title_details_cache SET ratings_json = ? WHERE source_key = ?').run(JSON.stringify(ratings), sourceKey);
  }
}
