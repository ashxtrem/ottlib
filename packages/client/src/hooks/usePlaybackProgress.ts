import { useCallback, useEffect, useRef, useSyncExternalStore, type RefObject } from 'react';
import type { PlaybackOrder } from '@ottlib/shared';
import { useQueryClient } from '@tanstack/react-query';
import { temporarySave, progressStatus, queueProgress, retryProgress, subscribeProgress, type ProgressViewer, type ProgressStatus } from './pendingPlaybackProgress';
import { isRealVideoEnd, type EndGuard } from '../utils/playbackEnd';
import { progressAction, progressBody, type ProgressTrigger } from '../utils/progressSchedule';

interface ProgressOptions {
  movieId: number;
  viewer?: ProgressViewer;
  generation: string | null;
  /** Used while the element doesn't know its duration yet (or reports Infinity for a growing HLS playlist). */
  fallbackDurationMs: number | null;
  shelfId?: number;
  /** An `ended` that isn't a real end (mid-file on an HLS source) doesn't post complete. */
  endGuard: EndGuard;
  /** True while the seek bar is dragged: the live seeks don't report; the release seek does, once. */
  scrubbing?: RefObject<boolean>;
}

/** Reports player events in capture order and persists the newest unsent event for this viewer. */
export function usePlaybackProgress(video: HTMLVideoElement | null, { movieId, viewer, generation, fallbackDurationMs, shelfId, endGuard, scrubbing }: ProgressOptions): { complete: () => Promise<void>; status: ProgressStatus; temporary:boolean; retry: () => void } {
  const client=useQueryClient();
  const temporary=useSyncExternalStore(subscribeProgress,()=>!!viewer && temporarySave(viewer,movieId),()=>false);
  const accepted=useCallback(()=>{
    for(const key of ['catalog','home-rows','movies','movie','movie-next']) void client.invalidateQueries({queryKey:[key],refetchType:'none'});
  },[client]);
  const guardRef = useRef(endGuard); guardRef.current = endGuard;
  const sequence = useRef(0);
  const completion = useRef<{ order?: PlaybackOrder } | null>(null);
  const order = useCallback(() => generation ? { generation, sequence: ++sequence.current } : undefined, [generation]);
  const retry = useCallback(() => { if (viewer) void retryProgress(viewer, movieId); }, [viewer, movieId]);
  const status = useSyncExternalStore(subscribeProgress, () => viewer ? progressStatus(viewer, movieId) : 'saved', () => 'saved' as const);

  const complete = useCallback(async () => {
    if (!viewer) throw new Error('Playback progress requires a current profile.');
    completion.current ??= { order: order() };
    return queueProgress(viewer, movieId, { complete: true, shelfId, order: completion.current.order }).then(accepted);
  }, [movieId, viewer, shelfId, order, accepted]);
  // Keeps the last known duration of this movie: a track switch renders the page without a source (null) while the
  // emptied element reports NaN, and the switch-time leave still needs a duration.
  const fallback = useRef<{ movieId: number; ms: number | null }>({ movieId, ms: fallbackDurationMs });
  if (fallback.current.movieId !== movieId) fallback.current = { movieId, ms: fallbackDurationMs };
  else if (fallbackDurationMs !== null && Number.isFinite(fallbackDurationMs) && fallbackDurationMs > 0) fallback.current.ms = fallbackDurationMs;
  useEffect(() => {
    if (!video || !viewer) return;
    let lastSentAt: number | null = null;
    // The last position seen on timeupdate/seeked: VideoSurface may unmount first and reset currentTime to 0.
    const lastPosition = { ms: video.currentTime * 1000 };
    const durationMs = () => (Number.isFinite(video.duration) && video.duration > 0 ? video.duration * 1000 : fallback.current.ms ?? Number.NaN);
    const send = (trigger: ProgressTrigger, positionMs = video.currentTime * 1000) => {
      if (completion.current) return;
      const duration = durationMs(); const now = Date.now();
      const action = progressAction(trigger, { now, lastSentAt, positionMs, durationMs: duration, ended: video.ended && isRealVideoEnd(video, guardRef.current) });
      if (action === 'put') {
        lastSentAt = now;
        const update = { ...progressBody(positionMs, duration, shelfId), order: order() };
        void queueProgress(viewer, movieId, { update }).then(accepted).catch(() => undefined);
      } else if (action === 'complete') {
        void complete().catch(() => undefined);
      }
    };
    // An emptied element (after `load()` without a src) reports 0: keep the last real position.
    const remember = () => { if (video.readyState > 0) lastPosition.ms = video.currentTime * 1000; };
    const onTick = () => { remember(); if (!video.paused && !scrubbing?.current) send('tick'); };
    const onPause = () => send('pause');
    const onSeeked = () => { remember(); if (!scrubbing?.current) send('seeked'); };
    const onEnded = () => { if (isRealVideoEnd(video, guardRef.current)) send('ended'); };
    const onLeave = () => send('leave');
    video.addEventListener('timeupdate', onTick);
    video.addEventListener('pause', onPause);
    video.addEventListener('seeked', onSeeked);
    video.addEventListener('ended', onEnded);
    window.addEventListener('pagehide', onLeave);
    return () => {
      video.removeEventListener('timeupdate', onTick);
      video.removeEventListener('pause', onPause);
      video.removeEventListener('seeked', onSeeked);
      video.removeEventListener('ended', onEnded);
      window.removeEventListener('pagehide', onLeave);
      // Leaving the watch page inside the app is a leave too (only when something has played).
      remember();
      if (lastPosition.ms > 0) send('leave', lastPosition.ms);
    };
  }, [video, movieId, viewer, shelfId, scrubbing, order, complete]);

  return { complete, status, retry, temporary };
}
