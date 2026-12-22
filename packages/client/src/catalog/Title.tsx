import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import type { BrowsePage, BrowseItem, Season, TitleDetail, QueueIntent } from '@ottlib/shared/catalog';
import { useCatalog, useEdit, useCapabilities } from './useCatalog';
import { Art, ListButton, Status, button, primary, detailPath, minutes } from './Cards';
import { editionKey, needsEditionCheck, selectedFile } from './edition';
import { pageStorage } from '../utils/pageStorage';
import { MarkerEditor } from '../household/Markers';
import { useAdjacent } from './useAdjacent';
import { TitleSuggestions } from '../components/Suggestions';

export const seriesPath=(id:string,season?:string)=>'/series/'+encodeURIComponent(id)+(season?'/seasons/'+encodeURIComponent(season):'');
export function playerPath(item:BrowseItem,id:number,intent:QueueIntent) {
  const params=new URLSearchParams({intent});
  if(item.seriesId) params.set('series',item.seriesId);
  return '/watch/'+id+'?'+params;
}
export function EpisodeList({series,season,cursor,next,player=false,disabled=false,currentEpisode}:{
  series:string;season:Season;cursor:string;next:(cursor:string)=>void;player?:boolean;disabled?:boolean;currentEpisode?:number|null
}) {
  const query=useCatalog<BrowsePage>('/api'+seriesPath(series,season.id)+(cursor?'?cursor='+encodeURIComponent(cursor):''),true,true);
  const {scope,cacheable}=useCapabilities();
  const destination=(item:BrowseItem)=>{
    const key=scope && cacheable?editionKey(scope,item):null;
    const saved=key?pageStorage().getItem(key):null;
    return needsEditionCheck(item,saved)?detailPath(item):playerPath(item,item.movieId!,'series');
  };
  const adjacent=useAdjacent('/api'+seriesPath(series,season.id),season,currentEpisode,query.data?.revision);
  return <div className="space-y-3">
    {adjacent?.map(item=>item.canPlay && item.movieId && !item.requiresConfirmation && !disabled && !query.offline &&
      <Link key={item.key} replace={player} className={button} to={destination(item)}>
        {item.episode!<currentEpisode!?'Previous':'Next'} · E{item.episode}
      </Link>)}
    {season.gaps.length>0 && <p>Missing episodes · {season.gaps.join(', ')}</p>}
    <Status query={query}/>
    {cursor && <button className={button} onClick={()=>next('')}>First episodes</button>}
    {query.data?.items.map(item=><div data-card-id={item.key} className="flex flex-wrap items-center gap-3 rounded-lg border border-border p-3" key={item.key}>
      <Link to={detailPath(item)} className="group flex min-w-0 flex-1 basis-56 items-center gap-3 hover:text-accent">
        <span className="w-24 shrink-0"><Art item={item} wide/></span>
        <span>{item.title}<small className="block text-muted">{[minutes(item.durationMs),item.watched?'Watched':'',item.resumePositionMs?'Resume '+minutes(item.resumePositionMs):'',item.available?'':'Unavailable'].filter(Boolean).join(' · ')}</small></span>
      </Link>
      {item.canPlay && item.movieId && !disabled && !query.offline && !item.requiresConfirmation &&
        <Link replace={player} to={destination(item)} className={button} onClick={e=>{
          if(season.gaps.some(n=>n<(item.episode ?? 0) && (currentEpisode==null || n>currentEpisode)) &&
            !confirm('Earlier episodes are missing. Play this episode anyway?'))e.preventDefault();
        }}>Play E{item.episode}</Link>}
    </div>)}
    {query.data?.nextCursor && <button className={button} onClick={()=>next(query.data!.nextCursor!)}>More episodes</button>}
  </div>;
}

function MarkSeason({season,revision}:{season:Season;revision:string}) {
  const edit=useEdit();
  return <div className="flex flex-wrap gap-2">
    {[true,false].map(watched=>{
      const text='Mark '+season.availableCount+' available episodes '+(watched?'watched':'unwatched');
      return <button className={button} key={text} disabled={edit.isPending || !season.availableCount} onClick={()=>{
        if(confirm(text+' for this profile?'))edit.mutate({path:'/api/seasons/'+encodeURIComponent(season.id)+'/watch-state',method:'PUT',
          body:{expectedRevision:revision,confirmedCount:season.availableCount,watched}});
      }}>{text}</button>;
    })}
  </div>;
}

function Versions({detail,collection}:{detail:TitleDetail;collection:boolean}) {
  const {item,versions}=detail;
  const navigate=useNavigate();
  // A missing resume edition still identifies the exact episode. A series gap does not.
  const missingResume=!item.canPlay && item.requiresConfirmation && item.editionId!=null && item.resumePositionMs!=null;
  const {scope,caps,owner,cacheable}=useCapabilities();
  const storage=pageStorage();
  const key=scope && cacheable?editionKey(scope,item):null;
  const saved=key?storage.getItem(key):null;
  const chosen=selectedFile(item,versions,saved);

  const intent=item.seriesId?'series':collection?'collection':'single';
  const selected=versions.find(v=>v.movieId===chosen);

  const play=(id:number,mode:QueueIntent,label:string,style=button)=>
    <Link className={style} to={playerPath(item,id,mode)} onClick={e=>{
      if((item.requiresConfirmation || id!==item.movieId || (!!saved && Number(saved)!==id)) &&
        !confirm('Play this file separately? Progress may differ between editions.')) { e.preventDefault();return; }
      if(key)storage.setItem(key,String(id));
    }}>{label}</Link>;
  return <div className="space-y-3">
    <div className="flex flex-wrap items-center gap-2">
      {chosen && selected?.available && item.canPlay && play(chosen,item.resumePositionMs!=null?'resume':intent,
        (item.resumePositionMs!=null?'Resume':'Play')+(item.selectedEpisode!=null?' S'+item.selectedSeason+' E'+item.selectedEpisode:''),primary)}
      {chosen && item.canPlay && item.resumePositionMs!=null && play(chosen,intent,item.seriesId?'Use series order':'Play outside queue')}
      {chosen && selected?.available && item.canPlay && item.seriesId && play(chosen,'single','Only this episode')}
      {caps?.features.list===1 && <ListButton item={item}/>}
    </div>
    {item.reason && <p>{item.reason}</p>}
    {(item.kind!=='series' || item.movieId || missingResume) && <details open={versions.length>1}>
      <summary className="cursor-pointer">Versions & file tools ({versions.length})</summary>
      {versions.map(v=><div key={v.movieId} className="my-2 flex flex-wrap items-center gap-3 rounded-lg bg-surface p-3 text-sm">
        <div className="min-w-0 flex-1 basis-56">
          <p className="break-all font-medium">{v.movieId===chosen?'Recommended · ':''}Edition {v.editionId}</p>
          <p>{[v.reason,v.height && v.height+'p',v.hdr,minutes(v.durationMs),(v.sizeBytes/1073741824).toFixed(2)+' GB'].filter(Boolean).join(' · ')}</p>
          <p className="text-muted">Audio {v.audioLanguages.join(', ') || 'unknown'} · Subtitles {v.subtitleLanguages.join(', ') || 'unknown'}</p>
        </div>
        {item.canPlay && v.available && play(v.movieId,intent,'Play this file')}
        {missingResume && v.available && <button className={button} onClick={()=>{
          if(confirm('Your previous edition is unavailable. Play file #'+v.movieId+' with its own progress?')) {
            if(key)storage.setItem(key,String(v.movieId));
            navigate(playerPath(item,v.movieId,intent));
          }
        }}>Play alternate edition</button>}
        {caps?.features.restricted?<span>File #{v.movieId}</span>:<Link className={button} to={'/movie/'+v.movieId}>File #{v.movieId} & details</Link>}
        {owner && caps?.features.markers===1 && <MarkerEditor id={v.movieId}/>}
      </div>)}
    </details>}
  </div>;
}

export function Title() {
  const {id,seasonId}=useParams();
  const [params,set]=useSearchParams();
  const restricted=useCapabilities().caps?.features.restricted===1;
  const query=useCatalog<TitleDetail>((seasonId?'/api/series/':'/api/titles/')+encodeURIComponent(id!),true,true);
  const detail=query.data;
  if(!detail) return <Status query={query}/>;
  const {item,seasons}=detail;
  const selected=seasonId?seasons.find(s=>s.id===seasonId):seasons.find(s=>s.season===item.selectedSeason) ?? seasons.find(s=>s.season!==0) ?? seasons[0];
  return <article className="space-y-6">
    <Status query={query}/>
    <div className="grid gap-6 md:grid-cols-[14rem_1fr]">
      <div className="mx-auto w-36 md:w-full"><Art item={item}/></div>
      <div className="space-y-4">
        {item.kind==='episode' && item.seriesId && <Link to={seriesPath(item.seriesId)} className="text-accent">All episodes</Link>}
        <h1 className="text-3xl font-bold">{item.title}</h1>
        <p className="text-muted">{[item.year,...item.genres,item.rating && item.rating+'/10',item.watched?'Watched':null,item.available?null:'Unavailable'].filter(Boolean).join(' · ')}</p>
        <p>{item.overview}</p>
        {item.metadataIncomplete && <p>Incomplete metadata · {item.provenance}</p>}
        {!query.offline && <Versions detail={detail} collection={params.get('intent')==='collection'}/>}
      </div>
    </div>
    {seasons.length>0 && <div className="grid items-start gap-6 md:grid-cols-[14rem_1fr]">
      <nav className="flex gap-2 overflow-x-auto md:flex-col">{seasons.map(s=>
        <Link className={button+' shrink-0 aria-current:border-accent'} aria-current={selected===s?'page':undefined} key={s.id} to={seriesPath(id!,s.id)}>
          {s.season?'Season '+s.season:'Specials'} · {s.watchedCount}/{s.count} watched
        </Link>)}</nav>
      {selected?<section className="space-y-4">
        {!query.offline && <MarkSeason season={selected} revision={detail.revision}/>}
        <EpisodeList series={id!} season={selected} cursor={params.get('cursor') ?? ''} next={cursor=>set({cursor})} disabled={query.offline}/>
      </section>:<p>This season is unavailable.</p>}
    </div>}
    {!restricted && !query.offline && item.movieId!=null && <TitleSuggestions movieId={item.movieId}/>}
  </article>;
}
