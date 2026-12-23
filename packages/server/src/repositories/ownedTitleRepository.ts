import type Database from 'better-sqlite3';

export interface OwnedTitleRow { title: string; year: number | null; mediaType: 'movie' | 'tv' | null; season: number | null; source: string | null; providerId: string | null }
/** The provider's own id of a library title. */
export interface TitleSourceRow { source: string | null; providerId: string | null; mediaType: 'movie' | 'tv' | null }

/** What the library has, for telling apart titles it lacks. Files that are offline still count as owned. */
export class OwnedTitleRepository {
  public constructor(private readonly db: Database.Database) {}

  public list(): OwnedTitleRow[] {
    return this.db.prepare(`SELECT DISTINCT COALESCE(metadata_title, parsed_title) AS title, COALESCE(metadata_year, parsed_year) AS year,
      metadata_media_type AS mediaType, season, metadata_source AS source, provider_id AS providerId FROM movies`).all() as OwnedTitleRow[];
  }

  public source(movieId: number): TitleSourceRow | undefined {
    return this.db.prepare('SELECT metadata_source AS source, provider_id AS providerId, metadata_media_type AS mediaType FROM movies WHERE id = ?').get(movieId) as TitleSourceRow | undefined;
  }

  /** Which of these people a title in the library credits, in lower case. */
  public creditedNames(names: string[]): Set<string> {
    if (!names.length) return new Set();
    const rows = this.db.prepare(`SELECT DISTINCT credit.value AS name FROM movies, json_each(movies.cast_json) AS credit
      WHERE credit.value COLLATE NOCASE IN (SELECT value FROM json_each(?))`).all(JSON.stringify(names)) as Array<{ name: string }>;
    return new Set(rows.map((row) => row.name.toLowerCase()));
  }

  /** A title crediting exactly this name, one matched on `source` first; undefined when nobody in the library has that name. */
  public titleWithCast(name: string, source: string): TitleSourceRow | undefined {
    return this.db.prepare(`SELECT metadata_source AS source, provider_id AS providerId, metadata_media_type AS mediaType FROM movies
      WHERE EXISTS (SELECT 1 FROM json_each(cast_json) WHERE value = ? COLLATE NOCASE)
      ORDER BY (metadata_source = ? AND provider_id IS NOT NULL) DESC, id LIMIT 1`).get(name, source) as TitleSourceRow | undefined;
  }
}
