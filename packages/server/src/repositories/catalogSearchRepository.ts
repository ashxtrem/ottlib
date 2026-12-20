import type Database from 'better-sqlite3';

export class CatalogSearchRepository {
  private readonly enabled: boolean;
  constructor(private readonly db: Database.Database) {
    this.enabled = Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE name='catalog_search'").get());
  }
  index(id: number, terms: string) {
    if (this.enabled) this.db.prepare('INSERT OR REPLACE INTO catalog_search(rowid,terms) VALUES(?,?)').run(id,terms);
  }
  find(words: string[]) {
    if (!words.length) return new Set<number>();
    const ids = this.enabled ?
      this.db.prepare('SELECT rowid FROM catalog_search WHERE catalog_search MATCH ?').pluck().all(words.map(w => '"'+w+'"*').join(' AND ')) :
      this.db.prepare('SELECT movie_id FROM catalog_files WHERE normalized LIKE ?').pluck().all(words.join(' ')+'%');
    return new Set(ids as number[]);
  }
}
