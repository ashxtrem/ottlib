import type Database from 'better-sqlite3';
export interface Change {
  actor:number|null; movieId:number; action:string; oldTitle:string|null; newTitle:string|null;
  oldEdition:string|null; newEdition:string|null;
}
export class IdentityChangeRepository {
  constructor(private readonly db:Database.Database) {}
  append(change:Change) {
    this.db.prepare(`INSERT INTO identity_changes(actor,movie_id,action,old_title,new_title,old_edition,new_edition)
      VALUES(@actor,@movieId,@action,@oldTitle,@newTitle,@oldEdition,@newEdition)`).run(change);
  }
  recent() {
    return this.db.prepare(`SELECT actor,movie_id movieId,action,old_title oldTitle,new_title newTitle,old_edition oldEdition,
      new_edition newEdition,changed_at changedAt FROM identity_changes ORDER BY id DESC LIMIT 100`).all() as (Change & {changedAt:string})[];
  }
}
