import type Database from 'better-sqlite3';
export class ProfileListRepository {
  constructor(private readonly db: Database.Database) {}
  set(profile: number, title: string, value: boolean) {
    this.db.prepare(value ? 'INSERT OR IGNORE INTO profile_list_items(profile_id,title_id) VALUES(?,?)'
      : 'DELETE FROM profile_list_items WHERE profile_id=? AND title_id=?').run(profile,title);
  }
}
