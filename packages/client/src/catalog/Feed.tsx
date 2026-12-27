import { Link, useParams, useSearchParams } from 'react-router-dom';
import type { BrowsePage, Home, HomeRow } from '@ottlib/shared/catalog';
import { useHiddenTitles } from '../hooks/useHiddenTitles';
import { AskShortcut } from '../ask/AskShortcut';
import { HomeAttentionCard } from '../components/HomeAttentionCard';
import { FeaturedTitle } from './FeaturedTitle';
import { useLazyRow } from '../hooks/useLazyRow';
import { useCatalog, useCapabilities } from './useCatalog';
import { Cards, Status, button } from './Cards';

function Row({row,index,offline}:{row:HomeRow;index:number;offline:boolean}) {
  const {near,ref}=useLazyRow(index);
  const extra=useCatalog<BrowsePage>('/api/home/rows/'+encodeURIComponent(row.id)+'?limit=10',near && !row.page);
  const page=row.page ?? extra.data;
  const {isHidden}=useHiddenTitles();
  const visible=page?.items.some(item=>!item.movieId || !isHidden({id:item.movieId,showKey:item.showKey}));
  if(page && !visible && !page.nextCursor) return null;
  return <div ref={ref} data-row-pending={page?undefined:row.id} className={page?'':'min-h-72'}>
    <h2 className="mb-2 text-xl font-semibold">
      <Link className="hover:text-accent" to={'/rows/'+encodeURIComponent(row.id)}>{row.title} <span className="text-muted">{page?.total} ›</span></Link>
    </h2>
    {near && !row.page && <Status query={extra}/>}
    {page && <Cards page={page} row rowId={row.id} collection={row.id==='collections'} offline={offline || (!row.page && extra.offline)}/>}
  </div>;
}

export function Feed() {
  const home=useCatalog<Home>('/api/home',true,true);
  const {caps}=useCapabilities();
  const {isHidden}=useHiddenTitles();
  const rows=home.data?.rows;
  const featured=rows?.map(row=>({row,item:row.page?.items.find(item=>
    !item.movieId || !isHidden({id:item.movieId,showKey:item.showKey}))})).find(entry=>entry.item);
  return <section className="space-y-6">
    <Status query={home}/>
    <AskShortcut />
    {!caps?.features.restricted && !caps?.features.protectedMedia && <HomeAttentionCard compact/>}
    {featured?.item && <FeaturedTitle item={featured.item} row={featured.row.id} offline={home.offline}/>}
    {rows && <div className="space-y-6">
      {rows.map((row,index)=><Row key={row.id} row={row} index={index} offline={home.offline}/>)}
      {/* Lazy shelves can resolve to zero visible titles. Only show the shortcut once all rows disappear. */}
      {!featured && <div data-browse-empty className="hidden space-y-4 only:block">
        <h1 className="text-xl font-semibold">Nothing on Home yet</h1>
        <div className="flex flex-wrap gap-2">
          <Link className={button} to="/catalog">Explore your library</Link>
          {!caps?.features.restricted && <Link className={button} to="/library">All files</Link>}
          {caps?.features.preferences===1 && <Link className={button} to="/customize-home">Customize Home</Link>}
        </div>
      </div>}
    </div>}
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
