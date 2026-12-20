import type Database from 'better-sqlite3';

export function ensureCatalogSearch(db:Database.Database) {
  db.transaction(()=>{
    if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='trigger' AND name='catalog_year'").get()) return;
    db.exec(`
      CREATE TRIGGER catalog_year AFTER UPDATE OF parsed_year,metadata_year ON movies
      WHEN old.parsed_year IS NOT new.parsed_year OR old.metadata_year IS NOT new.metadata_year
      BEGIN UPDATE catalog_files SET dirty=1 WHERE movie_id=new.id; END;
      CREATE TRIGGER catalog_track_insert AFTER INSERT ON media_tracks
      BEGIN UPDATE catalog_files SET dirty=1 WHERE movie_id=new.movie_id; END;
      CREATE TRIGGER catalog_track_delete AFTER DELETE ON media_tracks
      BEGIN UPDATE catalog_files SET dirty=1 WHERE movie_id=old.movie_id; END;
      CREATE TRIGGER catalog_track_update AFTER UPDATE OF movie_id,track_type,language ON media_tracks
      BEGIN UPDATE catalog_files SET dirty=1 WHERE movie_id IN (old.movie_id,new.movie_id); END;
      CREATE INDEX identity_file ON identity_changes(movie_id);
      UPDATE catalog_files SET dirty=1;
      UPDATE installation_state SET revision=revision+1;
    `);
  })();
}
