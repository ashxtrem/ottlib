import type Database from 'better-sqlite3';
export class ProfileListRepository {
  constructor(private readonly db: Database.Database) {}
  transferOrphan(from:string,to:string) {
    if (from===to || this.db.prepare('SELECT 1 FROM catalog_files WHERE title_id=?').get(from)) return;
    this.db.prepare('UPDATE OR IGNORE profile_list_items SET title_id=? WHERE title_id=?').run(to,from);
    this.db.prepare('DELETE FROM profile_list_items WHERE title_id=?').run(from);
  }
  set(profile: number, title: string, value: boolean) {
    this.db.prepare(value ? 'INSERT OR IGNORE INTO profile_list_items(profile_id,title_id) VALUES(?,?)'
      : 'DELETE FROM profile_list_items WHERE profile_id=? AND title_id=?').run(profile,title);
  }
}
