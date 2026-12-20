import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BlockedProfile } from '../components/BlockedProfile';
import { ApiError } from '../hooks/apiClient';
import { usePlaybackFile } from '../hooks/usePlaybackFile';
import { useActivity } from '../household/useActivity';
import { MarkerSkip } from '../household/Markers';
import { usePrivate } from '../household/useHousehold';
import type { QueueIntent, Preferences, CatalogFile } from '@ottlib/shared/catalog';
import { useCapabilities, usePreferences } from '../catalog/useCatalog';
import { defaults, PlayerOptions } from '../components/player/PlayerOptions';
import { playbackDefaults } from '../utils/playbackDefaults';
import { entry } from '../utils/queue';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { RecommendationsRow } from '../components/RecommendationsRow';
import { BackIcon } from '../components/icons';
import { focusRing } from '../components/interactionStyles';
import { SubtitleDialog } from '../components/SubtitleDialog';
import { PlaybackProblem } from '../components/player/PlaybackProblem';
import { PlayerControls, type PlayerMenu } from '../components/player/PlayerControls';
import { PlayerTapLayer } from '../components/player/PlayerTapLayer';
import { ResumeChip } from '../components/player/ResumeChip';
import { SkipCreditsButton, isSkipCreditsRaised } from '../components/player/SkipCreditsButton';
import { StartCover } from '../components/player/StartCover';
import { UpNextOverlay } from '../components/player/UpNextOverlay';
import { VideoSurface } from '../components/player/VideoSurface';
import { useAutoHide } from '../hooks/useAutoHide';
import { useCredits } from '../hooks/useCredits';
import { useCreditsActions } from '../hooks/useCreditsActions';
import { useFullscreen, type FullscreenControls } from '../hooks/useFullscreen';
import { usePlaybackProgress } from '../hooks/usePlaybackProgress';
import { useCurrentProfile } from '../hooks/useProfile';
import { progressScopeOf, type ProgressViewer } from '../hooks/pendingPlaybackProgress';
import { useMovie } from '../hooks/useMovies';
import { usePlaybackSource } from '../hooks/usePlaybackSource';
import { useHeldPosition } from '../hooks/useHeldPosition';
import { useScrub } from '../hooks/useScrub';
import { usePlayerCommands } from '../hooks/usePlayerCommands';
import { usePlayerShortcuts } from '../hooks/usePlayerShortcuts';
import { usePictureMode } from '../hooks/usePictureMode';
import { usePlayerTracks } from '../hooks/usePlayerTracks';
import { useSubtitleFinder } from '../hooks/useSubtitleFinder';
import { useTrackMemory } from '../hooks/useTrackMemory';
import { useVideoState } from '../hooks/useVideoState';
import { chooseHlsEngine, probeBrowserCaps, type PlaybackSwitch } from '../utils/browserCaps';
import type { EndGuard } from '../utils/playbackEnd';
import { canConvert, recoveryPosition, playbackProblem, type PlaybackFailure } from '../utils/playbackProblem';
import { SEEK_STEP_SECONDS, VOLUME_STEP } from '../utils/playerShortcuts';
import { audioItems, subtitleItems } from '../utils/trackMenuItems';

function positiveInt(value: string | null | undefined): number | undefined {
  const parsed = Number(value); return Number.isInteger(parsed) && parsed > 0 ? parsed : undefined;
}

/** Back to where the viewer came from, or to the title's page when the player was opened directly. */
function useLeaveWatch(movieId: number): () => void {
  const navigate = useNavigate();
  return useCallback(() => {
    const index = (window.history.state as { idx?: number } | null)?.idx ?? 0;
    if (index > 0) navigate(-1); else navigate(`/movie/${movieId}`, { replace: true });
  }, [movieId, navigate]);
}

/**
 * Full-screen black player at /watch/:id (outside the header layout). `?shelf=` scopes progress to a shelf.
 * The `fixed inset-0` container and fullscreen live here, above the per-title key: up next remounts the player but
 * not the element that is fullscreen, so fullscreen survives it (browsers refuse a new request without a gesture).
 */
export function WatchPage() {
  const movieId = positiveInt(useParams().id) ?? 0;
  const [params] = useSearchParams();
  const {caps,scope,isPending,isError,error,refetch}=useCapabilities(true);
  const requested=entry(params,useLocation().state);
  const intent=caps?.features.queue===1?requested.intent:undefined;
  const shelfId=intent?requested.shelfId:positiveInt(params.get('shelf'));
  const lookup=!!movieId && caps?.features.fileLookup===1;
  const profile = useCurrentProfile().data;
  const file=usePlaybackFile(movieId,scope,lookup,profile?.token ?? null);
  const series=lookup?(file.data?.seasonId?file.data.titleId:undefined):params.get('series') ?? undefined;
  const run=Number(params.get('run')) || 0;
  const profileId = profile?.profile.id;
  const token = profile?.token ?? null;
  const progressScope = caps ? progressScopeOf(caps) : undefined;
  const viewer = useMemo(() => profileId === undefined ? undefined : { profileId, token, scope:progressScope, origin: window.location.origin }, [profileId, token, progressScope]);
  const [replay, setReplay] = useState({ movieId: 0, count: 0 });
  const replayCount = replay.movieId === movieId ? replay.count : 0;
  const startReplay = () => setReplay({ movieId, count: replayCount + 1 });
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  // The current title's <video> (null between titles): only the iOS path, which fullscreens the video itself, needs it.
  const [video, setVideo] = useState<HTMLVideoElement | null>(null);
  const screen = useFullscreen(container, video);
  if(error instanceof ApiError && error.status===403)return <BlockedProfile selectedId={profileId}/>;
  if(profile && (isPending || (isError && (!caps || caps.features.protectedMedia)))) return <button className="p-6" onClick={()=>refetch()}>{isError?'Retry connection':'Connecting…'}</button>;

  return <div ref={setContainer} className="fixed inset-0 z-50 h-[100dvh] w-screen overflow-hidden bg-black text-white">
    {/* Up next replaces the URL: a fresh player per title, so no state (resume chip, tracks, countdown) carries over. */}
    {lookup && !file.data?<div className="p-6"><a href="/">Back home</a> · <button onClick={()=>file.refetch()}>{file.isPending?'Finding title…':'Title unavailable · Retry'}</button></div>:
    <PlaybackRun file={file.data} intent={intent} series={series} run={run} trackScope={scope ?? undefined}
      key={JSON.stringify([scope,intent,movieId,shelfId,profileId,token,replayCount,run])} movieId={movieId} viewer={viewer} fromStart={replayCount > 0 || params.get('start') === '0'} onReplay={startReplay} shelfId={shelfId} screen={screen} onVideoElement={setVideo} />}
  </div>;
}

interface WatchPlayerProps {
  file?:CatalogFile;
  intent?:QueueIntent;
  series?:string;
  run:number;
  trackScope?:string;
  preferences?:Preferences;
  movieId: number;
  shelfId?: number;
  viewer?: ProgressViewer;
  fromStart: boolean;
  onReplay: () => void;
  screen: FullscreenControls;
  onVideoElement: (video: HTMLVideoElement | null) => void;
}

// The key belongs to the playback run. Refreshes must never unmount its video or start another generation.
function PlaybackRun(props:Omit<WatchPlayerProps,'preferences'>) {
  const prefs=usePreferences();
  const [initial,setInitial]=useState<ReturnType<typeof playbackDefaults>>(null);
  const defaults=playbackDefaults(initial,prefs);
  useEffect(()=>{
    if(!initial && defaults)setInitial(defaults);
  },[initial,defaults]);
  if(!defaults)return prefs.isLoading?<p>Loading playback preferences...</p>:
    <button className="p-6" onClick={()=>prefs.refetch()}>Reconnect to load playback preferences</button>;
  return <WatchPlayer {...props} preferences={defaults.preferences}/>;
}

function WatchPlayer({ file,intent, series, run, preferences, trackScope, movieId, shelfId, viewer, fromStart, onReplay, screen, onVideoElement }: WatchPlayerProps) {
  const features=useCapabilities().caps?.features;
  const restricted=!!features?.restricted;
  const protectedMedia=!!features?.protectedMedia;
  const caps = useMemo(() => probeBrowserCaps(), []);
  const hlsEngine = chooseHlsEngine(caps);
  const playback = usePlaybackSource(movieId, caps.request, viewer,intent,shelfId,file,protectedMedia);
  // String id: the title page's cache key (`['movie', '7']`), so the cover's backdrop and title are usually there already.
  const legacyMovie=useMovie(movieId && !protectedMedia ? String(movieId) : undefined);
  const scopedMovie=usePrivate<import('@ottlib/shared').Movie>('/api/movies/'+movieId,protectedMedia);
  const movie=protectedMedia?scopedMovie:legacyMovie;
  const source = playback.source;
  const [video, setVideo] = useState<HTMLVideoElement | null>(null);
  const handleVideo = useCallback((element: HTMLVideoElement | null) => { setVideo(element); onVideoElement(element); }, [onVideoElement]);
  const [failure, setFailure] = useState<PlaybackFailure | null>(null);
  const [menu, setMenu] = useState<PlayerMenu>(null);
  // Set by an audio/burn-in switch: the reopened stream starts here instead of at the saved resume position.
  const [switchStartMs, setSwitchStartMs] = useState<number | null>(null);
  const [resumeAtMs, setResumeAtMs] = useState<number | null | undefined>(undefined);
  const leave = useLeaveWatch(movieId);
  const endGuardMs = source?.kind === 'hls' ? source.durationMs ?? null : null;
  const endGuard = useMemo<EndGuard>(() => ({ durationMs: endGuardMs }), [endGuardMs]);
  const scrub = useScrub(video, source);
  useActivity(video,movieId,features?.history===1?playback.generation:null,viewer?.token ?? null);
  const { complete, status, retry, temporary } = usePlaybackProgress(video, { movieId, viewer, generation: playback.generation, fallbackDurationMs: source?.durationMs ?? null, shelfId, endGuard, scrubbing: scrub.scrubbingRef });
  const state = useVideoState(video, source?.durationMs ?? null, endGuard);
  const commands = usePlayerCommands(video);
  const togglePlay = state.ended ? onReplay : commands.togglePlay;
  // Credits and up next see the pre-drag position until release, so a direct-play drag can't start their countdown.
  const creditsPositionMs = useHeldPosition(state.positionMs, scrub.scrubbing);
  const finder = useSubtitleFinder(movieId);
  const [options,setOptions]=useState(false);
  const [captions,setCaptions]=useState(defaults);
  const controls = useAutoHide(options || state.paused || menu !== null || finder.open);

  useEffect(() => setFailure(null), [source?.streamUrl]);
  useEffect(() => { if (source && resumeAtMs === undefined) setResumeAtMs(fromStart ? null : source.resumePositionMs ?? null); }, [source, fromStart, resumeAtMs]);
  const problem = playbackProblem(playback.error, source, failure);
  const startMs = switchStartMs ?? (fromStart ? 0 : source?.resumePositionMs ?? null);

  const lastPosition=useRef<number|null>(null);
  if(state.positionMs>0)lastPosition.current=state.positionMs;
  const { switchTo } = playback;
  const reopen = useCallback((change: Omit<PlaybackSwitch, 'startMs'>) => {
    const positionMs = recoveryPosition(video,lastPosition.current,startMs);
    setSwitchStartMs(positionMs);
    switchTo({ ...change, startMs: positionMs });
  }, [video, startMs, switchTo]);
  useEffect(()=>{
    if(!source || !playback.expiresAtMs || !video || state.paused || state.ended)return;
    // Reopening mounts an autoplaying surface. Recheck the live element if pause races the timer.
    const renew=setTimeout(()=>{
      if(!video.paused && !video.ended)reopen({audioOrder:source.audioOrder,burnSubtitleOrder:source.burnSubtitleOrder});
    },Math.max(0,playback.expiresAtMs-Date.now()-60000));
    return ()=>clearTimeout(renew);
  },[playback.expiresAtMs,source,reopen,video,state.paused,state.ended]);
  const memory = useTrackMemory(movieId,trackScope,series,{audio:preferences?.audioLanguage ?? undefined,subtitle:preferences?.subtitleLanguage ?? undefined});
  const tracks = usePlayerTracks({ video, source, reopen, restart: switchTo, remembered: memory.wanted, onPick: memory.record });
  const picture = usePictureMode(movieId);

  // A session the server ended (e.g. reaped while paused) fails the hls stream: reopen once at the position before
  // showing the error. Bound the retry even when a damaged stream briefly resumes.
  const reopenedAfterFailure = useRef(false);
  const attempted=useRef(false);
  const conversionSupported=hlsEngine!=='none' && caps.request.video.includes('h264') && caps.request.audio.includes('aac');
  const recover=useCallback(()=>{
    if(!source || !canConvert(source,attempted.current,conversionSupported))return false;
    attempted.current=true;
    reopen({audioOrder:source.audioOrder,burnSubtitleOrder:source.burnSubtitleOrder,forceVideoTranscode:true});
    return true;
  },[source,conversionSupported,reopen]);
  const onPlaybackError = useCallback((reason: PlaybackFailure) => {
    if(reason==='media' && (video?.error?.code===3 || video?.error?.code===4) && recover())return;
    if (reason === 'media' && !attempted.current && source?.kind === 'hls' && !reopenedAfterFailure.current) {
      reopenedAfterFailure.current = true;
      reopen({ audioOrder: source.audioOrder, burnSubtitleOrder: source.burnSubtitleOrder });
      return;
    }
    setFailure(reason);
  }, [source, reopen,recover,video]);

  const creditsActions = useCreditsActions(movieId, playback.patchSource);
  const credits = useCredits({
    movieId, shelfId, intent,series,run,generation:playback.generation,blocked:scrub.scrubbing || options || !!problem || finder.open || menu!==null || !source,
    credits: source?.credits ?? null, autoSkip: source?.autoSkipCredits ?? false,
    positionMs: creditsPositionMs, durationMs: state.durationMs, ended: state.ended, paused: state.paused,
    markedHereMs: creditsActions.markedHereMs, complete
  });
  const upNext = credits.upNext;
  useEffect(()=>{
    if(status==='error' && state.ended)upNext.cancel();
  },[status,state.ended,upNext.cancel]);

  usePlayerShortcuts({
    'toggle-play': togglePlay,
    'seek-back': () => { commands.seekBy(-SEEK_STEP_SECONDS); controls.show(); },
    'seek-forward': () => { commands.seekBy(SEEK_STEP_SECONDS); controls.show(); },
    'volume-up': () => { commands.stepVolume(VOLUME_STEP); controls.show(); },
    'volume-down': () => { commands.stepVolume(-VOLUME_STEP); controls.show(); },
    fullscreen: screen.toggle,
    mute: commands.toggleMute,
    subtitles: tracks.toggleSubtitles,
    'exit-fullscreen': screen.exit,
    back: leave
  }, screen.fullscreen, menu === null && !options && !finder.open && !problem);

  const phase = upNext.phase;
  const upNextShown = upNext.next !== null && (phase.kind === 'preview' || phase.kind === 'countdown');
  const creditsKind = credits.showSkip ? 'skip' : credits.showWatch ? 'watch' : null;
  const cueClearance = { style:captions, upNext: upNextShown, creditsButton: creditsKind ? (isSkipCreditsRaised(creditsKind, upNextShown) ? 'raised' as const : 'low' as const) : null };
  return <div onPointerMove={controls.show} className={`relative h-full w-full ${controls.visible ? '' : 'cursor-none'}`}>
    {problem ? <PlaybackProblem external={!protectedMedia} movieId={movieId} message={problem} onBack={leave} onRetry={()=>{
      setFailure(null);
      if(source)reopen({audioOrder:source.audioOrder,burnSubtitleOrder:source.burnSubtitleOrder});
      else playback.retryRecovery();
    }} onConvert={canConvert(source,attempted.current,conversionSupported)?recover:undefined}/> : <>
      {source && <VideoSurface source={source} hlsEngine={hlsEngine} startMs={startMs} textTracks={tracks.readyTracks} onVideoElement={handleVideo} onPlaybackError={onPlaybackError} endGuard={endGuard} pictureMode={picture.mode} cueClearance={cueClearance} />}
      {/* Same slot with or without a source, so the cover isn't remounted when the source arrives. */}
      <StartCover title={movie.data?.title ?? null} backdropUrl={protectedMedia?null:movie.data?.backdropUrl ?? null} source={source ?? null} startMs={startMs} firstFrame={state.firstFrame && Boolean(source)} />
      {source && <>
        <PlayerTapLayer onTogglePlay={togglePlay} onToggleControls={controls.toggle} onSeekBy={commands.seekBy} />
        {tracks.subtitleFailed && <p role="status" className="pointer-events-none absolute left-1/2 top-16 z-20 max-w-[90%] -translate-x-1/2 rounded bg-black/80 px-3 py-2 text-center text-sm text-white">Could not load subtitles. Try again or choose another track.</p>}
        {controls.visible && <div className="absolute left-16 right-4 top-4 z-20 flex items-center gap-3 md:left-20 md:top-6">
          <span className="mr-auto truncate">{movie.data?.title}</span>
          <button className="shrink-0 rounded-lg bg-black/70 px-3 py-2 text-sm" onClick={()=>{video?.pause();setOptions(true);}}>
            {series?'Episodes & options':'Playback options'}</button>
        </div>}
        {options && <PlayerOptions initialSeason={file?.seasonId ?? undefined} video={video} source={source} movie={movie.data} series={series} style={captions} change={setCaptions} close={()=>setOptions(false)}/>}
        {!restricted && state.ended && intent==='single' && movie.data?.mediaType==='movie' && upNext.nextKnown && !upNext.next &&
          <div className="absolute inset-x-4 bottom-32 z-10 mx-auto max-h-[55dvh] max-w-4xl overflow-y-auto text-foreground">
            <RecommendationsRow movieId={String(movieId)}/>
          </div>}
        {upNext.notice && !upNext.next && <p className="absolute bottom-32 left-6 z-20 bg-black/80 p-3">{upNext.notice}</p>}
        <PlayerControls
          state={state} visible={controls.visible} fullscreen={screen.fullscreen} onBack={leave}
          onTogglePlay={togglePlay} onSeekBy={commands.seekBy} onSeekTo={commands.seekTo} scrub={scrub}
          onVolume={commands.setVolume} onToggleMute={commands.toggleMute} onToggleFullscreen={screen.toggle}
          audioItems={audioItems(tracks.audioTracks, source.audioOrder)} onSelectAudio={tracks.selectAudio}
          subtitleItems={subtitleItems({ text: tracks.text, burnIn: tracks.burnIn, status: tracks.status, current: tracks.current })} onSelectSubtitle={tracks.selectSubtitle} onFindSubtitles={restricted?undefined:finder.show}
          menu={menu} onMenu={setMenu}
          picture={{ mode: picture.mode, onSelect: picture.setMode }}
          more={restricted?undefined:{ positionMs: state.positionMs, credits: source.credits, autoSkip: source.autoSkipCredits, choice: creditsActions.choice, onCommand: (command) => void creditsActions.run(command, state.positionMs) }}
        />
        {resumeAtMs && switchStartMs === null ? <ResumeChip positionMs={resumeAtMs} onStartOver={() => commands.seekTo(0)} /> : null}
        {upNext.next && (phase.kind === 'preview' || phase.kind === 'countdown') && <UpNextOverlay hideArt={protectedMedia} notice={upNext.notice} next={upNext.next} phase={phase} onPlayNow={upNext.playNow} onCancel={()=>{upNext.cancel();controls.show();document.querySelector<HTMLButtonElement>('button[aria-label="Back"]')?.focus();}} />}
        {features?.markers===1 && !creditsKind && !scrub.scrubbing && !options && !state.ended &&
          <MarkerSkip id={movieId} position={state.positionMs} duration={state.durationMs} seek={commands.seekTo}/>}
        {creditsKind && <SkipCreditsButton kind={creditsKind} aboveUpNext={upNextShown} onPress={creditsKind === 'skip' ? credits.skipCredits : credits.watchCredits} />}
      </>}
    </>}
    {playback.recoveryBlocked && <div className="absolute inset-0 z-20 flex items-center justify-center bg-black/90 p-5">
      <div role="alert" className="max-w-md space-y-4 text-center">
        {playback.legacy === 'ordered' && <p>An older save predates server identification. Recover it only if this is the same library and profile. The server will check the playback session.</p>}
        {playback.legacy === 'unverified' && <p>An older save has no verifiable playback session. Go back to keep it or discard it to play.</p>}
        <p>Progress for this file or another copy on the same timeline is waiting to sync.</p>
        <div className="flex flex-wrap justify-center gap-4">
          <button type="button" onClick={playback.retryRecovery} className={`rounded bg-white/15 px-3 py-2 ${focusRing}`}>{playback.legacy === 'ordered' ? 'Recover older saves and retry' : 'Retry sync'}</button>
          <button type="button" onClick={playback.discardRecovery} className={`rounded px-3 py-2 underline ${focusRing}`}>Discard pending timeline saves and play</button>
        </div>
      </div>
    </div>}
    {!playback.recoveryBlocked && status !== 'saved' && <div role="status" className="absolute left-1/2 top-4 z-20 flex -translate-x-1/2 items-center gap-2 rounded bg-black/80 px-3 py-2 text-sm">
      {temporary && 'Stored in memory only. Keep this tab open. '}
      {status === 'error' ? 'Progress could not sync.' : 'Progress pending'}
      {status === 'error' && <button type="button" onClick={retry} className={`underline ${focusRing}`}>Retry</button>}
    </div>}
    {finder.movie && <SubtitleDialog key={movieId} movie={finder.movie} onClose={finder.close} onDownloaded={tracks.showDownloaded} listFiles={false} />}
    {!problem && !source && <button type="button" onClick={leave} aria-label="Back" title="Back" className={`absolute left-3 top-3 inline-flex h-11 w-11 items-center justify-center rounded-full bg-black/50 text-white hover:bg-black/70 md:left-5 md:top-5 ${focusRing}`}><BackIcon /></button>}
  </div>;
}
