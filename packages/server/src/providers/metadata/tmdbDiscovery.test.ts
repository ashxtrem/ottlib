import { afterEach, expect, it, vi } from 'vitest';
import { identifyReleased } from './tmdbDiscovery.js';
import { TmdbProvider } from './tmdbProvider.js';

const row = { id: 2, title: 'Amélie', adult: false, release_date: '2001-04-25', poster_path: '/poster.jpg' };
const query = { mediaType: 'movie' as const, title: 'Amelie!', year: 2001 };

afterEach(() => vi.unstubAllGlobals());

it('requires one exact, released, non-adult identity of the requested type and year', () => {
  expect(identifyReleased({ results: [row] }, query)).toMatchObject({ title: 'Amélie', id: '2', role: null,
    releaseDate: '2001-04-25', posterUrl: 'https://image.tmdb.org/t/p/w342/poster.jpg' });
  for (const mismatch of [{ adult: undefined }, { adult: true }, { release_date: '2001' }, { release_date: '2001-02-29' },
    { release_date: '2002-04-25' }, { title: 'Amélie 2' }, { media_type: 'tv' }, { id: '2' }]) {
    expect(identifyReleased({ results: [{ ...row, ...mismatch }] }, query)).toBeNull();
  }
  expect(identifyReleased({ results: [row] }, query, '2001-04-24')).toBeNull();
  expect(identifyReleased({ results: [row, { ...row, id: 3 }] }, query)).toBeNull();
  expect(identifyReleased({ results: [row], total_pages: 2 }, query)).toBeNull();
  expect(identifyReleased({ results: [{ ...row, poster_path: '//other/site.png' }] }, query)?.posterUrl).toBeNull();
});

it('uses a fixed TMDb endpoint and propagates request cancellation to search and details', async () => {
  const get = vi.fn(async (_url: string, _options: RequestInit) => Response.json({ results: [
    { id: 3, name: 'Short Show', first_air_date: '2022-03-16', adult: false }
  ] }));
  vi.stubGlobal('fetch', get);
  const provider = new TmdbProvider('fake-test-key');
  const controller = new AbortController();
  const show = await provider.identifyReleased({ mediaType: 'tv', title: 'Short Show', year: 2022 }, controller.signal);
  expect(show?.id).toBe('3');
  expect(get.mock.calls[0][0]).toContain('/search/tv?query=Short+Show&first_air_date_year=2022&include_adult=false');
  await provider.getDetails('3', 'tv', controller.signal);
  controller.abort();
  for (const [, options] of get.mock.calls) expect(options.signal?.aborted).toBe(true);
});
