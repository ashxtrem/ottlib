import type Database from 'better-sqlite3';
import type { AskMemoryUpdate, AskPreferences } from '@ottlib/shared/ask';

export type TasteFields = Omit<AskMemoryUpdate, 'revision'>;
export type SourceFact = { field: keyof TasteFields; value: string; source: string };
export type AskProfileRecord = {
  revision: number; preferences: AskPreferences; facts: SourceFact[]; hints: string[]; markdown: string;
};
type Row = { revision: number; preferences: string | null; memory: string | null; markdown: string | null };

export class AskProfileRepository {
  constructor(private readonly db: Database.Database) {}

  allowed(): number[] {
    return this.db.prepare('SELECT profile_id FROM ask_profiles WHERE allowed=1 ORDER BY profile_id').pluck().all() as number[];
  }

  setAccess(ids: number[]) {
    this.db.prepare('UPDATE ask_profiles SET allowed=0 WHERE allowed=1').run();
    const enable = this.db.prepare(`INSERT INTO ask_profiles(profile_id,allowed) VALUES(?,1)
      ON CONFLICT(profile_id) DO UPDATE SET allowed=1`);
    for (const id of ids) enable.run(id);
  }

  stored(): number[] {
    return this.db.prepare('SELECT profile_id FROM ask_profiles WHERE memory IS NOT NULL').pluck().all() as number[];
  }

  reset(id: number) {
    this.db.prepare('UPDATE ask_profiles SET revision=revision+1, memory=NULL, markdown=NULL WHERE profile_id=?').run(id);
  }

  read(id: number): AskProfileRecord {
    const row = this.db.prepare('SELECT revision,preferences,memory,markdown FROM ask_profiles WHERE profile_id=?')
      .get(id) as Row | undefined;
    const memory = row?.memory ? JSON.parse(row.memory) as Pick<AskProfileRecord, 'facts' | 'hints'> : { facts: [], hints: [] };
    const preferences = row?.preferences ? JSON.parse(row.preferences) as AskPreferences :
      { memory: true, history: true, personalization: true };
    return { ...memory, revision: row?.revision ?? 0, preferences, markdown: row?.markdown ?? '' };
  }

  save(id: number, value: AskProfileRecord) {
    this.db.prepare(`INSERT INTO ask_profiles(profile_id, revision, preferences, memory, markdown) VALUES(?,?,?,?,?)
      ON CONFLICT(profile_id) DO UPDATE SET revision=excluded.revision, preferences=excluded.preferences,
      memory=excluded.memory, markdown=excluded.markdown`)
      .run(id, value.revision, JSON.stringify(value.preferences),
        JSON.stringify({ facts: value.facts, hints: value.hints }), value.markdown);
  }

  transact<T>(fn: () => T): T { return this.db.transaction(fn).immediate(); }
}
