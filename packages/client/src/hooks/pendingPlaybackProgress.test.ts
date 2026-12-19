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
