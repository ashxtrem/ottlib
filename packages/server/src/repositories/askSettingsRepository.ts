import type Database from 'better-sqlite3';
import type { AskSettings } from '@ottlib/shared/ask';

type Options = Omit<AskSettings, 'revision' | 'allowedProfileIds'>;

export class AskSettingsRepository {
  constructor(private readonly db: Database.Database) {}

  get(): (Options & { revision: number }) | undefined {
    const row = this.db.prepare('SELECT revision, options FROM ask_settings WHERE singleton=1').get() as
      { revision: number; options: string } | undefined;
    return row && { ...JSON.parse(row.options) as Options, revision: row.revision };
  }

  save(options: Options, previous: number, updateAccess: () => void): boolean {
    return this.db.transaction(() => {
      if ((this.get()?.revision ?? 0) !== previous) return false;
      this.db.prepare(`INSERT INTO ask_settings(singleton,revision,options) VALUES(1,?,?)
        ON CONFLICT(singleton) DO UPDATE SET revision=excluded.revision,options=excluded.options`)
        .run(previous + 1, JSON.stringify(options));
      updateAccess();
      return true;
    }).immediate();
  }
}
