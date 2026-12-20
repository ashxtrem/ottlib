import { useState } from 'react';
import type { Marker,MarkerInput,MarkerAnalysis } from '@ottlib/shared/household';
import { button,field } from '../catalog/Cards';
import { useCapabilities } from '../catalog/useCatalog';
import { useChange,usePrivate } from './useHousehold';

const path=(id:number)=>'/api/movies/'+id+'/markers';
type Range=MarkerInput['markers'][number];

export function currentMarker(markers:Marker[],position:number,duration:number) {
  const matches=markers.filter(m=>m.startMs<=position && position<m.endMs);
  const m=matches[0];
  if(matches.length!==1 || m.confidence!==1 || !['chapter','owner'].includes(m.source) ||
    !(duration>=m.endMs) || (m.kind!=='credits' && duration===m.endMs))return;
  return m;
}

export function MarkerSkip({id,position,duration,seek}:{id:number;position:number;duration:number;seek:(ms:number)=>void}) {
  const query=usePrivate<{markers:Marker[]}>(path(id));
  const marker=currentMarker(query.data?.markers ?? [],position,duration);
  if(!marker)return null;
  return <button className="absolute bottom-32 left-4 z-30 rounded-lg bg-white px-4 py-3 text-black"
    onClick={()=>seek(marker.endMs)}>Skip {marker.kind} · {marker.source}</button>;
}

function Editor({id,markers}:{id:number;markers:Marker[]}) {
  const {caps}=useCapabilities();
  const [ranges,set]=useState<Range[]>(()=>markers.map(({kind,startMs,endMs})=>({kind,startMs,endMs})));
  const save=useChange();
  const trial=useChange<MarkerAnalysis>();
  const candidate=trial.data?.candidate;
  const update=(i:number,patch:Partial<Range>)=>set(ranges.map((r,j)=>i===j?{...r,...patch}:r));
  return <form className="space-y-3" onSubmit={e=>{
    e.preventDefault();
    if(confirm('Replace all markers on this file? An empty list disables chapter suggestions.'))
      save.mutate({path:path(id),method:'PUT',body:{markers:ranges}});
  }}>
    <p>File #{id} · {markers[0]?.source ?? 'No markers'} · Use separate ranges in milliseconds.</p>
    {ranges.map((r,i)=><div className="flex flex-wrap gap-2" key={i}>
      <select className={field} aria-label="Marker type" value={r.kind} onChange={e=>update(i,{kind:e.target.value as Range['kind']})}>
        <option>intro</option><option>recap</option><option>credits</option>
      </select>
      {(['startMs','endMs'] as const).map(key=><label key={key}>{key}
        <input className={field+' w-32'} type="number" required min={key==='endMs'?r.startMs+1:0}
          value={Number.isNaN(r[key])?'':r[key]} onChange={e=>update(i,{[key]:e.target.valueAsNumber})}/></label>)}
      <button type="button" className={button} onClick={()=>set(ranges.filter((_,j)=>i!==j))}>Remove</button>
    </div>)}
    <button type="button" className={button} disabled={ranges.length>=12} onClick={()=>set([...ranges,{kind:'intro',startMs:0,endMs:1000}])}>Add range</button>
    <button className={button} disabled={save.isPending}>Save owner markers</button>
    {save.error && <p role="alert">{save.error.message}</p>}
    {save.isSuccess && <p role="status">Markers saved</p>}
    {caps?.features.markerAnalysis===1 && <>
      <button type="button" className={button} disabled={trial.isPending} onClick={()=>{
        if(confirm('Analyze repeated material across episodes for a possible intro?'))trial.mutate({path:path(id)+'/analyze',method:'POST'});
      }}>Try intro analysis</button>
      {trial.error && <p role="alert">{trial.error.message}</p>}
      {trial.isSuccess && !candidate && <p>No reliable candidate.</p>}
      {candidate && <p>Repeated intro · {candidate.startMs}–{candidate.endMs} ms · {Math.round(candidate.confidence*100)}% confidence
        <button type="button" className={button} disabled={ranges.length>=12} onClick={()=>{
          set([...ranges,{kind:'intro',startMs:candidate.startMs,endMs:candidate.endMs}]);trial.reset();
        }}>Confirm for draft</button></p>}
    </>}
  </form>;
}

export function MarkerEditor({id}:{id:number}) {
  const [open,toggle]=useState(false);
  const query=usePrivate<{markers:Marker[]}>(path(id),open);
  return <details className="basis-full" onToggle={e=>toggle(e.currentTarget.open)}>
    <summary className="cursor-pointer">Edit skip markers</summary>
    {query.data?<Editor id={id} markers={query.data.markers}/>:<p>{query.error?'Markers unavailable':'Loading…'}</p>}
  </details>;
}
