import { randomBytes,randomUUID } from 'node:crypto';
import type { Invitation,RemoteDevice,RemoteCommand,RemoteCommandRequest } from '@ottlib/shared/household';
import { sessionTokenHash,type ProfileSessionRepository } from '../repositories/profileSessionRepository.js';
import type { HouseholdPolicy } from './householdPolicy.js';
import { ProfileError } from './profileError.js';

type InvitationRecord={tv:string;name:string;expires:number;epoch:number};
type Grant={tv:string;phone:string;epoch:number;device:RemoteDevice;seen:Set<string>;recent:number[];pending:{command:RemoteCommand;expires:number}[]};
const refused=()=>new ProfileError(403,'Invitation or session is unavailable.');

// Intentionally process-local. Restart, policy revision and sign-out all discard unconsumed commands.
export class RemoteRelay {
  private invites=new Map<string,InvitationRecord>();
  private grants=new Map<string,Grant>();
  constructor(private readonly policy:HouseholdPolicy,private readonly sessions:ProfileSessionRepository,
    private readonly now:()=>number=() => Date.now()) {}

  private actor(token:string) {
    const hash=sessionTokenHash(token);
    const profile=this.sessions.find(hash)?.profileId;
    if (!profile) throw refused();
    const epoch=this.policy.refresh();
    for (const [code,i] of this.invites)
      if (i.expires<=this.now() || i.epoch!==epoch || !this.sessions.find(i.tv)) this.invites.delete(code);
    for (const [id,g] of this.grants)
      if (g.device.expiresAtMs<=this.now() || g.epoch!==epoch || !this.sessions.find(g.tv) || !this.sessions.find(g.phone))
        this.grants.delete(id);
    return {hash,profile,epoch};
  }

  invite(token:string,tvName:string):Invitation {
    const {hash,epoch}=this.actor(token);
    for (const [key,i] of this.invites) if (i.tv===hash) this.invites.delete(key);
    if (this.invites.size>=128) throw new ProfileError(429,'Too many pending invitations.');
    const code=randomBytes(24).toString('base64url');
    const expiresAtMs=this.now()+90000;
    this.invites.set(code,{tv:hash,name:tvName,expires:expiresAtMs,epoch});
    return {code,tvName,expiresAtMs};
  }

  confirm(token:string,code:string,tvName:string,deviceName:string) {
    const {hash,profile,epoch}=this.actor(token);
    const i=this.invites.get(code);
    if (!i || i.name!==tvName || i.tv===hash || this.sessions.find(i.tv)?.profileId!==profile) throw refused();
    this.invites.delete(code);
    for (const [id,g] of this.grants) if (g.tv===i.tv && g.phone===hash) this.grants.delete(id);
    if (this.grants.size>=64) throw new ProfileError(429,'Too many active remotes.');
    const device={id:randomUUID(),tvName,deviceName,expiresAtMs:this.now()+3600000};
    this.grants.set(device.id,{tv:i.tv,phone:hash,epoch,device,seen:new Set(),recent:[],pending:[]});
    return device;
  }

  list(token:string) {
    const {hash}=this.actor(token);
    return {devices:[...this.grants.values()].filter(g=>g.tv===hash || g.phone===hash).map(g=>g.device)};
  }

  revoke(token:string,id:string) {
    if (!this.list(token).devices.some(d=>d.id===id)) throw refused();
    this.grants.delete(id);
  }

  send(token:string,id:string,request:RemoteCommandRequest) {
    const {commandId,...command}=request;
    const {hash,profile}=this.actor(token);
    const g=this.grants.get(id);
    if (!g || g.phone!==hash || (command.action==='choose' && !this.policy.playable(profile,command.movieId))) throw refused();
    const key=commandId.toLowerCase();
    if (g.seen.has(key)) throw new ProfileError(409,'Command already accepted.');
    const now=this.now();
    g.recent=g.recent.filter(time=>time>now-1000);
    if (g.recent.length>=10 || g.seen.size>=4096) throw new ProfileError(429,'Remote command limit reached.');
    g.pending=g.pending.filter(item=>item.expires>this.now());
    if (g.pending.length>=16) throw new ProfileError(429,'TV is not responding.');
    g.seen.add(key);
    g.recent.push(now);
    g.pending.push({command,expires:this.now()+5000});
  }

  receive(token:string) {
    const {hash,profile}=this.actor(token);
    const commands:RemoteCommand[]=[];
    for (const g of this.grants.values()) if (g.tv===hash)
      for (const {command,expires} of g.pending.splice(0))
        if (expires>this.now() && (command.action!=='choose' || this.policy.playable(profile,command.movieId))) commands.push(command);
    return {commands};
  }
}
