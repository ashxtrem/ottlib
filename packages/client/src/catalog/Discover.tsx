import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { VoiceSearch } from './VoiceSearch';
import { useRef,useState } from 'react';
import { filterSchema, type BrowsePage, type SavedFilter } from '@ottlib/shared/catalog';
import { useDebouncedValue } from '../hooks/useDebouncedValue';
import { useRecentSearches } from '../hooks/useRecentSearches';
import { librarySearchInputId } from '../components/LibrarySearchInput';
import { Cards, Status, button, field, detailPath } from './Cards';
import { useCatalog, useEdit, useCapabilities, personal } from './useCatalog';

const facets = {genre:'Genre',actor:'Actor',director:'Director',year:'Year',quality:'Resolution',audioLanguage:'Audio language',
  maxRuntime:'Max minutes',minRating:'Min rating',collection:'Collection ID'};
const choices = {kind:['movie','series','episode','unresolved'],watched:['true','false'],available:['true','false'],hdr:['true','false']};
export function rulesOf(params:URLSearchParams) {
  return filterSchema.safeParse(Object.fromEntries([...params].filter(([key])=>key in filterSchema.shape)));
}

function SmartFilters({total}:{total?:number}) {
  const [params,set]=useSearchParams();
  const [name,setName]=useState('');
  const [id,select]=useState('');
  const path=personal+'/filters';
  const saved=useCatalog<SavedFilter[]>(path);
  const edit=useEdit();
  const rules=rulesOf(params);
  return <div className="flex flex-wrap items-center gap-2">
    <select aria-label="Smart collection" className={field} value={id} onChange={e=>{
      const item=saved.data?.find(x=>x.id===e.target.value);
      select(item?.id ?? ''); setName(item?.name ?? '');
      set(new URLSearchParams(Object.entries(item?.rules ?? {}).map(([k,v])=>[k,String(v)])));
    }}><option value="">New smart collection</option>{saved.data?.map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</select>
    <input className={field} aria-label="Collection name" maxLength={100} value={name} placeholder="Collection name" onChange={e=>setName(e.target.value)}/>
    <button className={button} disabled={total===undefined || edit.isPending || !rules.success || !name.trim() || !!params.get('q') || !!params.get('seek')}
      onClick={()=>edit.mutate({path:id?path+'/'+id:path,method:id?'PATCH':'POST',body:{name,rules:rules.data}})}>
      {id?'Update':'Save'} filters · {total ?? "…"} matches</button>
    {id && <button className={button} disabled={edit.isPending} onClick={()=>{
      if(confirm('Remove this saved collection?')) edit.mutate({path:path+'/'+id,method:'DELETE'},{onSuccess:()=>{select('');setName('');}});
    }}>Delete</button>}
    {(params.has('q') || params.has('seek')) && <p>Clear the search and A–Z jump to save filters.</p>}
  </div>;
}

export function Discover() {
  const list=useLocation().pathname==='/my-list';
  const [params,set]=useSearchParams();
  const {scope,owner,caps}=useCapabilities();
  const term=params.get('q') ?? '';
  const {recents,forget}=useRecentSearches(term,scope ?? undefined,!caps?.features.protectedMedia);
  const query=useDebouncedValue(params.toString());
  const current=new URLSearchParams(query);
  const search=current.get('q');
  const page=useCatalog<BrowsePage>((list?personal+'/list':search?'/api/search':'/api/catalog')+'?'+query,true,!search);
  const suggestions=useCatalog<BrowsePage>('/api/search/suggest?q='+encodeURIComponent(search ?? ''),!!search && !list);
  const positions=useRef(new Map<string,string>());
  const change=(key:string,value:string,replace=false)=>{
    const next=new URLSearchParams(params);
    if(key==='group'){
      const previous=params.get('group') ?? '';
      positions.current.set(previous,params.get('cursor') ?? '');
      next.delete('cursor');
      const cursor=positions.current.get(value);
      if(cursor)next.set('cursor',cursor);
    } else if(key!=='cursor'){
      positions.current.clear();
      next.delete('cursor');
    }
    if(key==='sort'|| key==='q') next.delete('seek');
    if(key==='q' && !value) next.delete('group');
    if(value) next.set(key,value); else next.delete(key);
    set(next,{replace});
  };
  const dropdown=(key:string,options:string[])=><label key={key} className="flex items-center gap-2 capitalize">{key}
    <select className={field} value={params.get(key) ?? ''} onChange={e=>change(key,e.target.value)}>
      <option value="">Default</option>{options.map(x=><option key={x}>{x}</option>)}</select></label>;
  return <section className="space-y-5">
    <header className="flex flex-wrap items-center gap-4"><h1 className="mr-auto text-2xl font-bold">{list?'My List':'Browse library'} · {page.data?.total ?? '…'}</h1>
      {!caps?.features.restricted && <Link to="/library" className={button}>Files</Link>}{owner && <Link to="/review" className={button}>Review identities</Link>}</header>
    <input type="search" id={librarySearchInputId} className={field+' w-full'} aria-label="Search titles and people" placeholder="Search titles, people, year or IMDb ID" maxLength={128}
      value={term} onChange={e=>change('q',e.target.value,true)}/>
    <VoiceSearch onText={text=>change('q',text)}/>
    <div className="flex flex-wrap gap-3">
      {term?suggestions.data?.items.map(i=><Link className={button} key={i.key} to={detailPath(i)}>{i.title}</Link>):
        recents.map(r=><span key={r}><button className="text-accent" onClick={()=>change('q',r)}>{r}</button>
          <button className="px-2" aria-label={'Forget '+r} onClick={()=>forget(r)}>×</button></span>)}
    </div>
    <div className="flex flex-wrap items-center gap-3">
      {dropdown('kind',choices.kind)}
      {!list && dropdown('sort',['title','year','added','rating','quality'])}
      {term && dropdown('group',['title','episode','actor','director','collection'])}
      <button className={button} onClick={()=>set({})}>Clear</button>
    </div>
    <details className="rounded-xl bg-surface p-4">
      <summary className="cursor-pointer">Filters & smart collections</summary>
      <div className="my-4 grid gap-3 sm:grid-cols-2 md:grid-cols-3">
        {Object.entries(facets).map(([key,label])=><label className="grid gap-1" key={key}>{label}
          <input className={field} maxLength={100} value={params.get(key) ?? ''} onChange={e=>change(key,e.target.value,true)}/></label>)}
        {Object.entries(choices).slice(1).map(([k,opts])=>dropdown(k,opts))}
      </div>
      {!list && caps?.features.filters===1 && <SmartFilters total={page.offline || query!==params.toString()?undefined:page.data?.total}/>}
    </details>
    {!term && !list && (params.get('sort') ?? 'title')==='title' && <nav aria-label="Jump to title" className="flex flex-wrap">
      {[...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].map(letter=><button className="p-2 hover:text-accent" aria-pressed={params.get('seek')===letter}
        key={letter} onClick={()=>change('seek',letter)}>{letter}</button>)}</nav>}
    <Status query={page}/>
    {params.has('cursor') && <button className={button} onClick={()=>change('cursor','')}>First page</button>}
    {page.data && <Cards page={page.data} offline={page.offline} collection={params.has('collection') || params.get('group')==='collection'}/>}
    {page.data?.nextCursor && <button className={button} onClick={()=>{change('cursor',page.data!.nextCursor!);window.scrollTo(0,0);}}>Next page</button>}
  </section>;
}
