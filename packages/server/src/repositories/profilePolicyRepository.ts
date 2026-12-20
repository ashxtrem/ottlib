import type Database from 'better-sqlite3';
import { policySchema, type Policy } from '@ottlib/shared/household';

export class ProfilePolicyRepository {
  constructor(private readonly db: Database.Database) {}

  epoch() {
    return this.db.prepare('SELECT policy_epoch FROM installation_state').pluck().get() as number;
  }

  list() {
    const rows=this.db.prepare('SELECT profile_id,policy FROM profile_policy').all() as {profile_id:number;policy:string}[];
    return new Map(rows.map(r=>[r.profile_id, policySchema.parse(JSON.parse(r.policy))]));
  }

  save(profile:number,policy:Policy|null) {
    this.db.transaction(()=>{
      if (policy) this.db.prepare('INSERT OR REPLACE INTO profile_policy VALUES (?,?)').run(profile,JSON.stringify(policy));
      else this.db.prepare('DELETE FROM profile_policy WHERE profile_id=?').run(profile);
      this.db.prepare('DELETE FROM profile_sessions WHERE profile_id=?').run(profile);
      this.db.prepare('DELETE FROM playback_generations WHERE profile_id=?').run(profile);
    })();
  }
}
