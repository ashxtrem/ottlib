import type { BrowseItem, Version } from '@ottlib/shared/catalog';

// A series detail represents the selected episode even when its resume file is missing.
export function editionKey(scope:string,item:BrowseItem) {
  const prefix='ottlib-cut:'+scope+':';
  if(item.kind!=='episode' && item.kind!=='series')return prefix+item.key;
  const series=item.seriesId ?? (item.kind==='series'?item.key:null);
  const season=item.selectedSeason ?? item.season;
  const episode=item.selectedEpisode ?? item.episode;
  if(!series || season==null || episode==null)return null;
  return prefix+JSON.stringify([series,season,episode]);
}

export function selectedFile(item:BrowseItem,versions:Version[],saved:string|null){
  if(item.resumePositionMs!=null)return item.movieId;
  return versions.find(v=>String(v.movieId)===saved && v.available)?.movieId ?? item.movieId;
}

// Only detail responses contain the available versions. Resolve disagreements there.
export function needsEditionCheck(item:BrowseItem,saved:string|null){
  return saved!==null && saved!==String(item.movieId);
}
