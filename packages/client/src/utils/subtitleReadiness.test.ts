import { describe, expect, it, vi } from 'vitest';
import { browserSubtitleUrl, findSubtitleByRoute, retryAfterMs, subtitleRoute, waitForSubtitle } from './subtitleReadiness';

const subtitle = { language: null, title: null, isForced: false, isHearingImpaired: false };

const answer = (status: number, retryAfter?: string) => ({ status, ok: status >= 200 && status < 300, headers: new Headers(retryAfter ? { 'retry-after': retryAfter } : {}) });

describe('browserSubtitleUrl', () => {
  it('requests WebVTT for SRT sidecars and downloads and keeps their stream keys', () => {
    expect(browserSubtitleUrl({ ...subtitle, codec: 'SRT', url: '/api/movies/1/subtitles/10000' }))
      .toBe('/api/movies/1/subtitles/10000?format=vtt');
    expect(browserSubtitleUrl({ ...subtitle, codec: 'SRT', url: '/api/movies/1/subtitles/1000001?key=abc' }))
      .toBe('/api/movies/1/subtitles/1000001?key=abc&format=vtt');
    expect(browserSubtitleUrl({ ...subtitle, codec: 'WebVTT', url: '/api/movies/1/subtitles/10001' }))
      .toBe('/api/movies/1/subtitles/10001');
  });
});

describe('findSubtitleByRoute', () => {
  it.each(['10000', '1000001'])('rechecks the same track with the latest stream key (%s)', async (order) => {
    const path = `/api/movies/1/subtitles/${order}`;
    const route = subtitleRoute(`${path}?key=before-reopen`);
    expect(findSubtitleByRoute([], route)).toBeUndefined();
    const tracks = [
      { ...subtitle, codec: 'SRT', url: `/api/movies/2/subtitles/${order}?key=other-movie` },
      { ...subtitle, codec: 'SRT', url: `${path}?key=after-reopen` }
    ];
    const selected = findSubtitleByRoute(tracks, route);
    expect(selected).toBe(tracks[1]);
    const fetchImpl = vi.fn().mockResolvedValue(answer(200));
    await expect(waitForSubtitle(browserSubtitleUrl(selected!), {
      signal: new AbortController().signal, onPreparing: vi.fn(), fetchImpl
    })).resolves.toBe(true);
    expect(fetchImpl.mock.calls[0][0]).toBe(`${path}?key=after-reopen&format=vtt`);
  });
});

describe('retryAfterMs', () => {
  it('reads seconds, clamps to 1–30 s and defaults to 2 s', () => {
    expect(retryAfterMs('2')).toBe(2000);
    expect(retryAfterMs('0')).toBe(1000);
    expect(retryAfterMs('120')).toBe(30_000);
    expect(retryAfterMs(null)).toBe(2000);
    expect(retryAfterMs('soon')).toBe(2000);
  });
});

describe('waitForSubtitle', () => {
  it('polls while the server answers 202, waiting Retry-After, until 200', async () => {
    const fetchImpl = vi.fn().mockResolvedValueOnce(answer(202, '3')).mockResolvedValueOnce(answer(202)).mockResolvedValueOnce(answer(200));
    const sleep = vi.fn().mockResolvedValue(undefined);
    const onPreparing = vi.fn();
    await expect(waitForSubtitle('/s.vtt', { signal: new AbortController().signal, onPreparing, fetchImpl, sleep })).resolves.toBe(true);
    expect(onPreparing).toHaveBeenCalledTimes(2);
    expect(sleep.mock.calls.map(([ms]) => ms)).toEqual([3000, 2000]);
    expect(fetchImpl.mock.calls[0][1]).toMatchObject({ method: 'HEAD' });
  });

  it('falls back to GET when HEAD is not allowed, and fails on an error answer', async () => {
    const fetchImpl = vi.fn().mockResolvedValueOnce(answer(405)).mockResolvedValueOnce(answer(404));
    await expect(waitForSubtitle('/s.vtt', { signal: new AbortController().signal, onPreparing: vi.fn(), fetchImpl })).resolves.toBe(false);
    expect(fetchImpl.mock.calls[1][1]).toMatchObject({ method: 'GET' });
  });
});
