import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PlaybackSource, SubtitleSource } from '@ottlib/shared';
import type { PlaybackSwitch } from '../utils/browserCaps';
import { browserSubtitleUrl, findSubtitleByRoute, subtitleRoute, waitForSubtitle } from '../utils/subtitleReadiness';
import { enableSubtitleTrack } from '../utils/subtitleTrack';
import { pickSubtitle, rememberedStart, type TrackLanguages } from '../utils/trackMemory';
import type { SubtitleChoice, SubtitleStatus } from '../utils/trackMenuItems';
import { useNativeFullscreen } from './useNativeFullscreen';

interface TracksOptions {
  video: HTMLVideoElement | null;
  source: PlaybackSource | null;
  /** Asks for a new playback answer at the current position (audio track or burned-in subtitle change). */
  reopen: (change: Omit<PlaybackSwitch, 'startMs'>) => void;
  /** Asks again before playback has started (the remembered audio or burned-in subtitle), keeping the resume position. */
  restart: (change: PlaybackSwitch) => void;
  /** Languages to start with (useTrackMemory). */
  remembered: TrackLanguages;
  /** Called with the language of each pick the viewer makes. */
  onPick: (pick: TrackLanguages) => void;
}

type TextSelection = { kind: 'text'; route: string };
type ShownSubtitle = TextSelection | { kind: 'burn'; order: number };

/**
 * Audio and subtitle selection. A text subtitle is a `<track>` the browser shows (instant); it is only rendered once its
 * URL answers 200, since an embedded track answers 202 while the server extracts it ("Preparing…"). An audio track or an
 * image subtitle (burned in) reopens the stream at the current position. The first answer is steered to the remembered
 * languages once.
 */
export function usePlayerTracks({ video, source, reopen, restart, remembered, onPick }: TracksOptions) {
  const [selection, setSelection] = useState<TextSelection | null>(null);
  const [load, setLoad] = useState<{ selection: TextSelection; url: string; status: SubtitleStatus } | null>(null);
  const lastShown = useRef<ShownSubtitle | null>(null);
  const startApplied = useRef(false);
  const nativeFullscreen = useNativeFullscreen(video);

  const text = useMemo(() => source?.subtitles ?? [], [source]);
  const burnIn = useMemo(() => source?.burnInSubtitles ?? [], [source]);
  const audioTracks = useMemo(() => source?.audioTracks ?? [], [source]);
  const burning = source?.burnSubtitleOrder;
  const selected = burning === undefined && selection ? findSubtitleByRoute(text, selection.route) : undefined;
  const trackUrl = selected ? browserSubtitleUrl(selected) : null;
  const loadStatus = load && load.selection === selection && load.url === trackUrl ? load.status : undefined;
  const ready = loadStatus === 'ready';
  const current: SubtitleChoice = burning !== undefined ? { kind: 'burn', order: burning } : selected ? { kind: 'text', url: selected.url } : { kind: 'off' };
  const readyTracks = useMemo(() => ready && selected ? [selected] : [], [ready, selected]);
  const status = selected ? { [selected.url]: loadStatus } : {};

  // The route stays selected through a reopen. Check the URL supplied with the latest playback answer.
  useEffect(() => {
    if (!selection || !trackUrl) return;
    const controller = new AbortController();
    const update = (status: SubtitleStatus) => {
      if (!controller.signal.aborted) setLoad({ selection, url: trackUrl, status });
    };
    update('checking');
    waitForSubtitle(trackUrl, { signal: controller.signal, onPreparing: () => update('preparing') })
      .then((available) => update(available ? 'ready' : 'failed'))
      .catch(() => update('failed'));
    return () => controller.abort();
  }, [selection, trackUrl]);

  // Hidden cues feed CueOverlay. In native fullscreen the browser draws the cues itself.
  useEffect(() => {
    if (!video || !ready || !selection || !trackUrl) return;
    const element = video.querySelector('track');
    if (!element || element.getAttribute('src') !== trackUrl) return;
    return enableSubtitleTrack(element, nativeFullscreen ? 'showing' : 'hidden', () => {
      setLoad((previous) => previous?.selection === selection && previous.url === trackUrl ? { ...previous, status: 'failed' } : previous);
    });
  }, [video, ready, selection, trackUrl, nativeFullscreen]);

  const showText = useCallback((url: string) => {
    const choice: TextSelection = { kind: 'text', route: subtitleRoute(url) };
    lastShown.current = choice;
    setSelection(choice);
  }, []);

  // The first answer: show the remembered text subtitle, or ask again for the remembered audio / burned-in subtitle.
  useEffect(() => {
    if (!source || startApplied.current) return;
    startApplied.current = true;
    const start = rememberedStart(source, remembered);
    if (start.text) showText(start.text);
    if (start.change) restart(start.change);
  }, [source, remembered, restart, showText]);

  const [pendingAudio,setAudio]=useState<number>();
  const [pendingSubtitle,setSubtitle]=useState<SubtitleChoice>();
  const subtitleLanguage = useCallback((choice: SubtitleChoice): string | null | undefined => {
    if (choice.kind === 'off') return null;
    const language = choice.kind === 'text' ? text.find((subtitle) => subtitle.url === choice.url)?.language : burnIn.find((subtitle) => subtitle.order === choice.order)?.language;
    return language ?? undefined;
  }, [text, burnIn]);

  useEffect(()=>{
    if(!source || !video) return;
    const save=()=>{
      if(video.readyState<2) return;
      if(pendingAudio!==undefined && pendingAudio===source.audioOrder) {
        onPick({audio:audioTracks.find(a=>a.order===pendingAudio)?.language ?? undefined});
        setAudio(undefined);
      }
      if(!pendingSubtitle) return;
      const element=video.querySelector('track');
      const success=pendingSubtitle.kind==='text'?ready && !!selected && subtitleRoute(selected.url)===subtitleRoute(pendingSubtitle.url) && element?.readyState===2:
        pendingSubtitle.kind==='burn'?burning===pendingSubtitle.order:current.kind==='off';
      if(success) {
        onPick({subtitle:pendingSubtitle.kind==='text'?selected?.language ?? undefined:subtitleLanguage(pendingSubtitle)});
        setSubtitle(undefined);
      }
    };
    save();
    video.addEventListener('loadeddata',save);
    video.addEventListener('load',save,true);
    return ()=>{video.removeEventListener('loadeddata',save);video.removeEventListener('load',save,true);};
  },[video,source,ready,pendingAudio,pendingSubtitle,selected,burning,current.kind,audioTracks,subtitleLanguage,onPick]);

  const selectSubtitle = useCallback((choice: SubtitleChoice) => {
    // "Off" is remembered only when it turned a showing subtitle off (as TrackMemory.kt's turnedOff).
    setSubtitle(choice);
    const audioOrder = source?.audioOrder;
    if (choice.kind === 'burn') {
      lastShown.current = choice;
      setSelection(null);
      if (burning !== choice.order) reopen({ audioOrder, burnSubtitleOrder: choice.order });
      return;
    }
    if (choice.kind === 'text') showText(choice.url); else setSelection(null);
    if (burning !== undefined) reopen({ audioOrder });
  }, [source?.audioOrder, burning, current.kind, reopen, showText, onPick, subtitleLanguage]);

  /** A subtitle the finder just downloaded: show it, and reopen at the position so the new answer lists it. */
  const showDownloaded = useCallback((subtitle: SubtitleSource) => {
    setSubtitle({kind:'text',url:subtitle.url});
    showText(subtitle.url);
    reopen({ audioOrder: source?.audioOrder });
  }, [source?.audioOrder, reopen, showText, onPick]);

  const selectAudio = useCallback((order: number) => {
    setAudio(order);
    if (order !== source?.audioOrder) reopen({ audioOrder: order, burnSubtitleOrder: burning });
  }, [source?.audioOrder, burning, reopen, audioTracks, onPick]);

  /** C key: hide what is shown, or bring back the last subtitle (else the remembered language, else the first one offered). */
  const toggleSubtitles = useCallback(() => {
    if (current.kind !== 'off') { selectSubtitle({ kind: 'off' }); return; }
    const fallback: SubtitleChoice | null = pickSubtitle(text, burnIn, remembered.subtitle)
      ?? (text[0] ? { kind: 'text', url: text[0].url } : burnIn[0] ? { kind: 'burn', order: burnIn[0].order } : null);
    const last = lastShown.current;
    const lastText = last?.kind === 'text' ? findSubtitleByRoute(text, last.route) : undefined;
    const next = last?.kind === 'burn' ? last : lastText ? { kind: 'text' as const, url: lastText.url } : fallback;
    if (next) selectSubtitle(next);
  }, [current.kind, text, burnIn, remembered.subtitle, selectSubtitle]);

  const subtitleFailed = loadStatus === 'failed';
  return { text, burnIn, audioTracks, status, current, readyTracks, selectSubtitle, selectAudio, toggleSubtitles, showDownloaded, subtitleFailed };
}
