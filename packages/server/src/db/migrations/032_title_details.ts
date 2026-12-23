/** What the metadata provider answered about a title the library lacks. `ratings_json` stays null until a ratings provider answered. */
export const titleDetailsMigration = `
CREATE TABLE IF NOT EXISTS title_details_cache (
  source_key TEXT PRIMARY KEY,
  details_json TEXT NOT NULL,
  ratings_json TEXT,
  fetched_at TEXT NOT NULL
);`;
