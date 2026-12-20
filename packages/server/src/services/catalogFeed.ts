import type { Preferences, SavedFilter } from '@ottlib/shared/catalog';
import type { ShelfMovieRepository } from '../repositories/shelfMovieRepository.js';
import type { ShelfRepository } from '../repositories/shelfRepository.js';
import { genreFrequencies, minimumScore, scoreCandidate, type PoolTitle } from './recommendations/recommendationScoring.js';
import { matches, type Group } from './catalogGrouping.js';

function signal(group:Group):PoolTitle {
  const {item,selected:f}=group;
  return { id:f.id,title:item.title,year:item.year,genres:item.genres,cast:JSON.parse(f.cast_json),rating:f.rating,
    mediaType:item.kind==='series'?'tv':'movie',showKey:item.seriesId,imdbId:f.imdb_id,provider:f.metadata_source,
    providerId:f.provider_id,season:f.season,episode:f.episode };
}
const added = (group:Group) => group.files.reduce((last,f)=>last>f.added?last:f.added,'');
export const byAdded = (a:Group,b:Group)=>added(b).localeCompare(added(a));
export const byList = (a:Group,b:Group)=>(b.selected.listed ?? 0)-(a.selected.listed ?? 0);
export type FeedRow = { id:string;title:string;groups:Group[] };

export class CatalogFeed {
  constructor(private readonly shelves:ShelfRepository,private readonly membership:ShelfMovieRepository) {}
  rows(groups:Group[],prefs:Preferences,filters:SavedFilter[]) {
    const rows:FeedRow[] = [];
    const add = (id:string,title:string,entries:Group[])=>{
      if (entries.length && !prefs.hiddenRows.includes(id)) rows.push({id,title:title.slice(0,100),groups:entries});
    };
    const available = groups.filter(g=>g.item.available).sort(byAdded);
    add('continue','Continue Watching',available.filter(g=>g.selected.position!==null)
      .sort((a,b)=>(b.selected.updated ?? '').localeCompare(a.selected.updated ?? '')));
    add('recent','Recently Added Movies',available.filter(g=>g.item.kind==='movie'));
    add('episodes','New Episodes',available.filter(g=>g.item.kind==='series'));
    add('list','My List',groups.filter(g=>g.item.inList).sort(byList));
    const pool = available.filter(g=>g.item.kind!=='unresolved');
    const picks = pool.filter(g=>!g.item.watched && g.selected.position===null);
    const used = new Set<string>();
    const discover = (id:string,title:string,entries:Group[])=>{
      const unique=entries.filter(g=>!used.has(g.item.key)).slice(0,24);
      if (unique.length<2 || prefs.hiddenRows.includes(id)) return;
      add(id,title,unique);
      for (const g of unique) used.add(g.item.key);
    };
    if (prefs.personalization) {
      const anchors = pool.filter(g=>g.item.watched).sort((a,b)=>(b.selected.completedAt ?? '').localeCompare(a.selected.completedAt ?? '')).slice(0,5).map(signal);
      const frequencies = genreFrequencies(pool.map(signal));
      if (anchors.length) {
        const scored = picks.map(g=>{
          const candidate=signal(g);
          const best=anchors.map((anchor,i)=>{
            const result=scoreCandidate(anchor,candidate,frequencies,pool.length,null);
            return {score:result.score/(1+i*0.1),reason:result.reason+' · '+anchor.title};
          }).sort((a,b)=>b.score-a.score)[0];
          return {score:best.score,group:{...g,item:{...g.item,reason:best.reason}}};
        });
        discover('because','Because You Watched',scored.filter(s=>s.score>=minimumScore).sort((a,b)=>b.score-a.score).map(s=>s.group));
      }
    }
    discover('unwatched','Unwatched Picks',picks.sort((a,b)=>(b.item.rating ?? 0)-(a.item.rating ?? 0)));
    discover('collections','Collections',pool.filter(g=>g.selected.collection!==null));
    discover('short','Short Movies',pool.filter(g=>g.item.kind==='movie' && (g.selected.runtime ?? Infinity)<=90));
    discover('hdr','4K HDR',pool.filter(g=>g.files.some(f=>f.hdr && (f.height ?? 0)>=2000)));
    for (const filter of filters) add('filter-'+filter.id,filter.name,groups.filter(g=>matches(g,{...filter.rules,limit:12})));
    const byMovie=new Map(groups.flatMap(g=>g.files.map(f=>[f.id,g] as const)));
    for (const shelf of this.shelves.list().slice(0,30)) {
      const entries=this.membership.listMovieIds(shelf.id).flatMap(id=>byMovie.get(id) ?? []);
      add('shelf-'+shelf.id,shelf.name,[...new Set(entries)]);
    }
    for (const genre of [...new Set(pool.flatMap(g=>g.item.genres))].sort().slice(0,20))
      discover('genre-'+Buffer.from(genre).toString('base64url').slice(0,80),genre,pool.filter(g=>g.item.genres.includes(genre)));
    const order=(r:FeedRow)=>prefs.rowOrder.includes(r.id)?prefs.rowOrder.indexOf(r.id):Infinity;
    return rows.sort((a,b)=>order(a)-order(b));
  }
}
