import type Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
export class CatalogTitleRepository {
  constructor(private readonly db: Database.Database) {}
  resolve(identity: string) {
    this.db.prepare('INSERT OR IGNORE INTO catalog_titles(id,identity) VALUES(?,?)').run(randomUUID(),identity);
    return this.db.prepare('SELECT id FROM catalog_titles WHERE identity=?').pluck().get(identity) as string;
  }
}
