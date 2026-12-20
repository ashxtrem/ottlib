import Database from 'better-sqlite3';
import { randomUUID, createHash } from 'node:crypto';
import { hostname } from 'node:os';
import { resolve } from 'node:path';

function invalidate(db: Database.Database) {
  db.prepare('UPDATE installation_state SET epoch=?').run(randomUUID());
  db.exec('DELETE FROM playback_generations');
}

export function rotateEpoch(path: string) {
  const db = new Database(path, { fileMustExist: true });
  try {
    if (db.prepare("SELECT 1 FROM sqlite_master WHERE name='installation_state'").get()) db.transaction(() => invalidate(db))();
    else if (db.prepare("SELECT 1 FROM sqlite_master WHERE name='playback_generations'").get()) db.exec('DELETE FROM playback_generations');
  } finally { db.close(); }
}

export function ensureCatalog(db: Database.Database, path: string) {
  db.transaction(() => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS installation_state (
        singleton INTEGER PRIMARY KEY CHECK(singleton=1), installation TEXT NOT NULL, epoch TEXT NOT NULL,
        origin TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1
      );
      CREATE TABLE IF NOT EXISTS catalog_titles (
        id TEXT PRIMARY KEY, identity TEXT UNIQUE NOT NULL
      );
      CREATE TABLE IF NOT EXISTS catalog_files (
        movie_id INTEGER PRIMARY KEY REFERENCES movies(id) ON DELETE CASCADE,
        title_id TEXT REFERENCES catalog_titles(id), edition TEXT NOT NULL DEFAULT (lower(hex(randomblob(16)))),
        manual_title TEXT REFERENCES catalog_titles(id), timeline TEXT, dirty INTEGER NOT NULL DEFAULT 1, season INTEGER, episode INTEGER, normalized TEXT
      );
      CREATE INDEX IF NOT EXISTS catalog_timeline ON catalog_files(timeline);
      CREATE TABLE IF NOT EXISTS identity_changes (
        id INTEGER PRIMARY KEY, actor INTEGER REFERENCES profiles(id) ON DELETE SET NULL,
        movie_id INTEGER NOT NULL, action TEXT NOT NULL, old_title TEXT, new_title TEXT,
        old_edition TEXT, new_edition TEXT, changed_at TEXT DEFAULT CURRENT_TIMESTAMP
      );
      CREATE TRIGGER IF NOT EXISTS catalog_change AFTER UPDATE OF manual_title,timeline ON catalog_files
        WHEN old.timeline IS NOT new.timeline OR old.manual_title IS NOT new.manual_title
        BEGIN UPDATE installation_state SET revision=revision+1; END;
      CREATE TRIGGER IF NOT EXISTS catalog_rematch AFTER UPDATE ON movies
      WHEN old.file_identity IS NOT new.file_identity OR old.size IS NOT new.size OR old.mtime_ms IS NOT new.mtime_ms
        OR old.metadata_media_type IS NOT new.metadata_media_type OR old.season IS NOT new.season OR old.episode IS NOT new.episode
        OR old.provider_id IS NOT new.provider_id OR old.metadata_source IS NOT new.metadata_source OR old.imdb_id IS NOT new.imdb_id
        OR old.duration_ms IS NOT new.duration_ms
      BEGIN
        INSERT INTO identity_changes(movie_id,action,old_title,old_edition,new_edition)
          SELECT movie_id,'evidenceChanged',title_id,timeline,edition FROM catalog_files
          WHERE movie_id=new.id AND (timeline IS NOT NULL OR manual_title IS NOT NULL);
        DELETE FROM playback_generations WHERE movie_id=new.id AND EXISTS(
          SELECT 1 FROM catalog_files WHERE movie_id=new.id AND timeline IS NOT NULL);
        UPDATE catalog_files SET manual_title=NULL,timeline=NULL WHERE movie_id=new.id;
      END;
      CREATE INDEX IF NOT EXISTS catalog_pending ON catalog_files(dirty,movie_id);
      CREATE INDEX IF NOT EXISTS catalog_parent ON catalog_files(title_id,season,episode);
      CREATE INDEX IF NOT EXISTS catalog_prefix ON catalog_files(normalized COLLATE NOCASE);
      CREATE TABLE IF NOT EXISTS profile_list_items (
        sequence INTEGER PRIMARY KEY AUTOINCREMENT, profile_id INTEGER NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
        title_id TEXT NOT NULL REFERENCES catalog_titles(id), UNIQUE(profile_id,title_id)
      );
      CREATE TABLE IF NOT EXISTS profile_preferences (
        profile_id INTEGER PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE, value TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS saved_filters (
        id TEXT PRIMARY KEY, profile_id INTEGER NOT NULL REFERENCES profiles(id) ON DELETE CASCADE, value TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS filter_owner ON saved_filters(profile_id);
      CREATE TRIGGER IF NOT EXISTS catalog_insert AFTER INSERT ON movies BEGIN
        INSERT INTO catalog_files(movie_id) VALUES(new.id);
      END;
      CREATE TRIGGER IF NOT EXISTS catalog_update AFTER UPDATE ON movies BEGIN
        UPDATE catalog_files SET dirty=1 WHERE movie_id=new.id;
      END;
    `);
    for (const table of ['playback_generations','playback_progress']) {
      if (!(db.pragma('table_info('+table+')') as {name:string}[]).some(c => c.name === 'queue_context'))
        db.exec('ALTER TABLE '+table+' ADD COLUMN queue_context TEXT');
    }
    const origin = createHash('sha256').update(hostname() + resolve(path)).digest('hex');
    const previous = db.prepare('SELECT origin FROM installation_state').get() as {origin:string}|undefined;
    if (!previous) {
      db.prepare('INSERT INTO installation_state(singleton,installation,epoch,origin) VALUES(1,?,?,?)').run(randomUUID(),randomUUID(),origin);
      db.exec('INSERT OR IGNORE INTO catalog_files(movie_id) SELECT id FROM movies ORDER BY id');
    } else if (previous.origin !== origin) {
      invalidate(db);
      db.prepare('UPDATE installation_state SET origin=?').run(origin);
    }
    if (!(db.pragma('table_info(profiles)') as {name:string}[]).some(c=>c.name==='catalog_revision'))
      db.exec('ALTER TABLE profiles ADD COLUMN catalog_revision INTEGER NOT NULL DEFAULT 1');
    for (const table of ['movie_watch_state','playback_progress','profile_list_items','profile_preferences','saved_filters']) {
      for (const event of ['insert','update','delete']) {
        const row=event==='delete'?'old':'new';
        db.exec(`CREATE TRIGGER IF NOT EXISTS viewer_revision_${table}_${event} AFTER ${event} ON ${table}
          BEGIN UPDATE profiles SET catalog_revision=catalog_revision+1 WHERE id=${row}.profile_id; END;`);
      }
    }
    for (const table of ['movies','media_tracks','shelves','shelf_movies']) {
      for (const event of ['insert','update','delete']) {
        db.exec(`CREATE TRIGGER IF NOT EXISTS revision_${table}_${event} AFTER ${event} ON ${table}
          BEGIN UPDATE installation_state SET revision=revision+1; END;`);
      }
    }
    if (db.prepare("SELECT sqlite_compileoption_used('ENABLE_FTS5')").pluck().get() &&
        !db.prepare("SELECT 1 FROM sqlite_master WHERE name='catalog_search'").get()) {
      db.exec(`CREATE VIRTUAL TABLE catalog_search USING fts5(terms);
        CREATE TRIGGER catalog_remove AFTER DELETE ON catalog_files BEGIN DELETE FROM catalog_search WHERE rowid=old.movie_id; END;
        UPDATE catalog_files SET dirty=1;`);
    }
  })();
}
