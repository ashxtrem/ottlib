import type Database from 'better-sqlite3';

export function ensureHousehold(db: Database.Database) {
  db.transaction(() => {
    const add = (table:string, column:string, type:string) => {
      const fields = db.pragma('table_info('+table+')') as {name:string}[];
      if (!fields.some(f=>f.name===column)) db.exec('ALTER TABLE '+table+' ADD COLUMN '+column+' '+type);
    };
    add('movies','minimum_age','INTEGER CHECK(minimum_age BETWEEN 0 AND 18)');
    add('movies','marker_ranges','TEXT');
    add('movies','marker_chapters','TEXT');
    add('playback_history','generation','TEXT');
    add('playback_history','viewed_ms','INTEGER NOT NULL DEFAULT 0');
    add('playback_generations','activated_ms','INTEGER');
    add('playback_generations','history_cleared','INTEGER NOT NULL DEFAULT 0');
    add('installation_state','policy_epoch','INTEGER NOT NULL DEFAULT 1');
    db.exec(`
      CREATE TABLE IF NOT EXISTS profile_policy (
        profile_id INTEGER PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE,
        policy TEXT NOT NULL CHECK(json_valid(policy))
      );
      CREATE UNIQUE INDEX IF NOT EXISTS history_generation ON playback_history(generation);
      CREATE INDEX IF NOT EXISTS history_recent ON playback_history(profile_id,started_at);
      CREATE TRIGGER IF NOT EXISTS policy_file_change AFTER UPDATE OF file_identity,size,mtime_ms,provider_id,imdb_id ON movies
      WHEN old.file_identity IS NOT new.file_identity OR old.size<>new.size OR old.mtime_ms<>new.mtime_ms
        OR old.provider_id IS NOT new.provider_id OR old.imdb_id IS NOT new.imdb_id
      BEGIN
        UPDATE movies SET minimum_age=NULL,marker_ranges=NULL,marker_chapters=NULL WHERE id=new.id;
        UPDATE profile_policy SET policy=json_set(policy,'$.allow',
          json((SELECT json_group_array(value) FROM json_each(policy,'$.allow') WHERE value<>new.id)))
          WHERE EXISTS (SELECT 1 FROM json_each(policy,'$.allow') WHERE value=new.id);
        UPDATE installation_state SET policy_epoch=policy_epoch+1 WHERE EXISTS(SELECT 1 FROM profile_policy);
      END;
      CREATE TRIGGER IF NOT EXISTS policy_file_delete AFTER DELETE ON movies
      WHEN EXISTS (SELECT 1 FROM profile_policy)
      BEGIN
        UPDATE profile_policy SET policy=json_set(policy,'$.allow',
          json((SELECT json_group_array(value) FROM json_each(policy,'$.allow') WHERE value<>old.id)))
          WHERE EXISTS (SELECT 1 FROM json_each(policy,'$.allow') WHERE value=old.id);
        UPDATE installation_state SET policy_epoch=policy_epoch+1;
      END;
      CREATE TRIGGER IF NOT EXISTS marker_duration AFTER UPDATE OF duration_ms ON movies
      WHEN old.duration_ms IS NOT new.duration_ms
      BEGIN UPDATE movies SET marker_chapters=NULL WHERE id=new.id; END;
      CREATE TRIGGER IF NOT EXISTS classification_change AFTER UPDATE OF minimum_age ON movies
      WHEN old.minimum_age IS NOT new.minimum_age
      BEGIN UPDATE installation_state SET policy_epoch=policy_epoch+1; END;
      ${['INSERT','UPDATE','DELETE'].map(event=>`
        CREATE TRIGGER IF NOT EXISTS access_epoch_${event} AFTER ${event} ON access_pin
        BEGIN UPDATE installation_state SET policy_epoch=policy_epoch+1; END;
        CREATE TRIGGER IF NOT EXISTS policy_${event} AFTER ${event} ON profile_policy
        BEGIN UPDATE installation_state SET policy_epoch=policy_epoch+1; END;
      `).join('')}
    `);
  })();
}
