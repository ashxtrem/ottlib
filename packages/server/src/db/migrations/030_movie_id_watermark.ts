import type Database from 'better-sqlite3';

/** Keep deleted movie IDs retired so old native and web links cannot open a later scan. */
export function ensureMovieIdWatermark(db: Database.Database) {
  db.transaction(() => {
    const columns = db.pragma('table_info(installation_state)') as { name: string }[];
    if (!columns.some(column => column.name === 'highest_movie_id')) {
      db.exec('ALTER TABLE installation_state ADD COLUMN highest_movie_id INTEGER NOT NULL DEFAULT 0');
    }
    db.exec(`
      UPDATE installation_state SET highest_movie_id = max(highest_movie_id, coalesce((SELECT max(id) FROM movies), 0));
      CREATE TRIGGER IF NOT EXISTS remember_movie_id AFTER INSERT ON movies
      BEGIN
        UPDATE installation_state SET highest_movie_id = new.id WHERE highest_movie_id < new.id;
      END;
    `);
  })();
}
