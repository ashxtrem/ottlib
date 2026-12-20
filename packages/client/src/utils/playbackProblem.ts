import type { PlaybackSource } from '@ottlib/shared';

export function recoveryPosition(video:HTMLVideoElement|null,lastPosition:number|null,startMs:number|null){
  return video && video.readyState>0?video.currentTime*1000:lastPosition ?? startMs ?? 0;
}

export function canConvert(source:PlaybackSource|null,attempted:boolean,supported:boolean) {
  return !!source && supported && !attempted && source.mode!=='transcode' && !source.reasons?.includes('ffmpeg-missing');
}

export type PlaybackFailure = 'media' | 'unsupported';

/** What went wrong, as a readable sentence for the watch page; null while playback is fine. */
export function playbackProblem(error: (Error & { status?: number; code?: string }) | null, source: PlaybackSource | null, failure: PlaybackFailure | null): string | null {
  if (error instanceof TypeError || (failure && typeof navigator!=='undefined' && navigator.onLine===false)) {
    return 'Could not reach the media server. Check the network and retry.';
  }
  if (error) {
    if (error.status === 503 && error.code === 'TRANSCODE_BUSY') return 'The server is already converting as many videos as it can. Try again when another one stops.';
    if (error.status === 404) return 'This title is no longer in your library.';
    return error.message || 'Playback failed.';
  }
  if (source?.reasons?.includes('ffmpeg-missing')) return 'This file needs ffmpeg on the server to play in the browser.';
  if (failure === 'unsupported') return "This browser can't play this stream.";
  if (failure === 'media') return "This browser couldn't play the video.";
  return null;
}
