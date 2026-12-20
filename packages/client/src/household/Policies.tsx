import { useEffect,useState } from 'react';
import { policySchema,type Policy } from '@ottlib/shared/household';
import { useProfiles } from '../hooks/useProfile';
import { useMovie } from '../hooks/useMovies';
import { button,primary,field } from '../catalog/Cards';
import { useChange,usePrivate } from './useHousehold';

export function preview(rule:Policy,id:number,age:number|null) {
  return !rule.deny.includes(id) && (rule.allow.includes(id) || (age===null?rule.allowUnrated:age<=rule.ceiling));
}

function Classification({id,rule}:{id:number;rule?:Policy}) {
  const path='/api/movies/'+id+'/classification';
  const query=usePrivate<{age:number|null}>(path);
  const movie=useMovie(String(id));
  const save=useChange();
  if(!query.data)return <p>{query.isPending?'Loading…':'File unavailable'}</p>;
  const {age}=query.data;
  return <form className="space-y-3" onSubmit={e=>{
    e.preventDefault();
    const value=new FormData(e.currentTarget).get('age');
    if(confirm('Change the minimum age for this file across all profiles?'))save.mutate({path,method:'PUT',body:{age:value?Number(value):null}});
  }}>
    <p>{movie.data?.title} · {age===null?'Unrated':age+'+'}</p>
    {rule && <p role="status">With the draft policy this file is {preview(rule,id,age)?'allowed':'blocked'}.</p>}
    <label>Minimum age <input className={field} type="number" min="0" max="18" name="age" defaultValue={age ?? ''} placeholder="Unrated"/></label>
    <button className={button} disabled={save.isPending}>Save classification</button>
    {save.error && <p role="alert">{save.error.message}</p>}
  </form>;
}

const ids=(text:string)=>text.trim()?text.trim().split(/[,\s]+/).map(Number):[];
function Draft({path,rule}:{path:string;rule:Policy|null}) {
  const [ceiling,set]=useState(rule?.ceiling ?? 10);
  const [allowUnrated,unrated]=useState(rule?.allowUnrated ?? false);
  const [allow,permit]=useState(rule?.allow.join(', ') ?? '');
  const [deny,block]=useState(rule?.deny.join(', ') ?? '');
  const [id,select]=useState('');
  const save=useChange();
  const draft=policySchema.safeParse({ceiling,allowUnrated,allow:ids(allow),deny:ids(deny)});
  return <>
    <fieldset className="grid max-w-lg gap-4" disabled={save.isPending}>
      <legend className="mb-3 font-semibold">{rule?'Restricted profile':'Unrestricted profile'}</legend>
      <label>Maximum age rating <input className={field} type="number" min="0" max="18" value={Number.isNaN(ceiling)?'':ceiling} onChange={e=>set(e.target.valueAsNumber)}/></label>
      <label><input type="checkbox" checked={allowUnrated} onChange={()=>unrated(!allowUnrated)}/> Allow unrated files</label>
      <p>Enter comma-separated file numbers from title details. A block always wins.</p>
      <label>Always allow <input className={field} value={allow} onChange={e=>permit(e.target.value)}/></label>
      <label>Always block <input className={field} value={deny} onChange={e=>block(e.target.value)}/></label>
      {!draft.success && <p role="alert">Choose an age from 0 to 18 and up to 500 positive file numbers per list.</p>}
      <button className={primary} disabled={!draft.success} onClick={()=>{
        if(draft.success && confirm('Apply these restrictions now? Active media links and pairings will expire.'))save.mutate({path,method:'PUT',body:draft.data});
      }}>Save restrictions</button>
      {rule && <button className={button} onClick={()=>{
        if(confirm('Give this profile unrestricted access?'))save.mutate({path,method:'PUT',body:null});
      }}>Remove restrictions</button>}
      {save.error && <p role="alert">{save.error.message}</p>}
    </fieldset>
    <h2 className="text-lg font-semibold">Preview and classify</h2>
    <label>File number <input type="number" className={field} min="1" value={id} onChange={e=>select(e.target.value)}/></label>
    {Number.isSafeInteger(Number(id)) && Number(id)>0 && <Classification key={id} id={Number(id)} rule={draft.data}/>}
  </>;
}

function PolicyForm({id}:{id:number}) {
  const path='/api/profiles/'+id+'/policy';
  const query=usePrivate<Policy|null>(path);
  // Classification increments the policy revision. Retain the form while the new scope loads,
  // and reset it only if this profile's actual saved rule changed.
  const [previous,remember]=useState<Policy|null>();
  useEffect(()=>{if(query.data!==undefined)remember(query.data);},[query.data]);
  const rule=query.data===undefined?previous:query.data;
  return <>
    {query.data===undefined && <p role="status">{query.isPending?'Loading…':'Policy unavailable'}
      {query.isError && <button className={button} onClick={()=>query.refetch()}>Retry</button>}</p>}
    {rule!==undefined && <fieldset disabled={query.data===undefined}>
      <Draft key={JSON.stringify(rule)} path={path} rule={rule}/>
    </fieldset>}
  </>;
}

export function Policies() {
  const profiles=useProfiles();
  const [id,select]=useState('');
  return <section className="space-y-5">
    <h1 className="text-2xl font-semibold">Kids profiles</h1>
    <p>In Settings, set a PIN for the owner and every other unrestricted profile before saving.</p>
    <select aria-label="Profile" className={field} value={id} onChange={e=>select(e.target.value)}>
      <option value="">Choose a profile</option>
      {profiles.data?.filter(p=>!p.isOwner).map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
    </select>
    {id && <PolicyForm key={id} id={Number(id)}/>}
  </section>;
}
