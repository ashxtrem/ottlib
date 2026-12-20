import type Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
export class CatalogTitleRepository {
  constructor(private readonly db: Database.Database) {}
  resolve(identity: string,imdb?:string):string {
    if (imdb) {
      const previous=this.db.prepare('SELECT imdb FROM catalog_titles WHERE identity=?').pluck().get(identity);
      if (previous && previous!==imdb) return this.resolve(JSON.stringify([identity,imdb]));
      if (!previous) {
        const sibling=this.db.prepare('SELECT id FROM catalog_titles WHERE identity=?').pluck().get(JSON.stringify([identity,imdb]));
        if (typeof sibling==='string') return sibling;
      }
      this.db.prepare('UPDATE catalog_titles SET imdb=? WHERE identity=? AND imdb IS NULL').run(imdb,identity);
    }
    this.db.prepare('INSERT OR IGNORE INTO catalog_titles(id,identity,imdb) VALUES(?,?,?)').run(randomUUID(),identity,imdb ?? null);
    return this.db.prepare('SELECT id FROM catalog_titles WHERE identity=?').pluck().get(identity) as string;
  }
}
