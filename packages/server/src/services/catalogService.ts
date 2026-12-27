import { createHash, randomUUID } from 'node:crypto';
import type { BrowseQuery, BrowsePage, Capabilities, Home, Preferences, SavedFilter, TitleDetail } from '@ottlib/shared/catalog';
import type { MaintenanceStatus } from '@ottlib/shared';
import type { CatalogRepository } from '../repositories/catalogRepository.js';
import type { InstallationRepository } from '../repositories/installationRepository.js';
import type { ProfilePreferenceRepository } from '../repositories/profilePreferenceRepository.js';
import type { ProfileListRepository } from '../repositories/profileListRepository.js';
import type { SavedFilterRepository } from '../repositories/savedFilterRepository.js';
import { type CatalogProjection, normalize, nearTitle } from './catalogProjection.js';
import { type Group, groupFiles, matches, summarize, episodeKey, seasonKey, seasons, versions } from './catalogGrouping.js';
import { byAdded, byList, type CatalogFeed } from './catalogFeed.js';
import type { PlaybackProgressService } from './playbackProgressService.js';
import type { Viewer } from './viewer.js';

export interface CatalogScope extends Viewer,MaintenanceStatus {}
export class CatalogError extends Error {
  constructor(public readonly status:number,message:string) { super(message); }
}
const digest = (value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('base64url');
const conflict = ()=>new CatalogError(409,'REVISION_CONFLICT');
const missing = ()=>new CatalogError(404,'UNAVAILABLE_TITLE');
export const catalogFeatures = {fileLookup:1,catalog:1,queue:1,home:1,search:1,list:1,preferences:1,filters:1,artwork:1};

export class CatalogService {
  private cached=new Map<string,{revision:number; personal:number;groups:Group[]}>();
  private readonly ordered=new Map<string,Group[]>();
  private readonly feeds=new Map<string,ReturnType<CatalogFeed['rows']>>();
  constructor(private readonly files:CatalogRepository, private readonly installation:InstallationRepository,
    private readonly projection:CatalogProjection, private readonly preferences:ProfilePreferenceRepository,
    private readonly list:ProfileListRepository,private readonly filters:SavedFilterRepository,
    private readonly feed:CatalogFeed,private readonly progress:PlaybackProgressService, private readonly enabled=true,private readonly editions=false,
    private readonly allowed:(profileId:number,movieId:number)=>boolean = ()=>true,
    private readonly household?:(profileId:number)=>{epoch:number;features:Record<string,number>}) {}

  capabilities({profileId,localOnly,canMaintain}:CatalogScope):Capabilities {
    const {installationId,dataEpoch,revision,personal,shelves}=this.installation.state(profileId);
    const extra=this.household?.(profileId);
    const permissions={localOnly,canMaintain:canMaintain && !extra?.features.restricted};
    const policyRevision=digest([profileId,permissions,extra?.epoch]);
    const features:Record<string,number>={...extra?.features,...(this.enabled?catalogFeatures:{queue:1}),...(this.editions?{editions:1}:{})};
    if (!permissions.canMaintain) delete features.askAdmin;
    if (features.restricted) {
      delete features.filters;
      delete features.markerAnalysis;
    }
    return {installationId,dataEpoch,profileId,permissions,policyRevision,features,
      catalogueRevision:digest([installationId,dataEpoch,policyRevision,revision,personal,shelves])};
  }
  private revision(scope:CatalogScope) { return this.capabilities(scope).catalogueRevision; }

  async drainProjection() { await this.projection.drain(); }

  groups(scope:CatalogScope) {
    const {revision,personal}=this.installation.state(scope.profileId);
    const key=this.capabilities(scope).policyRevision;
    const cached=this.cached.get(key);
    if (cached && cached.revision===revision) {
      if (cached.personal!==personal) {
        const viewer=this.files.personal(scope.profileId);
        cached.groups=cached.groups.map(group=>{
          let changed=false;
          const files=group.files.map(f=>{
            const progress=viewer.progress.get(f.id);
            const watched=viewer.watches.get(f.id);
            const listed=viewer.list.get(f.titleId) ?? null;
            const position=progress?.position ?? null,updated=progress?.updated ?? null,completedAt=watched?.completedAt ?? null;
            if (listed===f.listed && position===f.position && updated===f.updated && completedAt===f.completedAt &&
                Boolean(watched?.watched)===Boolean(f.watched)) return f;
            changed=true;
            return {...f,listed,position,updated,completedAt,watched:watched?.watched ?? 0};
          });
          return changed?summarize(files,scope.canMaintain):group;
        });
        cached.personal=personal;
      }
      return cached.groups;
    }
    const files=this.files.files(scope.profileId).filter(f=>this.allowed(scope.profileId,f.id));
    const maintain=this.capabilities(scope).permissions.canMaintain;
    const groups=[...groupFiles(files,f=>f.titleId).values()].map(entries=>summarize(entries,maintain));
    if (this.cached.size>=4) this.cached.delete(this.cached.keys().next().value!);
    this.cached.set(key,{revision,personal,groups});
    return groups;
  }
  private episodes(scope:CatalogScope,groups:Group[]) {
    return [...groupFiles(groups.flatMap(g=>g.files.filter(f=>f.episode!==null)),episodeKey).values()]
      .map(entries=>summarize(entries,scope.canMaintain,true));
  }
  private group(scope:CatalogScope,key:string) {
    const parent=this.groups(scope).find(g=>g.item.key===key.split('.')[0]);
    if (!parent) throw missing();
    if (parent.item.key===key) return parent;
    const result=this.episodes(scope,[parent]).find(g=>g.item.key===key);
    if (!result) throw missing();
    return result;
  }
  private page(scope:CatalogScope,rows:Group[],query:BrowseQuery,section:string): BrowsePage {
    const revision=this.revision(scope);
    const {cursor,limit,...filters}=query;
    const token=(index:number)=>index+'.'+digest([section,revision,filters,index,rows[index-1]?.item.key]);
    const offset=cursor?Number(cursor.split('.')[0]):0;
    if (cursor!==undefined && (!Number.isSafeInteger(offset) || offset<1 || offset>rows.length || cursor!==token(offset))) throw conflict();
    return {items:rows.slice(offset,offset+limit).map(g=>g.item),total:rows.length,revision,
      nextCursor:offset+limit<rows.length?token(offset+limit):null};
  }

  browse(scope:CatalogScope,query:BrowseQuery,section='catalog') {
    if (query.filterId) {
      const filter=this.saved(scope).find(f=>f.id===query.filterId);
      if (!filter) throw missing();
      query={...query,...filter.rules};
    }
    const cacheKey=digest([this.revision(scope),section,{...query,cursor:undefined,limit:undefined}]);
    const ordered=this.ordered.get(cacheKey);
    if (ordered) return this.page(scope,ordered,query,section);
    const groups=this.groups(scope);
    const pool=query.kind==='episode' || query.group==='episode'?this.episodes(scope,groups):groups;
    const ids=query.q?this.projection.searchIds(query.q):undefined;
    const entries=pool.filter(g=>(section!=='list' || g.item.inList) && matches(g,query,ids));
    const term=normalize(query.q ?? '');
    if (!entries.length && term.length>=4 && term.length<=48 && !/^tt\d+$/.test(term) &&
        (!query.group || query.group==='title')) {
      // A single edit leaves one end intact. Filter across the whole catalogue
      // before spending the edit-comparison budget, irrespective of title ID order.
      const half=Math.floor(term.length/2);
      const prefix=term.slice(0,half),suffix=term.slice(-half);
      let budget=2000;
      for (const g of pool) {
        const candidate=normalize(g.item.title);
        if (Math.abs(candidate.length-term.length)>1 || !(candidate.startsWith(prefix) || candidate.endsWith(suffix))) continue;
        if (budget--===0) break;
        if ((section!=='list' || g.item.inList) && matches(g,{...query,q:undefined}) && nearTitle(term,candidate))
          entries.push({...g,item:{...g.item,reason:'Similar spelling'}});
        if (entries.length>=24) break;
      }
    }
    const order=(a:Group,b:Group)=>{
      if (section==='list') return byList(a,b);
      if (term) {
        const exact=Number(normalize(b.item.title)===term)-Number(normalize(a.item.title)===term);
        if (exact) return exact;
      }
      if (query.sort==='added') return byAdded(a,b);
      if (query.sort==='year') return (b.item.year ?? 0)-(a.item.year ?? 0);
      if (query.sort==='quality') return (b.selected.height ?? 0)-(a.selected.height ?? 0);
      if (query.sort==='rating') return (b.item.rating ?? 0)-(a.item.rating ?? 0);
      return normalize(a.item.title).localeCompare(normalize(b.item.title));
    };
    entries.sort((a,b)=>order(a,b)||a.item.key.localeCompare(b.item.key));
    if (!term && entries.length<=25000) {
      if (this.ordered.size>=6) this.ordered.delete(this.ordered.keys().next().value!);
      this.ordered.set(cacheKey,entries);
    }
    const page=this.page(scope,entries,query,section);
    if (term) page.items=page.items.map(item=>({...item,reason:item.reason ?? (normalize(item.title)===term?'Exact title':query.group ?? 'Metadata match')}));
    return page;
  }
  resolveFile(scope:CatalogScope,id:number) {
    for (const group of this.groups(scope)) {
      const file=group.files.find(f=>f.id===id);
      if (file) {
        const peers=this.files.peers(id).filter(peer=>this.allowed(scope.profileId,peer));
        return {titleId:file.titleId,seasonId:file.season===null ? null : seasonKey(file),peerMovieIds:[id,...peers]};
      }
    }
    throw missing();
  }
  detail(scope:CatalogScope,key:string,series=false):TitleDetail {
    const {files,item,selected}=this.group(scope,key);
    if (series && item.kind!=='series') throw missing();
    return { item,seasons:item.kind==='series'?seasons(files):[],revision:this.revision(scope),
      versions:versions(files.filter(f=>episodeKey(f)===episodeKey(selected))),resumeMovieId:item.movieId };
  }
  season(scope:CatalogScope,key:string,season:string,query:BrowseQuery) {
    const episodes=this.episodes(scope,[this.group(scope,key)]).filter(g=>seasonKey(g.selected)===season);
    if (!episodes.length) throw missing();
    return this.page(scope,episodes,query,season);
  }
  mark(scope:CatalogScope,key:string,body:{expectedRevision:string;confirmedCount:number;watched:boolean}) {
    return this.files.transaction(()=>{
      if (this.revision(scope)!==body.expectedRevision) throw conflict();
      const parent=this.group(scope,key.split('.')[0]);
      const works=this.episodes(scope,[parent]).filter(g=>seasonKey(g.selected)===key && g.item.available);
      if (!works.length) throw missing();
      if (body.confirmedCount!==works.length) throw conflict();
      let changed=0;
      for (const g of works) {
        if (g.item.watched!==body.watched) changed++;
        for (const f of g.files) if (!f.missing) this.progress.setWatched(f.id,scope,body.watched);
      }
      return {changed,revision:this.revision(scope)};
    });
  }
  membership(scope:CatalogScope,key:string,inList:boolean) {
    this.list.set(scope.profileId,this.group(scope,key).selected.titleId,inList);
    return {inList,revision:this.revision(scope)};
  }
  prefs(scope:CatalogScope,patch?:Partial<Preferences>) {
    const before=this.preferences.get(scope.profileId);
    return patch?this.preferences.save(scope.profileId,{...before,...patch}):before;
  }
  saved(scope:CatalogScope) { return this.filters.list(scope.profileId); }
  save(scope:CatalogScope,value:Partial<Omit<SavedFilter,'id'>>,id?:string) {
    const all=this.saved(scope);
    const previous=all.find(saved=>saved.id===id);
    if (id && !previous) throw missing();
    if (!id && all.length>=50) throw new CatalogError(409,'FILTER_LIMIT');
    const name=value.name ?? previous?.name;
    const rules=value.rules ?? previous?.rules;
    if (!name || !rules) throw new CatalogError(400,'INVALID_FILTER');
    return this.filters.save(scope.profileId,{id:id ?? randomUUID(),name,rules});
  }
  remove(scope:CatalogScope,id:string) { this.filters.remove(scope.profileId,id); }
  private rows(scope:CatalogScope) {
    const key=this.revision(scope);
    const rows=this.feeds.get(key);
    if (rows) return rows;
    const restricted=this.capabilities(scope).features.restricted===1;
    const result=this.feed.rows(this.groups(scope),this.prefs(scope),restricted?[]:this.saved(scope),restricted);
    if (this.feeds.size>=3) this.feeds.delete(this.feeds.keys().next().value!);
    this.feeds.set(key,result);
    return result;
  }
  home(scope:CatalogScope):Home {
    const rows=this.rows(scope).map((row,i)=>({id:row.id,title:row.title,page:i<3?this.page(scope,row.groups,{limit:10},'row-'+row.id):null}));
    return {rows,revision:this.revision(scope),expiresAtMs:Date.now()+60000};
  }
  row(scope:CatalogScope,id:string,query:BrowseQuery) {
    const row=this.rows(scope).find(r=>r.id===id);
    if (!row) throw missing();
    return this.page(scope,row.groups,query,'row-'+id);
  }
}
