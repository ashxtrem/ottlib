import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, api } from './apiClient';
import { getProfileToken } from './profileSession';

vi.mock('./apiClient', async (original) => ({ ...await original<typeof import('./apiClient')>(), api: vi.fn() }));
vi.mock('./profileSession', () => ({ getProfileToken: vi.fn() }));

const viewer = { origin: 'http://library.local', profileId: 12, token: 'viewer-token' };
const generation = 'f4531855-5e2f-4272-92e9-45a3160c0425';
const update = (sequence: number, positionMs: number) => ({ update: { positionMs, durationMs: 1_000_000, order: { generation, sequence } } });

beforeEach(() => {
  const stored: Record<string, string> = {};
  vi.stubGlobal('localStorage', new Proxy(stored, { get: (target, key) => {
    if (key === 'getItem') return (name: string) => target[name] ?? null;
    if (key === 'setItem') return (name: string, value: string) => { target[name] = value; };
    if (key === 'removeItem') return (name: string) => { delete target[name]; };
    return Reflect.get(target, key);
  } }));
  let id = 0;
  vi.stubGlobal('crypto', { getRandomValues: (values: Uint32Array) => values.fill(++id) });
  vi.stubGlobal('location', { origin: viewer.origin });
  vi.mocked(getProfileToken).mockReturnValue(viewer.token);
  vi.mocked(api).mockReset();
});

afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });

describe('pending playback progress', () => {
  it('gates a new generation on every timeline peer and refreshes only after accepted retry',async ()=>{
    const playback=await import('./pendingPlaybackProgress');
    vi.mocked(api).mockRejectedValue(new Error('offline'));
    for(const id of [7,11])await expect(playback.queueProgress(viewer,id,update(1,5000))).rejects.toThrow();
    const accepted=vi.fn();
    expect(await playback.recoverTimeline(viewer,[4,7],accepted)).toEqual([7]);
    expect(accepted).not.toHaveBeenCalled();
    vi.mocked(api).mockResolvedValue({applied:true});
    expect(await playback.recoverTimeline(viewer,[4,7,7],accepted)).toEqual([]);
    expect(accepted).toHaveBeenCalledTimes(1);
    expect(playback.progressStatus(viewer,11)).toBe('error');
  });

  it('isolates queued shelf completion across restores and rejects a superseded advancement', async () => {
    const playback = await import('./pendingPlaybackProgress');
    const original = {...viewer,scope:'installation/epoch/one'};
    const completion = {complete:true as const,shelfId:8,order:{generation,sequence:4}};
    vi.mocked(api).mockRejectedValueOnce(new Error('offline'));
    await expect(playback.queueProgress(original,7,completion)).rejects.toThrow();
    await playback.retryProgress({...viewer,scope:'installation/epoch/two'});
    await playback.retryProgress(viewer);
    expect(api).toHaveBeenCalledTimes(1);
    vi.mocked(api).mockRejectedValueOnce(new ApiError('superseded',409,'PLAYBACK_SUPERSEDED'));
    await expect(playback.queueProgress(original,7,completion)).rejects.toThrow('superseded');
    expect(api).toHaveBeenLastCalledWith('/api/movies/7/complete?shelfId=8',
      {method:'POST',body:JSON.stringify({order:completion.order}),keepalive:true},viewer.token);
    expect(playback.progressStatus(original,7)).toBe('saved');
  });

  it('blocks a fresh start when a pending save fails or times out, then opens only after recovery', async () => {
    const playback = await import('./pendingPlaybackProgress');
    vi.mocked(api).mockRejectedValueOnce(new Error('offline'));
    await expect(playback.queueProgress(viewer, 7, update(1, 300_000))).rejects.toThrow('offline');
    const getPlayback = vi.fn().mockResolvedValue({ progressGeneration: generation });
    const start = async (waitMs?: number) => {
      if (await playback.recoverProgressBeforePlayback(viewer, 7, waitMs)) await getPlayback();
    };
    vi.mocked(api).mockRejectedValueOnce(new Error('transient PUT failure'));
    await start();
    expect(getPlayback).not.toHaveBeenCalled();
    expect(playback.progressStatus(viewer, 7)).toBe('error');

    let finish!: (result: unknown) => void;
    vi.mocked(api).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    await start(0);
    expect(getPlayback).not.toHaveBeenCalled();
    expect(playback.progressStatus(viewer, 7)).not.toBe('saved');
    finish({ applied: true });
    await start();
    expect(getPlayback).toHaveBeenCalledTimes(1);
    expect(playback.progressStatus(viewer, 7)).toBe('saved');
  });

  it('never sends a queued save under a token another tab selected', async () => {
    const playback = await import('./pendingPlaybackProgress');
    vi.mocked(api).mockRejectedValueOnce(new Error('offline'));
    await expect(playback.queueProgress(viewer, 7, update(1, 300_000))).rejects.toThrow('offline');
    const otherTabViewer = { ...viewer, profileId: 13, token: 'other-profile-token' };
    vi.mocked(getProfileToken).mockReturnValue(otherTabViewer.token);
    await playback.retryProgress(viewer);
    await playback.retryProgress(otherTabViewer);
    expect(api).toHaveBeenCalledTimes(1);
    expect(playback.progressStatus(viewer, 7)).toBe('error');

    vi.mocked(getProfileToken).mockReturnValue(viewer.token);
    vi.mocked(api).mockResolvedValueOnce({ applied: true });
    await playback.retryProgress(viewer);
    expect(api).toHaveBeenCalledTimes(2);
    expect(playback.progressStatus(viewer, 7)).toBe('saved');
  });

  it('recovers the latest backseek after reload and reconnect, scoped to the current server and profile', async () => {
    const playback = await import('./pendingPlaybackProgress');
    vi.mocked(api).mockRejectedValue(new Error('offline'));
    await expect(playback.queueProgress(viewer, 7, update(1, 800_000))).rejects.toThrow('offline');
    await expect(playback.queueProgress(viewer, 7, update(2, 400_000))).rejects.toThrow('offline');
    expect(playback.progressStatus(viewer, 7)).toBe('error');

    vi.resetModules();
    const reloaded = await import('./pendingPlaybackProgress');
    vi.mocked(api).mockReset().mockResolvedValue({ applied: true });
    await reloaded.retryProgress({ ...viewer, profileId: 13 });
    await reloaded.retryProgress({ ...viewer, origin: 'http://other.local' });
    vi.mocked(getProfileToken).mockReturnValue('different-token');
    await reloaded.retryProgress(viewer);
    expect(api).not.toHaveBeenCalled();

    vi.mocked(getProfileToken).mockReturnValue(viewer.token);
    expect(reloaded.progressStatus(viewer, 7)).toBe('pending');
    await reloaded.retryProgress(viewer);
    expect(api).toHaveBeenCalledTimes(1);
    expect(api).toHaveBeenCalledWith('/api/movies/7/progress', {
      method: 'PUT', body: JSON.stringify(update(2, 400_000).update), keepalive: true
    }, viewer.token);
    expect(reloaded.progressStatus(viewer, 7)).toBe('saved');
  });

  it('keeps a pending completion when an older in-flight progress save succeeds and forgets a superseded save', async () => {
    const playback = await import('./pendingPlaybackProgress');
    let respond!: (response: unknown) => void;
    vi.mocked(api).mockImplementationOnce(() => new Promise((resolve) => { respond = resolve; }));
    vi.mocked(api).mockRejectedValueOnce(new Error('offline'));
    const older = playback.queueProgress(viewer, 7, update(1, 200_000));
    await expect(playback.queueProgress(viewer, 7, { complete: true, order: { generation, sequence: 2 } })).rejects.toThrow('offline');
    respond({ applied: true });
    await older;
    expect(playback.progressStatus(viewer, 7)).toBe('error');

    vi.mocked(api).mockRejectedValueOnce(new ApiError('superseded', 409, 'PLAYBACK_SUPERSEDED'));
    await playback.retryProgress(viewer, 7);
    expect(api).toHaveBeenLastCalledWith('/api/movies/7/complete', {
      method: 'POST', body: JSON.stringify({ order: { generation, sequence: 2 } }), keepalive: true
    }, viewer.token);
    expect(playback.progressStatus(viewer, 7)).toBe('saved');
  });
});
