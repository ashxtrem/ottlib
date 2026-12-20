import { useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { refreshProgress } from './progressRefresh';
import { grantSource,mediaGrant } from '../household/media';
import type { CatalogFile, QueueIntent } from '@ottlib/shared/catalog';
import { startQuery } from '../utils/queue';
import type { PlaybackSource } from '@ottlib/shared';
import { api } from './apiClient';
import { discardPendingProgress, legacyRecovery, recoverLegacy, recoverTimeline, type ProgressViewer } from './pendingPlaybackProgress';
import { getProfileToken } from './profileSession';
import { startSessionKeepAlive } from '../utils/sessionKeepAlive';
import { playbackQuery, type PlaybackCapabilities, type PlaybackSwitch } from '../utils/browserCaps';

export interface PlaybackSourceState {
  source: PlaybackSource | null;
  expiresAtMs?:number;
  error: Error | null;
  loading: boolean;
  generation: string | null;
  recoveryBlocked: boolean;
  legacy: ReturnType<typeof legacyRecovery>;
  retryRecovery: () => void;
  discardRecovery: () => void;
  /** Asks the server again with another audio track, burned-in subtitle or start position (the old session is stopped). */
  switchTo: (change: PlaybackSwitch) => void;
  /** Applies a change the server confirmed (credits mark, auto-skip) without reopening the stream. */
  patchSource: (changes: Partial<PlaybackSource>) => void;
}

/** Stops a transcode session; keepalive so it still goes out while the page unloads. */
function stopSession(sessionUrl: string | undefined): void {
  if (sessionUrl) void api(sessionUrl, { method: 'DELETE', keepalive: true }).catch(() => undefined);
}

/** Keep-alive ping: no body (Fastify rejects an empty JSON body), same auth headers as the DELETE. */
function pingSession(url: string): Promise<unknown> {
  return api(url, { method: 'POST' });
}

/**
 * GET /api/movies/:id/playback with the browser's capabilities as the query. The server may open a transcode session
 * (`sessionUrl`); it is deleted on unmount, `pagehide` and when switching to another source.
 */
export function usePlaybackSource(movieId: number, capabilities: PlaybackCapabilities | null, viewer?: ProgressViewer, intent?: QueueIntent, shelfId?: number, file?:CatalogFile,protectedMedia=false): PlaybackSourceState {
  const client=useQueryClient();
  const blockedFiles=useRef<number[]>([]);
  const [change, setChange] = useState<PlaybackSwitch>({});
  const [state, setState] = useState<Omit<PlaybackSourceState, 'legacy' | 'switchTo' | 'patchSource' | 'retryRecovery' | 'discardRecovery'>>({ source: null, error: null, loading: true, recoveryBlocked: false, generation: null });
  const generation = useRef<string | null | undefined>(undefined);
  const session = useRef<string | undefined>(undefined);
  const stopKeepAlive = useRef<(() => void) | undefined>(undefined);
  const endKeepAlive = () => { stopKeepAlive.current?.(); stopKeepAlive.current = undefined; };

  useEffect(() => {
    if (!capabilities) return;
    let active = true;
    // Drop the old source: its session is DELETEd below, so the old <video> must stop (the page shows its spinner meanwhile).
    setState({ source: null, error: null, loading: true, recoveryBlocked: false, generation: generation.current ?? null });
    const load = async () => {
      const starting = generation.current === undefined;
      if (starting && viewer) {
        const ids=file?.peerMovieIds ?? [movieId];
        if(!active)return;
        const blocked=await recoverTimeline(viewer,[movieId,...ids],()=>refreshProgress(client));
        if(!active)return;
        blockedFiles.current=blocked;
        if(blockedFiles.current.length) {
          setState({ source: null, error: null, loading: false, recoveryBlocked: true, generation: null });
          return;
        }
      }
      if (!active || (viewer && viewer.token !== getProfileToken())) return;
      const query = playbackQuery(capabilities, change);
      const grant=protectedMedia?await mediaGrant(movieId,viewer?.token ?? null):null;
      if(!active)return;
      const source = await api<PlaybackSource>(`/api/movies/${movieId}/playback?${query}${starting && viewer ? '&startProgress=1'+startQuery(intent,shelfId) : ''}`, { cache: 'no-store' }, viewer?.token);
      // An answer that arrives after leaving (or after another switch) still opened a session: stop it right away.
      // Safe: the server issues a distinct sessionUrl per request, so this never stops the current session.
      if (!active || (viewer && viewer.token !== getProfileToken())) { stopSession(source.sessionUrl); return; }
      if (starting) generation.current = source.progressGeneration ?? null;
      session.current = source.sessionUrl;
      if (source.sessionUrl) stopKeepAlive.current = startSessionKeepAlive(source.sessionUrl, { post: pingSession });
      setState({ expiresAtMs:grant?.expiresAtMs,source:grant?grantSource(source,grant.grant):source, error: null, loading: false, recoveryBlocked: false, generation: generation.current ?? null });
    };
    void load().catch((error: unknown) => {
      if (active) setState({ source: null, error: error instanceof Error ? error : new Error('Playback failed'), loading: false, recoveryBlocked: false, generation: generation.current ?? null });
    });
    return () => {
      active = false;
      endKeepAlive();
      stopSession(session.current);
      session.current = undefined;
    };
  }, [movieId, capabilities, change, viewer, intent, shelfId, file, protectedMedia, client]);

  useEffect(() => {
    const onPageHide = () => { endKeepAlive(); stopSession(session.current); session.current = undefined; };
    // Back from the browser's page cache: the session was stopped on pagehide, so ask again.
    const onPageShow = (event: PageTransitionEvent) => { if (event.persisted) setChange((previous) => ({ ...previous })); };
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('pageshow', onPageShow);
    return () => { window.removeEventListener('pagehide', onPageHide); window.removeEventListener('pageshow', onPageShow); };
  }, []);

  useEffect(() => {
    if ((!state.error && !state.recoveryBlocked) || generation.current !== undefined) return;
    const retry = () => setChange((previous) => ({ ...previous }));
    window.addEventListener('online', retry);
    return () => window.removeEventListener('online', retry);
  }, [state.error, state.recoveryBlocked]);

  const switchTo = useCallback((next: PlaybackSwitch) => setChange(previous=>({forceVideoTranscode:previous.forceVideoTranscode,...next})), []);
  const patchSource = useCallback((changes: Partial<PlaybackSource>) => {
    setState((previous) => (previous.source ? { ...previous, source: { ...previous.source, ...changes } } : previous));
  }, []);
  const legacy = state.recoveryBlocked && viewer ? legacyRecovery(viewer, blockedFiles.current) : null;
  const retryRecovery = useCallback(() => {
    if (viewer && legacy === 'ordered') {
      void recoverLegacy(viewer, blockedFiles.current, () => refreshProgress(client));
    }
    setChange(previous => ({ ...previous }));
  }, [viewer, legacy, client]);
  const discardRecovery = useCallback(() => {
    if (viewer && viewer.token === getProfileToken()) {
      for(const id of blockedFiles.current)discardPendingProgress(viewer,id);
    }
    setChange(previous => ({ ...previous }));
  }, [viewer]);
  return { ...state, legacy, switchTo, patchSource, retryRecovery, discardRecovery };
}
