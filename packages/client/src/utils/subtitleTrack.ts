/** Observe the native parser before enabling the track, which starts loading its cues. */
export function enableSubtitleTrack(element: HTMLTrackElement, mode: 'showing' | 'hidden', onError: () => void): () => void {
  const checkCues = () => {
    if (!element.track.cues?.length) onError();
  };
  element.addEventListener('error', onError);
  element.addEventListener('load', checkCues);
  const readyState = element.readyState;
  element.track.mode = mode;
  if (readyState === element.ERROR) onError();
  if (readyState === element.LOADED) checkCues();
  return () => {
    element.removeEventListener('error', onError);
    element.removeEventListener('load', checkCues);
  };
}
