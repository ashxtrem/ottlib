import type Database from 'better-sqlite3';
export class InstallationRepository {
  constructor(private readonly db: Database.Database) {}
  state(profile:number) {
    return this.db.prepare('SELECT installation AS installationId, epoch AS dataEpoch, revision, shelf_revision AS shelves, catalog_revision AS personal FROM installation_state CROSS JOIN profiles WHERE profiles.id=?').get(profile) as {
      installationId: string; dataEpoch: string; revision: number; personal:number; shelves:number;
    };
  }
}
