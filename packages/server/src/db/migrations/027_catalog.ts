import Database from 'better-sqlite3';
import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { hostname } from 'node:os';
import { resolve } from 'node:path';

// Both callers hold a transaction. Older backups can predate any of these tables.
// Pairings and scoped media grants live only in memory and start empty on boot.
function invalidate(db: Database.Database) {
  const table = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?");
  if (table.get('installation_state')) db.prepare('UPDATE installation_state SET epoch=?').run(randomUUID());
  if (table.get('playback_generations')) db.exec('DELETE FROM playback_generations');
  if (table.get('profile_sessions')) db.exec('DELETE FROM profile_sessions');
  if (table.get('auth_sessions')) db.exec('DELETE FROM auth_sessions');
  if (table.get('access_pin')) db.prepare('UPDATE access_pin SET stream_secret=?').run(randomBytes(32).toString('hex'));
}

export function rotateEpoch(path: string) {
  const db = new Database(path, { fileMustExist: true });
  try {
    db.transaction(() => invalidate(db))();
  } finally { db.close(); }
}

export function ensureCatalog(db: Database.Database, path: string) {
  db.transaction(() => {
    for (const table of ['playback_generations','playback_progress']) {
      if (!(db.pragma('table_info('+table+')') as {name:string}[]).some(c => c.name === 'queue_context'))
        db.exec('ALTER TABLE '+table+' ADD COLUMN queue_context TEXT');
    }
    if (!(db.pragma('table_info(movies)') as {name:string}[]).some(c=>c.name==='directors_json'))
      db.exec('ALTER TABLE movies ADD COLUMN directors_json TEXT');
    if (!(db.pragma('table_info(playback_history)') as {name:string}[]).some(c=>c.name==='displaced_origin'))
      db.exec('ALTER TABLE playback_history ADD COLUMN displaced_origin TEXT');
    if (db.prepare("SELECT 1 FROM sqlite_master WHERE name='displaced_viewer_state'").get() &&
        !(db.pragma('table_info(displaced_viewer_state)') as {name:string}[]).some(c=>c.name==='old_evidence')) {
      db.exec('ALTER TABLE displaced_viewer_state ADD COLUMN old_evidence TEXT; DROP TRIGGER IF EXISTS catalog_replacement');
    }
    // Early catalogue builds used the same projection with the IMDb value inside its provider key.
    // Preserve IDs already published to clients when extending those databases.
    if (db.prepare("SELECT 1 FROM sqlite_master WHERE name='catalog_titles'").get() &&
        !(db.pragma('table_info(catalog_titles)') as {name:string}[]).some(c=>c.name==='imdb')) {
      db.exec('ALTER TABLE catalog_titles ADD COLUMN imdb TEXT');
      const titles=db.prepare('SELECT id,identity FROM catalog_titles ORDER BY rowid').all() as {id:string;identity:string}[];
      for (const title of titles) {
        if (!title.identity.startsWith('[')) continue;
        const [kind,parts]=JSON.parse(title.identity);
        if (!Array.isArray(parts) || parts.length!==3) continue;
        const identity=JSON.stringify([kind,parts.slice(0,2)]);
        const alias=db.prepare('SELECT 1 FROM catalog_titles WHERE identity=?').get(identity);
        db.prepare('UPDATE OR IGNORE catalog_titles SET identity=?,imdb=? WHERE id=?')
          .run(alias?JSON.stringify([identity,parts[2]]):identity,parts[2],title.id);
      }
      db.exec('UPDATE catalog_files SET dirty=1');
    }
    if (db.prepare("SELECT 1 FROM sqlite_master WHERE name='installation_state'").get() &&
        !(db.pragma('table_info(installation_state)') as {name:string}[]).some(c=>c.name==='shelf_revision')) {
      db.exec('ALTER TABLE installation_state ADD COLUMN shelf_revision INTEGER NOT NULL DEFAULT 1');
      db.exec('DROP TRIGGER IF EXISTS catalog_update; DROP TRIGGER IF EXISTS catalog_rematch');
      for (const table of ['movies','shelves','shelf_movies']) for (const event of ['insert','update','delete'])
        db.exec('DROP TRIGGER IF EXISTS revision_'+table+'_'+event);
    }
    db.exec(`
      CREATE TABLE IF NOT EXISTS installation_state (
        singleton INTEGER PRIMARY KEY CHECK(singleton=1), installation TEXT NOT NULL, epoch TEXT NOT NULL,
        origin TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1, shelf_revision INTEGER NOT NULL DEFAULT 1
      );
      CREATE TABLE IF NOT EXISTS catalog_titles (
        id TEXT PRIMARY KEY, identity TEXT UNIQUE NOT NULL, imdb TEXT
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
      CREATE TABLE IF NOT EXISTS displaced_viewer_state(
        id INTEGER PRIMARY KEY, movie_id INTEGER NOT NULL, profile_id INTEGER NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
        edition TEXT NOT NULL, title_id TEXT, old_identity TEXT, old_size INTEGER, old_mtime REAL,old_evidence TEXT,
        position_ms INTEGER,duration_ms INTEGER,watched INTEGER,progress_at TEXT,watched_at TEXT,
        progress_device TEXT,watch_device TEXT,progress_shelf INTEGER,watch_shelf INTEGER,queue_context TEXT,
        archived_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      CREATE INDEX IF NOT EXISTS displaced_profile ON displaced_viewer_state(profile_id,movie_id);
      CREATE TRIGGER IF NOT EXISTS catalog_replacement BEFORE UPDATE OF file_identity,size,mtime_ms ON movies
      WHEN old.canonical_path=new.canonical_path AND
        ((old.file_identity IS NOT NULL AND old.file_identity IS NOT new.file_identity) OR old.size<>new.size OR abs(old.mtime_ms-new.mtime_ms)>0.001)
      BEGIN
        UPDATE playback_history SET displaced_origin=json_object(
          'title',coalesce(old.title_override,old.metadata_title,old.parsed_title),
          'edition',(SELECT coalesce(timeline,edition) FROM catalog_files WHERE movie_id=old.id),
          'source',old.metadata_source,'providerId',old.provider_id,'imdbId',old.imdb_id,
          'season',old.season,'episode',old.episode,'identity',old.file_identity,'size',old.size,'mtime',old.mtime_ms)
        WHERE movie_id=old.id AND displaced_origin IS NULL;
        INSERT INTO displaced_viewer_state(movie_id,profile_id,edition,title_id,old_identity,old_size,old_mtime,old_evidence,
          position_ms,duration_ms,watched,progress_at,watched_at,progress_device,watch_device,progress_shelf,watch_shelf,queue_context)
        SELECT old.id,v.id,coalesce(c.timeline,c.edition),c.title_id,old.file_identity,old.size,old.mtime_ms,
          json_object('matched',old.metadata_status='matched','source',old.metadata_source,'providerId',old.provider_id,
            'imdbId',old.imdb_id,'kind',old.metadata_media_type,'season',old.season,'episode',old.episode),
          p.position_ms,p.duration_ms,w.watched,p.updated_at,w.updated_at,p.device_id,w.device_id,p.shelf_id,w.shelf_id,p.queue_context
        FROM profiles v JOIN catalog_files c ON c.movie_id=old.id
          LEFT JOIN playback_progress p ON p.movie_id=old.id AND p.profile_id=v.id
          LEFT JOIN movie_watch_state w ON w.movie_id=old.id AND w.profile_id=v.id
        WHERE p.movie_id IS NOT NULL OR w.movie_id IS NOT NULL;
        DELETE FROM playback_generations WHERE movie_id=old.id;
        DELETE FROM playback_progress WHERE movie_id=old.id;
        DELETE FROM movie_watch_state WHERE movie_id=old.id;
        UPDATE catalog_files SET edition=lower(hex(randomblob(16))) WHERE movie_id=old.id;
      END;
      CREATE TRIGGER IF NOT EXISTS catalog_reset_credits AFTER UPDATE ON movies
      WHEN old.directors_json IS NOT NULL AND (old.provider_id IS NOT new.provider_id OR old.metadata_source IS NOT new.metadata_source OR
        old.metadata_media_type IS NOT new.metadata_media_type OR new.metadata_status<>'matched')
      BEGIN UPDATE movies SET directors_json=NULL WHERE id=new.id; END;
      CREATE TRIGGER IF NOT EXISTS catalog_change AFTER UPDATE OF manual_title,timeline ON catalog_files
        WHEN old.timeline IS NOT new.timeline OR old.manual_title IS NOT new.manual_title
        BEGIN UPDATE installation_state SET revision=revision+1; END;
      CREATE TRIGGER IF NOT EXISTS catalog_rematch AFTER UPDATE ON movies
      WHEN old.file_identity IS NOT new.file_identity OR old.size IS NOT new.size OR old.mtime_ms IS NOT new.mtime_ms
        OR old.metadata_media_type IS NOT new.metadata_media_type OR old.season IS NOT new.season OR old.episode IS NOT new.episode
        OR old.provider_id IS NOT new.provider_id OR old.metadata_source IS NOT new.metadata_source OR (old.imdb_id IS NOT NULL AND new.imdb_id IS NOT NULL AND old.imdb_id<>new.imdb_id)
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
      CREATE TRIGGER IF NOT EXISTS catalog_update AFTER UPDATE ON movies
      WHEN old.raw_filename IS NOT new.raw_filename OR old.title_override IS NOT new.title_override OR
        old.parsed_title IS NOT new.parsed_title OR old.metadata_title IS NOT new.metadata_title OR
        old.metadata_status IS NOT new.metadata_status OR old.metadata_media_type IS NOT new.metadata_media_type OR
        old.imdb_id IS NOT new.imdb_id OR old.provider_id IS NOT new.provider_id OR old.metadata_source IS NOT new.metadata_source OR
        old.genres_json IS NOT new.genres_json OR old.cast_json IS NOT new.cast_json OR old.directors_json IS NOT new.directors_json OR
        old.collection_name IS NOT new.collection_name OR old.season IS NOT new.season OR old.episode IS NOT new.episode OR
        old.file_identity IS NOT new.file_identity OR old.size<>new.size OR old.mtime_ms<>new.mtime_ms
      BEGIN
        UPDATE catalog_files SET dirty=1 WHERE movie_id=new.id;
      END;
    `);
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
      const column=table.startsWith('shel')?'shelf_revision':'revision';
      for (const event of ['insert','update','delete']) {
        const condition=table==='movies' && event==='update'
          ? 'WHEN '+['raw_filename','title_override','parsed_title','parsed_year','metadata_title','metadata_year','metadata_status',
            'metadata_media_type','metadata_source','provider_id','imdb_id','season','episode','genres_json','cast_json','directors_json',
            'collection_id','collection_name','missing','video_height','hdr_format','duration_ms','poster_file','backdrop_file',
            'overview','rating','runtime','size','mtime_ms','file_identity','added_at'].map(name=>'old.'+name+' IS NOT new.'+name).join(' OR ')
          : '';
        db.exec(`CREATE TRIGGER IF NOT EXISTS revision_${table}_${event} AFTER ${event} ON ${table} ${condition}
          BEGIN UPDATE installation_state SET ${column}=${column}+1; END;`);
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
