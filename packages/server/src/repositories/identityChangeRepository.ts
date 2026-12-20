import type Database from 'better-sqlite3';
import type { IdentityAuditEntry } from '@ottlib/shared/catalog';
export type Change=Omit<IdentityAuditEntry,'changedAt'>;
export class IdentityChangeRepository {
  constructor(private readonly db:Database.Database) {}
  append(change:Change) {
    this.db.prepare(`INSERT INTO identity_changes(actor,movie_id,action,old_title,new_title,old_edition,new_edition)
      VALUES(@actor,@movieId,@action,@oldTitle,@newTitle,@oldEdition,@newEdition)`).run(change);
  }
  recent() {
    return this.db.prepare(`SELECT actor,movie_id movieId,action,old_title oldTitle,new_title newTitle,old_edition oldEdition,
      new_edition newEdition,changed_at changedAt FROM identity_changes ORDER BY id DESC LIMIT 100`).all() as IdentityAuditEntry[];
  }
}
