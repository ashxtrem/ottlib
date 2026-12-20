import type { BrowseItem, BrowsePage } from '@ottlib/shared/catalog';
import { useArt } from '../household/media';
import { useRef } from 'react';
import { useRowOffset } from '../hooks/useRowOffset';
import { Link } from 'react-router-dom';
import { useToast } from '../hooks/useToast';
import { useHiddenTitles } from '../hooks/useHiddenTitles';
import { personal, useEdit, useCapabilities } from './useCatalog';

export const button='inline-block rounded-xl border border-border-strong px-3 py-2 text-sm hover:bg-surface-raised focus-visible:outline-accent disabled:opacity-50';
export const primary='inline-block rounded-xl bg-accent px-4 py-2 font-semibold text-accent-foreground hover:bg-accent-hover';
export const field='min-w-0 rounded-lg border border-border bg-surface px-3 py-2';
export const detailPath=(item:BrowseItem)=>(item.kind==='series'?'/series/':'/titles/')+encodeURIComponent(item.key);
export const minutes=(ms:number|null)=>ms==null?'':Math.floor(ms/60000)+' min';
export function ListButton({item}:{item:BrowseItem}) {
  const edit=useEdit();
  const {show}=useToast();
  const path=personal+'/list/'+encodeURIComponent(item.seriesId ?? item.key);
  const change=(add:boolean)=>({path,method:add?'PUT':'DELETE'});
  return <button className={button} disabled={edit.isPending} aria-pressed={item.inList}
    onClick={()=>edit.mutate({...change(!item.inList),after:()=>show(item.inList?'Removed from My List':'Added to My List','success',
      {action:{label:'Undo',onClick:()=>edit.mutate(change(item.inList))}})})}>
    {item.inList?'− My List':'+ My List'}</button>;
}

export function wideArt({artwork,kind,watched}:Pick<BrowseItem,'artwork'|'kind'|'watched'>) {
  const still=kind==='episode' && watched ? artwork.still480 ?? artwork.still960 : undefined;
  return still ?? artwork.backdrop480 ?? artwork.fallback480 ?? artwork.poster240;
}

export function Art({item,wide=false}:{item:BrowseItem;wide?:boolean}) {
  const url=useArt(wide?wideArt(item):item.artwork.poster240);
  return <div className={wide?'aspect-video overflow-hidden rounded-xl bg-surface-raised':'aspect-[2/3] overflow-hidden rounded-xl bg-surface-raised'}>
    {url && <img key={url} loading="lazy" decoding="async" alt="" className="h-full w-full object-cover transition-transform group-hover:scale-105"
      src={url} onError={e=>e.currentTarget.hidden=true}/>}</div>;
}

export function Cards({page,row=false,rowId,offline=false,collection=false}:{page:BrowsePage;row?:boolean;rowId?:string;offline?:boolean;collection?:boolean}) {
  const {isHidden}=useHiddenTitles();
  const {scope,caps}=useCapabilities();
  const ref=useRef<HTMLDivElement>(null);
  useRowOffset(ref,scope+':'+rowId,true);
  return <div ref={row?ref:undefined} className={row?'flex snap-x gap-4 overflow-x-auto p-1 pb-4':'grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6'}>
    {page.items.filter(item=>!item.movieId || !isHidden({id:item.movieId,showKey:item.showKey})).map(item=>
      <article data-card-id={item.key} data-card-row={rowId} key={item.key} className={row?'w-36 shrink-0 snap-start space-y-2 md:w-44':'min-w-0 space-y-2'}>
        <Link className="group block space-y-1 rounded-xl hover:text-accent" to={detailPath(item)+(collection?'?intent=collection':'')}>
          <Art item={item}/>
          {item.resumePositionMs!=null && !!item.durationMs && <progress className="block h-1 w-full accent-accent" value={item.resumePositionMs} max={item.durationMs}/>}
          <h3 className="line-clamp-2 font-semibold">{item.title}</h3>
          <p className="text-sm text-muted">{[item.year,item.kind,item.watched?'Watched':null,!item.available?'Unavailable':null,item.reason].filter(Boolean).join(' · ')}</p>
        </Link>
        {caps?.features.list===1 && !offline && <ListButton item={item}/>}
      </article>)}
  </div>;
}

export function Status({query}:{query:{offline:boolean;updated:number;isPending:boolean;refreshing?:boolean;refetch:()=>unknown}}) {
  if(query.offline && query.refreshing && !query.updated) return <p role="status">Connecting…</p>;
  if(query.offline) return <p role="status" className="my-3 text-muted">{query.updated?'Offline · Last refreshed '+new Date(query.updated).toLocaleString()+' · Reconnect to play or edit.':'Could not load this page.'}
    <button className={button} onClick={()=>query.refetch()}>Reconnect</button></p>;
  return query.isPending?<p role="status" data-loading-anchor>Loading…</p>:null;
}
