import { showKeyOf } from '../repositories/movieRepository.js';
import { hiddenDisplayTitle, formatResolution } from '@ottlib/shared';
import type { BrowseItem, BrowseQuery, Season, Version } from '@ottlib/shared/catalog';
import type { CatalogFile } from '../repositories/catalogRepository.js';
import { displayMovieTitle, filenameEpisode } from '../library/filenameEpisode.js';
import { variants } from './catalogArtwork.js';
import { normalize } from './catalogProjection.js';

export type Group = { item: BrowseItem; files: CatalogFile[]; selected: CatalogFile };
export function groupFiles(files: CatalogFile[], key: (f: CatalogFile)=>string) {
  const groups = new Map<string,CatalogFile[]>();
  for (const file of files) {
    const id = key(file);
    let group = groups.get(id);
    if (!group) groups.set(id,group=[]);
    group.push(file);
  }
  return groups;
}
export const seasonKey = (f:CatalogFile) => f.titleId+'.s'+f.season;
export const episodeKey = (f:CatalogFile) => seasonKey(f)+'.e'+f.episode;
const hasProvider = (f:CatalogFile) => f.metadata_status==='matched' &&
  Boolean(f.imdb_id?.trim() || (f.metadata_source?.trim() && f.provider_id?.trim()));

function rank(a:CatalogFile,b:CatalogFile) {
  return a.missing-b.missing || Number(!!b.position)-Number(!!a.position) || (b.updated ?? '').localeCompare(a.updated ?? '') ||
    (b.height ?? 0)-(a.height ?? 0) || a.id-b.id;
}
export function versions(files:CatalogFile[]): Version[] {
  return [...files].sort(rank).map(f=>({
    movieId:f.id, editionId:f.edition, sizeBytes:f.size,audioLanguages:f.languages?.split(",").filter(Boolean) ?? [],subtitleLanguages:f.subtitles?.split(",").filter(Boolean) ?? [], available:!f.missing, reason:f.missing?'Unavailable':f.position?'Resume this cut':'Separate file',
    durationMs:f.duration,height:f.height,hdr:f.hdr,resumePositionMs:f.position
  }));
}
export function seasons(files:CatalogFile[]): Season[] {
  return [...groupFiles(files.filter(f=>f.episode!==null),seasonKey)].map(([id,entries])=>{
    const episodes = [...groupFiles(entries,episodeKey).values()];
    const gaps:number[] = [];
    let previous = 0;
    for (const [entry] of episodes) {
      const n = entry.episode!;
      for (let i=previous+1;i<n && gaps.length<100;i++) gaps.push(i);
      previous=n;
    }
    return {id,season:entries[0].season!,count:episodes.length,gaps,
      availableCount:episodes.filter(group=>group.some(f=>!f.missing)).length,
      watchedCount:episodes.filter(group=>group.some(f=>f.watched)).length};
  });
}

export function summarize(files:CatalogFile[], canMaintain:boolean, episodes=false): Group {
  const first = files[0];
  const kind: BrowseItem['kind'] = first.episode!==null ? episodes?'episode':'series'
    : first.metadata_media_type==='movie' && hasProvider(first) && filenameEpisode(first.raw_filename)===undefined?'movie':'unresolved';
  const series = kind==='series';
  const works = series ? [...groupFiles(files,episodeKey).values()] : [files];
  const watched = works.every(group=>group.some(f=>f.watched));
  const available = files.filter(f=>!f.missing);
  const resume = files.filter(f=>f.position!==null).sort((a,b)=>Number(!!b.position)-Number(!!a.position) ||
    (b.updated ?? '').localeCompare(a.updated ?? '') || rank(a,b))[0];
  const active = resume?.missing ? available.find(f=>f.edition===resume.edition) ?? resume : resume;
  const next = series && works.find(group=>group[0].season && !group.some(f=>f.watched));
  const previous = next && works[works.indexOf(next)-1];
  const adjacent = next && (previous && previous[0].season===next[0].season
    ? previous[0].episode!+1===next[0].episode : next[0].episode===1);
  const selected = active ?? [...(next || files)].sort(rank)[0];
  const hint = kind==='unresolved' ? filenameEpisode(selected.raw_filename) : undefined;
  const directors=[...new Set(files.flatMap(f=>f.metadata_status==='matched'
    ? JSON.parse(f.directors_json ?? '[]') as string[] : []))].slice(0,20);
  const missingCut=Boolean(active?.missing);
  const playable = !selected.missing && (!series || !!active || !!adjacent);
  // Artwork can use another authorized file without changing the resume or episode decision.
  const preferred = series ? first : selected;
  const artworkFile = preferred.missing ? available[0] ?? preferred : preferred;
  const avoidSpoilers = first.episode!==null && !selected.watched;
  const hideBackdrop = avoidSpoilers || (preferred.missing && artworkFile.episode !== null && !artworkFile.watched);
  const art = {...artworkFile,backdrop:hideBackdrop?null:artworkFile.backdrop};
  const title = displayMovieTitle(selected);
  return { files,selected,item:{
    key:kind==='episode'?episodeKey(first):first.titleId,kind,title:series?hiddenDisplayTitle(title,first.titleId):title,
    showKey:showKeyOf(selected),selectedSeason:selected.season,selectedEpisode:selected.episode,
    year:selected.year,seriesId:first.episode!==null?first.titleId:null,
    season:series?null:selected.season ?? hint?.season ?? null,episode:series?null:selected.episode ?? hint?.episode ?? null,
    provenance:kind!=='unresolved'?'provider':hint?'filename':'unknown',
    posterUrl:art.poster?'/media/posters/'+encodeURIComponent(art.poster):null,
    backdropUrl:art.backdrop?'/media/backdrops/'+encodeURIComponent(art.backdrop):null,artwork:variants(art,kind==='episode'),
    overview:avoidSpoilers?null:selected.overview?.slice(0,600) ?? null,genres:JSON.parse(selected.genres_json),rating:selected.rating,
    available:available.length>0,watched,rewatch:!!selected.watched && !!selected.position,resumePositionMs:selected.position,
    durationMs:selected.duration,editionId:playable || missingCut?selected.edition:null,movieId:playable?selected.id:null,inList:!!selected.listed,
    versionCount:series?files.filter(f=>episodeKey(f)===episodeKey(selected)).length:files.length,
    directors,metadataIncomplete:kind==='unresolved' || directors.length===0,requiresConfirmation:missingCut || Boolean(series && !active && next && !adjacent),
    reason:missingCut?'Resume edition unavailable':kind==='unresolved'?'Incomplete metadata':series && !active && next && !adjacent?'Episode gap':null,canPlay:playable,canMaintain
  }};
}

export function matches(group:Group,q:BrowseQuery,ids?:Set<number>) {
  const {item,files}=group;
  if (q.kind && q.kind!==item.kind || q.watched!==undefined && q.watched!==item.watched ||
    q.available!==undefined && q.available!==item.available || q.inList!==undefined && q.inList!==item.inList ||
    q.seek && normalize(item.title)<normalize(q.seek)) return false;
  const term = normalize(q.q ?? '');
  return files.some(f=>{
    if (q.maxRuntime && (f.runtime ?? Infinity)>q.maxRuntime || q.hdr!==undefined && !!f.hdr!==q.hdr || q.year && f.year!==q.year || q.minRating!==undefined && (f.rating ?? -1)<q.minRating ||
      q.collection && f.collection!==q.collection || q.genre && !JSON.parse(f.genres_json).includes(q.genre) ||
      q.director && (f.metadata_status!=='matched' || !JSON.parse(f.directors_json ?? '[]').includes(q.director)) ||
      q.actor && (f.metadata_status!=='matched' || !JSON.parse(f.cast_json).includes(q.actor)) || q.quality && formatResolution(f.height)!==q.quality ||
      q.audioLanguage && !f.languages?.split(',').includes(q.audioLanguage)) return false;
    if (!term) return !q.q;
    if (/^tt\d+$/.test(term)) return f.metadata_status==='matched' && f.imdb_id?.trim().toLowerCase()===term;
    if (q.group==='director' || q.group==='actor') {
      const names=q.group==='actor'?f.cast_json:f.directors_json;
      return f.metadata_status==='matched' && (JSON.parse(names ?? '[]') as string[]).some(name=>normalize(name).includes(term));
    }
    if (q.group==='collection') return normalize(f.collection_name ?? '').includes(term);
    const names=[displayMovieTitle(f),f.metadata_title,f.parsed_title];
    if (q.group==='title') return names.some(name=>name && normalize(name).includes(term));
    return ids?.has(f.id) || names.some(name=>name && normalize(name).startsWith(term)) ||
      String(f.year)===term || normalize([f.languages,f.subtitles].join(' ')).split(' ').includes(term);
  });
}
