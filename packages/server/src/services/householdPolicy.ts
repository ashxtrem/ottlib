import type { ScannedVersion } from './scanner/fileIdentity.js';
import { checkedFile } from './scanner/libraryFileCheck.js';
import { randomBytes } from 'node:crypto';
import type { Policy } from '@ottlib/shared/household';
import type { MovieRepository } from '../repositories/movieRepository.js';
import type { ProfileRepository } from '../repositories/profileRepository.js';
import type { ProfilePolicyRepository } from '../repositories/profilePolicyRepository.js';
import { sessionTokenHash, type ProfileSessionRepository } from '../repositories/profileSessionRepository.js';
import { ProfileError } from './profileError.js';

export const householdFlags = () => ({
  markerAnalysis:process.env.OTTLIB_MARKERS==='1' && process.env.OTTLIB_MARKER_ANALYSIS==='1',
  kids:process.env.OTTLIB_KIDS==='1', pairing:process.env.OTTLIB_PAIRING==='1',
  history:process.env.OTTLIB_HISTORY==='1', markers:process.env.OTTLIB_MARKERS==='1'
});

export class HouseholdPolicy {
  private policies = new Map<number,Policy>();
  private revision = -1;
  private grants = new Map<string,{hash:string;movie:number;expiresAtMs:number}>();
  constructor(private readonly records:ProfilePolicyRepository, private readonly profiles:ProfileRepository,
    private readonly sessions:ProfileSessionRepository,private readonly movies:MovieRepository,
    readonly flags=householdFlags()) { this.refresh(); }

  refresh() {
    const epoch=this.records.epoch();
    if (epoch!==this.revision) {
      this.policies=this.records.list();
      this.grants.clear();
      this.revision=epoch;
    }
    return epoch;
  }
  get active() { return this.policies.size>0; }
  get epoch() { return this.revision; }
  restricted = (profile:number)=>this.policies.has(profile);
  features = (profile:number)=>{
    const epoch=this.refresh();
    const features:Record<string,number>={};
    for (const [key,value] of Object.entries(this.flags)) if (value) features[key]=1;
    if (this.active) features.protectedMedia=1;
    if (this.restricted(profile)) features.restricted=1;
    return {epoch,features};
  };

  allowed = (profile:number,movie:number)=>{
    const rule=this.policies.get(profile);
    if (!rule) return true;
    if (rule.deny.includes(movie)) return false;
    const age=this.movies.minimumAge(movie);
    if (age===undefined) return false;
    return rule.allow.includes(movie) || (age===null ? rule.allowUnrated : age<=rule.ceiling);
  };

  async verifiedMedia(movie:number):Promise<ScannedVersion|undefined> {
    const row=this.movies.libraryFile(movie);
    if (!row?.file_identity || row.missing || !row.enabled) return;
    const file=await checkedFile(row.folder_path,row.canonical_path);
    if (file?.identity!==row.file_identity || file.size!==row.size || file.mtimeMs!==row.mtime_ms) return;
    return {identity:row.file_identity,size:row.size,mtimeMs:row.mtime_ms};
  }

  playable(profile:number,movie:number) {
    return this.allowed(profile,movie) && this.movies.playbackMovie(movie)?.missing===false;
  }

  adultWithPin(profile:number) {
    return !this.restricted(profile) && !!this.profiles.get(profile)?.pinHash;
  }
  owner(actor:number) {
    if (!this.profiles.get(actor)?.isOwner) throw new ProfileError(403,'Only the owner may manage this setting.');
  }

  policy(actor:number,target:number,rule?:Policy|null) {
    this.owner(actor);
    const profile=this.profiles.get(target);
    if (!profile || profile.isOwner) throw new ProfileError(409,'Choose a non-owner profile.');
    if (rule!==undefined) {
      const unprotected=this.profiles.list().some(p=>!p.pinHash && !(p.id===target ? rule : this.policies.get(p.id)));
      if (unprotected) throw new ProfileError(409,'Set a PIN for every unrestricted profile first.');
      if (rule && !this.movies.hasAll([...rule.allow,...rule.deny])) throw new ProfileError(409,'Unknown movie.');
      this.records.save(target,rule);
      this.refresh();
    }
    return this.policies.get(target) ?? null;
  }

  classify(actor:number,id:number,age?:number|null) {
    this.owner(actor);
    if (age!==undefined) this.movies.classify(id,age);
    const value=this.movies.minimumAge(id);
    if (value===undefined) throw new ProfileError(404,'Unknown movie.');
    this.refresh();
    return {age:value};
  }

  issue(profile:number,token:string,movie:number) {
    if (!this.active || !this.allowed(profile,movie) || !this.movies.hasAll([movie])) throw new ProfileError(403,'Unavailable.');
    const grant=randomBytes(24).toString('base64url');
    const expiresAtMs=Date.now()+7200000;
    if (this.grants.size>=4096) this.grants.delete(this.grants.keys().next().value!);
    this.grants.set(grant,{hash:sessionTokenHash(token),movie,expiresAtMs});
    return {grant,expiresAtMs};
  }

  resolve(grant:string,movie:number) {
    const record=this.grants.get(grant);
    if (!record || record.movie!==movie || record.expiresAtMs<=Date.now()) return;
    return this.sessions.find(record.hash)?.profileId;
  }
}
