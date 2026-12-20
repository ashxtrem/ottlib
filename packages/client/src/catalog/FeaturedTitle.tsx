import { Link } from 'react-router-dom';
import type { BrowseItem } from '@ottlib/shared/catalog';
import { timeLeftLabel } from '../components/HomeHero';
import { pageStorage } from '../utils/pageStorage';
import { Art, button, detailPath, ListButton, primary } from './Cards';
import { editionKey, needsEditionCheck } from './edition';
import { useCapabilities } from './useCatalog';

// A different saved cut or a collection needs the confirmation flow in Details.
export function featuredPlayback(item:BrowseItem, row:string, offline:boolean, saved:string|null) {
  if (offline || !item.movieId || !item.available || !item.canPlay || item.requiresConfirmation ||
      row==='collections' || needsEditionCheck(item,saved)) return null;
  const intent=item.resumePositionMs!=null?'resume':item.seriesId?'series':'single';
  const series=item.seriesId?'?series='+encodeURIComponent(item.seriesId):'';
  return {to:'/watch/'+item.movieId+series, state:{intent}};
}

export function FeaturedTitle({item,row,offline}:{item:BrowseItem;row:string;offline:boolean}) {
  const {caps,scope,cacheable}=useCapabilities();
  const key=scope && cacheable ? editionKey(scope,item) : null;
  const saved=key ? pageStorage().getItem(key) : null;
  const collection=row==='collections';
  const playback=featuredPlayback(item,row,offline,saved);
  const season=item.selectedSeason ?? item.season;
  const episode=item.selectedEpisode ?? item.episode;
  const meta=[season!=null && episode!=null && 'S'+season+' E'+episode,item.year,
    timeLeftLabel(item.resumePositionMs,item.durationMs),...item.genres.slice(0,3),item.reason].filter(Boolean);
  return <section aria-label="Featured title" className="flex items-center justify-between gap-6">
    <div className="min-w-0 space-y-2">
      <h1 className="line-clamp-2 break-words text-2xl font-semibold md:text-4xl">{item.title}</h1>
      {meta.length>0 && <p className="line-clamp-2 text-sm text-accent">{meta.join(' · ')}</p>}
      {item.overview && <p className="line-clamp-2 max-w-2xl text-muted">{item.overview}</p>}
      <div className="flex flex-wrap items-center gap-2 pt-1">
        {playback && <Link data-card-row="hero" data-card-id={'play-'+item.key} className={primary} {...playback}>
          {item.resumePositionMs?'Resume':'Play'}
        </Link>}
        <Link data-card-row="hero" data-card-id={'details-'+item.key} className={button}
          to={detailPath(item)+(collection?'?intent=collection':'')}>Details</Link>
        {!offline && caps?.features.list===1 && <ListButton item={item}/>}
      </div>
    </div>
    {(item.artwork.backdrop480 || item.artwork.poster240 || item.artwork.still480) &&
      <div className="hidden w-1/3 max-w-xs shrink-0 md:block"><Art item={item} wide/></div>}
  </section>;
}
