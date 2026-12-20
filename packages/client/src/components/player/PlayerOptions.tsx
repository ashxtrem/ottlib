import { useEffect, useState } from 'react';
import type { Movie, PlaybackSource } from '@ottlib/shared';
import type { TitleDetail } from '@ottlib/shared/catalog';
import { useCatalog } from '../../catalog/useCatalog';
import { EpisodeList } from '../../catalog/Title';
import { field, Status } from '../../catalog/Cards';
import { Modal } from '../Modal';

export const defaults={delay:0,large:false,solid:false,top:false};
export type Captions=typeof defaults;

function Episodes({id,movie,initialSeason}:{id:string;movie?:Movie;initialSeason?:string}) {
  const query=useCatalog<TitleDetail>('/api/series/'+encodeURIComponent(id));
  const [seasonId,choose]=useState(initialSeason ?? '');
  const [cursor,set]=useState('');
  const seasons=query.data?.seasons;
  const season=seasons?.find(s=>seasonId?s.id===seasonId:s.season===movie?.season) ?? seasons?.[0];
  return <section className="space-y-3">
    <Status query={query}/>
    {season && <>
      <select className={field} aria-label="Season" value={season.id} onChange={e=>{choose(e.target.value);set('');}}>
        {seasons?.map(s=><option key={s.id} value={s.id}>{s.season?'Season '+s.season:'Specials'}</option>)}
      </select>
      <EpisodeList series={id} season={season} cursor={cursor} currentEpisode={season.season===movie?.season?movie?.episode:null} next={set} player disabled={query.offline}/>
    </>}
  </section>;
}

export function PlayerOptions({movie,series,initialSeason,source,video,style,change,close}:{
  movie?:Movie;series?:string;initialSeason?:string;source:PlaybackSource;video:HTMLVideoElement|null;
  style:Captions;change:(style:Captions)=>void;close:()=>void
}) {
  const [,tick]=useState(0);
  useEffect(()=>{
    const timer=setInterval(()=>tick(n=>n+1),1000);
    return ()=>clearInterval(timer);
  },[]);
  const quality=video?.getVideoPlaybackQuality?.();
  const info=movie?.mediaInfo;
  return <Modal open onClose={close} title={movie?.title ?? 'Playback options'} maxWidthClassName="max-w-2xl">
    <section className="min-h-0 space-y-4 overflow-y-auto overscroll-contain p-5 text-foreground">
      <p>{source.mode ?? source.kind} · {source.reasons?.join(', ')} {video?.videoWidth?video.videoWidth+' × '+video.videoHeight:'Resolution unavailable'} ·
        {quality?' '+quality.droppedVideoFrames+' of '+quality.totalVideoFrames+' frames dropped':' Frame statistics unavailable'}</p>
      <p>Original video · {info?.videoCodec ?? 'Codec unknown'} · {info?.videoBitRate?(info.videoBitRate/1e6).toFixed(2)+' Mbps':'Bitrate unavailable'}</p>
      <p className="text-sm text-muted">The browser does not report its decoder or live bitrate. Only server-reported tracks appear in the menus.</p>
      {source.burnSubtitleOrder!==undefined?<p>Burned-in subtitles are part of the picture. Timing and styling are unavailable.</p>:
        <fieldset className="flex flex-wrap gap-4">
          <legend className="mb-2 font-semibold">Text captions · browser overlay</legend>
          <label className="w-full">Delay {style.delay.toFixed(1)} s
            <input className="block w-full" type="range" step=".1" min="-10" max="10" value={style.delay} onChange={e=>change({...style,delay:Number(e.target.value)})}/>
          </label>
          {(['large','solid','top'] as const).map((key,i)=><label key={key}><input type="checkbox" checked={style[key]}
            onChange={()=>change({...style,[key]:!style[key]})}/> {['Large text','Solid background','Top position'][i]}</label>)}
          <button className="underline" onClick={()=>change(defaults)}>Reset</button>
        </fieldset>}
      {series && <Episodes id={series} initialSeason={initialSeason} movie={movie}/>}
    </section>
  </Modal>;
}
