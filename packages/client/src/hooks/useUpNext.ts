import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { Movie } from '@ottlib/shared';
import type { NextDecision, QueueIntent } from '@ottlib/shared/catalog';
import { canAdvance, continuation, sameDecision } from '../utils/queue';
import { api } from './apiClient';
import { heldCountdownStart, reachedStartAt, upNextPhase, type UpNextPhase } from '../utils/upNextTiming';

export interface DecisionOptions {
  intent?: QueueIntent;
  generation?: string|null;
  series?:string;
  run?:number;
  blocked?:boolean;
}
interface UpNextOptions extends DecisionOptions {
  movieId: number;
  shelfId?: number;
  positionMs: number;
  durationMs: number;
  ended: boolean;
  /** The video is paused: the early countdown holds meanwhile. */
  paused?: boolean;
  /** Position where the countdown starts early (the credits, auto-skip on); null keeps the 20 s lead. */
  startAtMs?: number | null;
  /** Runs before opening the next title when the countdown started at `startAtMs` (posts complete). */
  beforeEarlyNext?: () => Promise<void>;
  /** `beforeEarlyNext` rejected: the next title is not opened. */
  onEarlyNextFailed?: () => void;
}

export function watchPath(movieId: number, shelfId?: number): string {
  return `/watch/${movieId}${shelfId === undefined ? '' : `?shelf=${shelfId}`}`;
}

export function useUpNext({movieId,shelfId,generation,intent,series,run=0,blocked,
  positionMs,durationMs,ended,paused=false,startAtMs=null,beforeEarlyNext,onEarlyNextFailed}:UpNextOptions) {
  const navigate=useNavigate();
  const [decision,set]=useState<NextDecision|null>();
  const [cancelled,setCancelled]=useState(false);
  const [endedAtMs,setStart]=useState<number|null>(null);
  const [nowMs,tick]=useState(Date.now);
  const live=useRef(false);
  const busy=useRef(false);
  const [retryEpoch,retry]=useState(0);
  const aborted=useRef(false);
  const read=useCallback(async ():Promise<NextDecision|null>=>{
    const url='/api/movies/'+movieId+'/next';
    if(intent) return generation?api<NextDecision>(url+'?decision=details&generation='+generation):null;
    const target=await api<Movie|null>(url+(shelfId?'?shelfId='+shelfId:''));
    return {intent:shelfId?'orderedShelf':'single',shelfId:shelfId ?? null,target,reason:'legacy',autoplay:false,requiresConfirmation:true,gap:false};
  },[intent,generation,movieId,shelfId]);

  const early=!ended && reachedStartAt(positionMs,startAtMs);
  const near=ended || early || (durationMs>0 && durationMs-positionMs<=20000);
  useEffect(()=>{
    let active=true;
    live.current=true;
    if(!cancelled) void read().then(d=>{if(active)set(d);},()=>{if(active)set(null);});
    return ()=>{active=false;};
  },[read,near,cancelled]);
  useEffect(()=>()=>{live.current=false;},[]);

  const cancel=useCallback(()=>{aborted.current=true;setCancelled(true);},[]);
  const next=decision?.target ?? null;
  const automatic=canAdvance(decision) && run<2;
  const triggered=automatic && !cancelled && (ended || early);
  const hold=(early && paused) || blocked;
  // A new countdown never inherits outstanding work from the previous one,
  // even if a seek returns to credits before the old request comes back.
  const epoch=useRef(0);
  useLayoutEffect(()=>{
    epoch.current++;
    return ()=>{epoch.current++;};
  },[triggered,hold,startAtMs,generation]);
  const stopCountdown=useCallback(()=>{epoch.current++;setStart(null);},[]);
  useEffect(()=>{
    const now=Date.now();
    setStart(triggered?now:null);
    tick(now);
  },[triggered]);
  useEffect(()=>{
    if(!triggered) return;
    let previous=Date.now();
    const timer=setInterval(()=>{
      const now=Date.now();
      if(hold) setStart(start=>start===null?null:heldCountdownStart(start,previous,now,true));
      tick(now);
      previous=now;
    },250);
    return ()=>clearInterval(timer);
  },[triggered,hold]);
  const timed=upNextPhase({hasNext:!!next,cancelled,positionMs,durationMs,endedAtMs,nowMs,startAtMs});
  const phase:UpNextPhase=!automatic && near && next && !cancelled?{kind:'preview'}:timed;

  const advance=useCallback(async (auto:boolean)=>{
    if(busy.current || aborted.current || !live.current || blocked) return;
    if(next && (decision?.requiresConfirmation || decision?.gap) &&
      !confirm('Check the queue ('+decision.reason+'). Continue to '+next.title+'?'))return;
    if(auto && (!triggered || hold))return;
    const started=epoch.current;
    const stale=()=>!live.current || aborted.current || (auto && epoch.current!==started);
    busy.current=true;
    try {
      if(next && decision) {
        const fresh=await read();
        if(stale()) return;
        if(!fresh || !sameDecision(decision,fresh) || (auto && !canAdvance(fresh))) {
          set(fresh);cancel();onEarlyNextFailed?.();return;
        }
      }
      if(stale()) return;
      await beforeEarlyNext?.();
      if(stale()) return;
      if(!next || !decision) {navigate('/movie/'+movieId,{replace:true});return;}
      const checked=await read();
      if(stale()) return;
      if(!checked || !sameDecision(decision,checked)) {set(checked);cancel();onEarlyNextFailed?.();return;}
      const context=continuation(checked,intent ?? 'single',shelfId);
      const query=new URLSearchParams({intent:context.intent,run:String(auto?run+1:0)});
      if(context.shelfId) query.set('shelf',String(context.shelfId));
      if(series) query.set('series',series);
      navigate('/watch/'+next.id+'?'+query,{replace:true});
    } catch {
      if(!stale()){cancel();onEarlyNextFailed?.();}
    } finally {
      busy.current=false;
      // A pause or seek can end while revalidation is awaiting the server.
      if(auto && live.current && !aborted.current && epoch.current!==started)retry(n=>n+1);
    }
  },[triggered,hold,blocked,next,decision,read,cancel,beforeEarlyNext,navigate,movieId,intent,run,shelfId,series,onEarlyNextFailed]);
  useEffect(()=>{if(phase.kind==='advance' && triggered && !hold)void advance(true);},[phase.kind,triggered,hold,advance,retryEpoch]);
  const notice=!near || cancelled?null:(decision?.gap?'Episode or file missing':decision?.requiresConfirmation?'Confirm next · '+decision.reason:
    next && run>=2?'Still watching?':decision===null?'Next title unavailable':null);
  return {next,stopCountdown,nextKnown:decision!==undefined,phase,playNow:()=>void advance(false),cancel,cancelled,notice,automatic};
}
