import { useEffect,useRef } from 'react';
import { api } from '../hooks/apiClient';
import { getProfileToken } from '../hooks/profileSession';

// Wall time, capped by actual media movement. A seek or stall cannot add the skipped interval.
export function playedInterval(wall:number,media:number,rate:number) {
  return wall>0 && media>0 && rate>0?Math.min(wall,media/rate):0;
}

export function useActivity(video:HTMLVideoElement|null,id:number,generation:string|null,token:string|null) {
  const counter=useRef({generation,played:0});
  useEffect(()=>{
    if(!video || !generation)return;
    if(counter.current.generation!==generation)counter.current={generation,played:0};
    const count=counter.current;
    let last=performance.now(),position=video.currentTime,rate=video.playbackRate;
    let playing=!video.paused && !video.seeking && video.readyState>=3;
    let reported=0;
    const sample=()=>{
      const now=performance.now();
      if(playing && !video.seeking)count.played+=playedInterval(now-last,(video.currentTime-position)*1000,rate);
      last=now;position=video.currentTime;rate=video.playbackRate;
    };
    const report=()=>{
      sample();
      const playedMs=Math.floor(count.played);
      if(playedMs<=reported || getProfileToken()!==token)return;
      reported=playedMs;
      void api('/api/movies/'+id+'/activity',{method:'PUT',body:JSON.stringify({generation,playedMs}),keepalive:true},token)
        .catch(()=>{if(reported===playedMs)reported=0;});
    };
    const start=()=>{sample();playing=true;};
    const stop=()=>{report();playing=false;};
    const stopped=['waiting','pause','ended','seeking','emptied'];
    video.addEventListener('playing',start);
    video.addEventListener('timeupdate',sample);
    video.addEventListener('ratechange',sample);
    stopped.forEach(type=>video.addEventListener(type,stop));
    window.addEventListener('pagehide',report);
    const timer=setInterval(report,10000);
    return ()=>{
      clearInterval(timer);stop();
      video.removeEventListener('playing',start);
      video.removeEventListener('timeupdate',sample);
      video.removeEventListener('ratechange',sample);
      stopped.forEach(type=>video.removeEventListener(type,stop));
      window.removeEventListener('pagehide',report);
    };
  },[video,id,generation,token]);
}
