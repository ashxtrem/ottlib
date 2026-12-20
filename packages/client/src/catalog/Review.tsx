import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { DisplacedViewerState, IdentityChange } from '@ottlib/shared/catalog';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useMaintenanceStatus } from '../hooks/useMaintenanceStatus';
import { useCurrentProfile } from '../hooks/useProfile';
import { getProfileToken } from '../hooks/profileSession';
import { api } from '../hooks/apiClient';
import { useCapabilities, useCatalog, useEdit } from './useCatalog';
import { Status, button, field, minutes } from './Cards';

export function Displaced({id}:{id:number}) {
  const path='/api/movies/'+id+'/displaced-state';
  const archive=useCatalog<DisplacedViewerState[]>(path);
  const edit=useEdit();
  if(!archive.data?.length) return null;
  return <details><summary className="cursor-pointer">Previous viewing state ({archive.data.length})</summary>
    {archive.data.map(entry=><div className="my-2 space-x-3" key={entry.id}>
      <span>{entry.archivedAt} · {entry.watched?'Watched':'Unwatched'} {minutes(entry.positionMs)}</span>
      {entry.matchesOriginal?<button className={button} disabled={edit.isPending || archive.offline} onClick={()=>{
        if(confirm('Restore this viewing state to the original file?')) edit.mutate({path,method:'POST',body:{archiveId:entry.id,confirmed:true}});
      }}>Restore</button>:<span>Different identity</span>}
    </div>)}
  </details>;
}

// S1 exposes an owner-only report without a public shared DTO.
type Report={revision:string;files:Array<{movieId:number;titleId:string;editionId:string;season:number|null;episode:number|null;unresolved:boolean}>;
  changes:Array<{movieId:number;changedAt:string;action:string;oldTitle:string;newTitle:string;oldEdition:string;newEdition:string}>};

function useCorrections() {
  const client=useQueryClient();
  const token=useCurrentProfile().data?.token;
  return useMutation({
    networkMode:'always',
    mutationFn:async (changes:IdentityChange[])=>{
      let expectedRevision=changes[0].expectedRevision;
      for(const [index,change] of changes.entries()) {
        try {
          if(token!==getProfileToken()) throw Error('Profile changed');
          const result=await api<Report>('/api/catalog/identity',{method:'POST',body:JSON.stringify({...change,expectedRevision})},token);
          expectedRevision=result.revision;
        } catch(e) { throw Error(index+' changes confirmed. Review the refreshed report before continuing. '+(e as Error).message); }
      }
    },
    onSettled:()=>client.invalidateQueries()
  });
}

export function Review() {
  const owner=useCapabilities().owner;
  const allowed=useMaintenanceStatus().data?.canMaintain===true && !!owner;
  const report=useCatalog<Report>('/api/catalog/review',allowed);
  const apply=useCorrections();
  const [action,choose]=useState<IdentityChange['action']>('split');
  const [target,setTarget]=useState('');
  const [selection,set]=useState<number[]>([]);
  const [only,setOnly]=useState(false);
  const [limit,more]=useState(100);
  if(!allowed) return <p>Owner maintenance access required.</p>;
  if(!report.data || report.offline) return <Status query={report}/>;
  const {files,changes,revision}=report.data;
  const dest=files.find(f=>f.movieId===Number(target));
  const preview=files.filter(f=>selection.includes(f.movieId));
  const ready=preview.length && (action==='split' || (dest && !selection.includes(dest.movieId)));
  return <section className="space-y-5 break-all">
    <h1 className="text-2xl font-bold">Review file identities</h1>
    <p>Split creates a separate title per file. Merge groups titles while retaining separate progress. Only share a timeline for verified identical cuts. This can affect every profile.</p>
    <fieldset disabled={apply.isPending} className="space-y-4">
      <label><input type="checkbox" checked={only} onChange={()=>setOnly(!only)}/> Unresolved only</label>
      <div className="max-h-80 overflow-y-auto rounded-xl bg-surface p-3">
        {files.filter(f=>!only || f.unresolved).slice(0,limit).map(f=><div className="flex gap-3 py-1" key={f.movieId}>
          <input type="checkbox" aria-label={'File '+f.movieId} checked={selection.includes(f.movieId)}
            onChange={e=>set(e.target.checked?[...selection,f.movieId]:selection.filter(id=>id!==f.movieId))}/>
          <Link to={'/movie/'+f.movieId} className="text-accent">#{f.movieId}</Link>
          <span>{f.titleId} · {f.editionId} {f.episode!=null?'S'+f.season+' E'+f.episode:''}</span>
        </div>)}
        {limit<files.length && <button className={button} onClick={()=>more(limit+100)}>More files</button>}
      </div>
      <select className={field} aria-label="Correction" value={action} onChange={e=>choose(e.target.value as typeof action)}>
        <option value="split">Split</option><option value="merge">Merge</option><option value="timeline">Share timeline</option>
      </select>
      {action!=='split' && <input className={field} aria-label="Destination file ID" placeholder="Destination file ID" value={target} onChange={e=>setTarget(e.target.value)}/>}
      {preview.map(f=><p key={f.movieId}>#{f.movieId} · {f.titleId} → {action==='split'?'new title':action==='timeline'?dest?.editionId:dest?.titleId}</p>)}
      <button disabled={!ready} className={button} onClick={()=>{
        if(confirm('Apply '+preview.length+' changes one by one? Earlier changes will remain if a later one fails.'))
          apply.mutate(preview.map(f=>({action,movieId:f.movieId,targetId:action==='split'?undefined:dest?.movieId,confirmed:true,expectedRevision:revision})),{onSettled:()=>set([])});
      }}>Confirm changes</button>
    </fieldset>
    {apply.error && <p role="alert">{apply.error.message}</p>}
    <h2 className="text-lg font-bold">Recent changes</h2>
    {changes.map((c,i)=><p key={i}>{c.changedAt} · {c.action} #{c.movieId} · {c.oldTitle} / {c.oldEdition} → {c.newTitle} / {c.newEdition}</p>)}
  </section>;
}
