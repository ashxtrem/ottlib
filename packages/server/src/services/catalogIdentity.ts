import type { DisplacedViewerStateRepository } from '../repositories/displacedViewerStateRepository.js';
import { randomUUID } from 'node:crypto';
import type { IdentityChange,CatalogReview } from '@ottlib/shared/catalog';
import type { CatalogRepository } from '../repositories/catalogRepository.js';
import type { CatalogTitleRepository } from '../repositories/catalogTitleRepository.js';
import type { IdentityChangeRepository } from '../repositories/identityChangeRepository.js';
import type { ProfileListRepository } from '../repositories/profileListRepository.js';
import type { ProfileRepository } from '../repositories/profileRepository.js';
import { CatalogError, type CatalogScope, type CatalogService } from './catalogService.js';

export class CatalogIdentity {
  constructor(private readonly catalog:CatalogService,private readonly profiles:ProfileRepository,
    private readonly files:CatalogRepository,private readonly titles:CatalogTitleRepository,
    private readonly changes:IdentityChangeRepository,private readonly list:ProfileListRepository,
    private readonly displaced:DisplacedViewerStateRepository) {}
  archived(scope:CatalogScope,id:number) {
    if (!this.catalog.groups(scope).some(g=>g.files.some(f=>f.id===id))) throw new CatalogError(404,'UNAVAILABLE_TITLE');
    return this.displaced.list(scope.profileId,id);
  }
  recover(scope:CatalogScope,id:number,archive:number) {
    this.archived(scope,id);
    if (!this.displaced.restore(scope.profileId,id,archive)) throw new CatalogError(409,'RESTORE_CONFLICT');
    return this.archived(scope,id);
  }
  review(scope:CatalogScope):CatalogReview {
    if (!scope.canMaintain || !this.profiles.get(scope.profileId)?.isOwner) throw new CatalogError(403,'ACCESS_DENIED');
    const files=this.catalog.groups(scope).flatMap(g=>g.files.map(f=>({
      movieId:f.id,titleId:f.titleId,editionId:f.edition,season:f.season,episode:f.episode,unresolved:g.item.kind==='unresolved'
    })));
    return {revision:this.catalog.capabilities(scope).catalogueRevision,files,changes:this.changes.recent()};
  }
  apply(scope:CatalogScope,change:IdentityChange) {
    return this.files.transaction(()=>{
      if (this.review(scope).revision!==change.expectedRevision) throw new CatalogError(409,'REVISION_CONFLICT');
      const files=this.files.files(scope.profileId);
      const source=files.find(f=>f.id===change.movieId);
      const target=files.find(f=>f.id===change.targetId);
      if (!source) throw new CatalogError(404,'UNAVAILABLE_TITLE');
      let timeline:string|null=null;
      let title:string;
      const affected=[source.id,...this.files.peers(source.id)];
      if (change.action==='split') title=this.titles.resolve('manual:'+randomUUID());
      else {
        if (!target || source.id===target.id || source.metadata_media_type!==target.metadata_media_type ||
          Boolean(source.episode)!==Boolean(target.episode)) throw new CatalogError(409,'INCOMPATIBLE_TITLE');
        title=target.titleId;
        if (change.action==='timeline') {
          if (source.missing || target.missing || source.metadata_status!=='matched' || target.metadata_status!=='matched' ||
              !source.duration || source.duration<=0 || source.duration!==target.duration || source.titleId!==title ||
              source.season!==target.season || source.episode!==target.episode ||
              this.files.peers(source.id).length ||
              !this.files.reconcile(source.id,target.id)) throw new CatalogError(409,'TIMELINE_CONFLICT');
          timeline=this.files.timeline(target.id) ?? randomUUID();
          affected.push(target.id,...this.files.peers(target.id));
          this.files.assign(target.id,title,timeline);
          for (const peer of this.files.peers(target.id)) {
            if (!this.files.reconcile(peer,target.id)) throw new CatalogError(409,'TIMELINE_CONFLICT');
          }
          this.changes.append({actor:scope.profileId,movieId:target.id,action:change.action,
            oldTitle:title,newTitle:title,oldEdition:target.edition,newEdition:timeline});
        }
      }
      this.files.invalidate(affected);
      this.files.assign(source.id,title,timeline);
      this.list.transferOrphan(source.titleId,title);
      this.changes.append({actor:scope.profileId,movieId:source.id,action:change.action,oldTitle:source.titleId,
        newTitle:title,oldEdition:source.edition,newEdition:timeline ?? this.files.files(scope.profileId).find(f=>f.id===source.id)!.edition});
      return this.review(scope);
    });
  }
}
