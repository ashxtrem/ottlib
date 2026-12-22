/** What the metadata provider answered for a title ('related') or a person ('person'); not filtered by what the library owns. */
export const suggestionsMigration = `
CREATE TABLE IF NOT EXISTS suggestion_cache (
  kind TEXT NOT NULL CHECK(kind IN ('related', 'person')),
  source_key TEXT NOT NULL,
  titles_json TEXT NOT NULL,
  fetched_at TEXT NOT NULL,
  PRIMARY KEY (kind, source_key)
);`;
