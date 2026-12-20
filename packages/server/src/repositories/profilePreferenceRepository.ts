import type Database from 'better-sqlite3';
import { preferencesSchema, type Preferences } from '@ottlib/shared/catalog';

export class ProfilePreferenceRepository {
  constructor(private readonly db: Database.Database) {}
  get(profile: number): Preferences {
    const value = this.db.prepare('SELECT value FROM profile_preferences WHERE profile_id=?').pluck().get(profile) as string|undefined;
    return value ? preferencesSchema.parse(JSON.parse(value)) : {
      version: 1, rowOrder: [], hiddenRows: [], personalization: true, audioLanguage: null,
      subtitleLanguage: null, autoplaySeries: true, autoplayShelf: true
    };
  }
  save(profile: number, preferences: Preferences) {
    this.db.prepare('INSERT INTO profile_preferences VALUES(?,?) ON CONFLICT(profile_id) DO UPDATE SET value=excluded.value')
      .run(profile,JSON.stringify(preferences));
    return preferences;
  }
}
