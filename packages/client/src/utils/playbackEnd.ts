/** An `ended` this close to the end of the file is a real end. */
export const END_TOLERANCE_MS = 15_000;

/**
 * Whether an `ended` event is the end of the film. Native HLS on iPad Safari fires `ended` mid-file when the server
 * session is gone (every remaining segment 404s), with `currentTime` still at the play position.
 * `guardDurationMs` is the known full length of an HLS source; null (direct streams, unknown length) trusts the event.
 */
export function isRealEnd(positionMs: number, guardDurationMs: number | null): boolean {
  if (guardDurationMs === null || !Number.isFinite(guardDurationMs) || guardDurationMs <= 0) return true;
  return positionMs >= guardDurationMs - END_TOLERANCE_MS;
}

/** What WatchPage hands the three `ended` consumers: the full duration, independent of recovery attempts. */
export interface EndGuard {
  durationMs: number | null;
}

// A truncated playlist can report a finite duration equal to the interrupted position.
// Keep the original HLS length for both threshold saves and the up-next countdown.
export function playbackDuration(seconds:number,guard:EndGuard,fallback:number|null){
  const known=guard.durationMs;
  if(known!==null && Number.isFinite(known) && known>0)return known;
  return Number.isFinite(seconds) && seconds>0?seconds*1000:fallback ?? Number.NaN;
}

/** `isRealEnd` for a `<video>` at its current position. */
export function isRealVideoEnd(video: HTMLVideoElement, guard: EndGuard): boolean {
  return isRealEnd(video.currentTime * 1000, guard.durationMs);
}
