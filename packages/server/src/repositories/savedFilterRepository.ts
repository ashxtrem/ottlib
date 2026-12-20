import type Database from 'better-sqlite3';
import { savedFilterSchema, type SavedFilter } from '@ottlib/shared/catalog';
export class SavedFilterRepository {
  constructor(private readonly db: Database.Database) {}
  list(profile: number) {
    return this.db.prepare('SELECT value FROM saved_filters WHERE profile_id=? ORDER BY rowid').pluck()
      .all(profile).map(value => savedFilterSchema.parse(JSON.parse(String(value))));
  }
  save(profile: number, filter: SavedFilter) {
    this.db.prepare(`INSERT INTO saved_filters(profile_id,id,value) VALUES(?,?,?)
      ON CONFLICT(id) DO UPDATE SET value=excluded.value WHERE profile_id=excluded.profile_id`)
      .run(profile,filter.id,JSON.stringify(filter));
    return filter;
  }
  remove(profile: number, id: string) {
    this.db.prepare('DELETE FROM saved_filters WHERE profile_id=? AND id=?').run(profile,id);
  }
}
