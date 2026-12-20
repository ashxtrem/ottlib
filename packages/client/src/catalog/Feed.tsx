import { Link, useParams, useSearchParams } from 'react-router-dom';
import type { BrowsePage, Home, HomeRow, Preferences } from '@ottlib/shared/catalog';
import { useLazyRow } from '../hooks/useLazyRow';
import { personal, useCatalog, useEdit, usePreferences } from './useCatalog';
import { Cards, Status, button, field } from './Cards';

export function PreferencesPanel({rows}:{rows:HomeRow[]}) {
  const prefs=usePreferences().data;
  const edit=useEdit();
  if(!prefs) return null;
  const save=(body:Partial<Preferences>)=>edit.mutate({path:personal+'/preferences',method:'PATCH',body});
  const ids=rows.map(row=>row.id);
  return <details className="rounded-xl border border-border p-4">
    <summary className="cursor-pointer">Customize Home & playback</summary>
    <fieldset disabled={edit.isPending} className="mt-3 space-y-3">
      {(['personalization','autoplaySeries','autoplayShelf'] as const).map((key,i)=>
        <label className="block" key={key}><input type="checkbox" checked={prefs[key]} onChange={e=>save({[key]:e.target.checked})}/>
          {' '+['Personal recommendations','Autoplay series','Autoplay ordered shelves'][i]}</label>)}
      {(['audioLanguage','subtitleLanguage'] as const).map((key,i)=>
        <label className="block" key={key}>{i?'Subtitles':'Audio'} <input className={field} placeholder="Language code" maxLength={100}
          defaultValue={prefs[key] ?? ''} onBlur={e=>{if(e.target.value.trim()!==(prefs[key] ?? ''))save({[key]:e.target.value.trim() || null});}}/></label>)}
      {rows.slice(0,50).map(({id,title},i)=><div className="flex flex-wrap items-center gap-2" key={id}>
        <span className="mr-auto">{title}</span>
        {[-1,1].map(delta=><button key={delta} className={button} disabled={!ids[i+delta] || i+delta>=50} onClick={()=>{
          const order=ids.slice(0,50); order.splice(i,1);order.splice(i+delta,0,id);save({rowOrder:order});
        }}>{delta<0?'Move up':'Move down'}</button>)}
        <button className={button} onClick={()=>save({hiddenRows:[...prefs.hiddenRows,id]})}>Hide</button>
      </div>)}
      <button className={button} onClick={()=>save({rowOrder:[],hiddenRows:[]})}>Reset row order and visibility</button>
    </fieldset>
  </details>;
}

function Row({row,index,offline}:{row:HomeRow;index:number;offline:boolean}) {
  const {near,ref}=useLazyRow(index);
  const extra=useCatalog<BrowsePage>('/api/home/rows/'+encodeURIComponent(row.id)+'?limit=10',near && !row.page);
  const page=row.page ?? extra.data;
  return <div ref={ref} data-row-pending={page?undefined:row.id} className="min-h-72">
    <Link className="mb-3 inline-block text-xl font-semibold hover:text-accent" to={'/rows/'+encodeURIComponent(row.id)}>{row.title} ›</Link>
    {near && !row.page && <Status query={extra}/>}
    {page && <Cards page={page} row rowId={row.id} collection={row.id==='collections'} offline={offline || (!row.page && extra.offline)}/>}
  </div>;
}

export function Feed() {
  const home=useCatalog<Home>('/api/home',true,true);
  return <section className="space-y-6">
    <Status query={home}/>
    {home.data && !home.offline && <PreferencesPanel rows={home.data.rows}/>}
    {home.data?.rows.map((row,index)=><Row key={row.id} row={row} index={index} offline={home.offline}/>)}
    {home.data?.rows.length===0 && <Link className={button} to="/catalog">Explore your library</Link>}
  </section>;
}

export function FeedRow() {
  const {id}=useParams();
  const [params,set]=useSearchParams();
  const page=useCatalog<BrowsePage>('/api/home/rows/'+encodeURIComponent(id!)+'?'+params);
  return <section className="space-y-4"><Status query={page}/>
    {params.has('cursor') && <button className={button} onClick={()=>set({})}>First page</button>}
    {page.data && <Cards page={page.data} collection={id==='collections'} offline={page.offline}/>}
    {page.data?.nextCursor && <button className={button} onClick={()=>set({cursor:page.data!.nextCursor!})}>Next page</button>}
  </section>;
}
