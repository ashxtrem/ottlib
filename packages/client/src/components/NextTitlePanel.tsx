import type { Movie } from '@ottlib/shared';
import type { NextDecision, QueueIntent } from '@ottlib/shared/catalog';
import { continuation, sameDecision } from '../utils/queue';
import { useEffect,useRef,useState } from 'react';
import { Link,useNavigate } from 'react-router-dom';
import { focusRing, pressable } from './interactionStyles';
import { watchPath } from '../hooks/useUpNext';
import { episodeGapAfter, nextLabel } from '../utils/nextTitle';

/** "Next episode: …" with a Play next button, as on the Android details screens. Shelf order is kept when opened from a shelf. */
export function NextTitlePanel({ current, next, shelfId, decision, intent, recheck }: {
  current: Movie; next: Movie; shelfId?: number; decision?:NextDecision; intent?:QueueIntent;
  recheck?:()=>Promise<NextDecision|undefined>
}) {
  const navigate=useNavigate();
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const live=useRef(0);
  useEffect(()=>()=>{live.current++;},[current.id,intent,shelfId]);
  const gap = episodeGapAfter(next, current);
  const play=async ()=>{
    if(!decision || !recheck || busy)return;
    const started=live.current;
    setBusy(true);setError('');
    try {
      const fresh=await recheck();
      if(started!==live.current)return;
      if(!fresh?.target || !sameDecision(decision,fresh)){
        setError('The next title changed or is unavailable. Check the queue again.');
        return;
      }
      if((fresh.requiresConfirmation || fresh.gap) &&
        !confirm('Continue to '+fresh.target.title+'? Queue status · '+fresh.reason))return;
      const context=continuation(fresh,intent ?? 'single');
      if(!intent){navigate(watchPath(fresh.target.id,shelfId));return;}
      const params=new URLSearchParams({intent:context.intent});
      if(context.shelfId)params.set('shelf',String(context.shelfId));
      navigate('/watch/'+fresh.target.id+'?'+params);
    } catch {setError('Could not verify the next title. Try again.');}
    finally {setBusy(false);}
  };
  return <div className="space-y-2 rounded-lg border border-border bg-surface-raised/50 p-3">
    <p className="font-medium">{nextLabel(next)}: <Link to={`/movie/${next.id}`} state={shelfId === undefined ? undefined : { fromShelf: true, shelfId }} className={`hover:text-accent hover:underline ${focusRing}`}>{next.title}</Link></p>
    {gap && <p className="text-sm text-muted">{gap}</p>}
    {decision?.requiresConfirmation && <p>Confirmation required · {decision.reason}</p>}
    {error && <p role="alert">{error}</p>}
    {recheck?<button className="rounded-lg border border-border-strong px-4 py-2 text-sm" disabled={busy} onClick={play}>Play next</button>:
    <Link to={watchPath(next.id, shelfId)} state={{intent:next.mediaType==='tv'?'series':current.collection?'collection':'single'}} className={`inline-flex items-center gap-2 rounded-lg border border-border-strong px-4 py-2 text-sm font-medium transition-[background-color,transform] duration-fast ease-emphasis hover:bg-surface-raised ${pressable} ${focusRing}`}>
      <svg aria-hidden="true" className="h-4 w-4" viewBox="0 0 24 24" fill="currentColor"><path d="M5 5l9 7-9 7V5Zm11 0h3v14h-3V5Z" /></svg>
      Play next
    </Link>}
  </div>;
}
