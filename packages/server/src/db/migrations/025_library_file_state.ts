import type Database from 'better-sqlite3';

export function ensureLibraryFileState(db: Database.Database): void {
  const columns = new Set((db.prepare('PRAGMA table_info(movies)').all() as Array<{ name: string }>).map((column) => column.name));
  db.transaction(() => {
    if (!columns.has('file_identity')) db.exec('ALTER TABLE movies ADD COLUMN file_identity TEXT');
    if (!columns.has('relink_path')) db.exec('ALTER TABLE movies ADD COLUMN relink_path TEXT');
    if (!columns.has('relink_folder_id')) db.exec('ALTER TABLE movies ADD COLUMN relink_folder_id INTEGER REFERENCES folders(id)');
    if (!columns.has('media_probe_failures')) {
      db.exec('ALTER TABLE movies ADD COLUMN media_probe_failures INTEGER NOT NULL DEFAULT 0');
      db.exec("UPDATE movies SET media_probe_failures = 1 WHERE media_probe_status = 'failed'");
    }
    db.exec('CREATE INDEX IF NOT EXISTS movies_file_identity ON movies(file_identity) WHERE file_identity IS NOT NULL');
  })();
}
