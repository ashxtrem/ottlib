import { afterEach, describe, expect, it, vi } from 'vitest';
import { TmdbProvider } from './tmdbProvider.js';

const film = (id: number, over: object = {}) => ({ id, title: `Film ${id}`, release_date: '2010-06-10', poster_path: `/${id}.jpg`, vote_average: 6.5, vote_count: 100, adult: false, ...over });

/** Answers by API path (without the query), and records the full URLs asked for. */
function stubTmdb(answers: Record<string, unknown | ((url: URL) => unknown)>): URL[] {
  const asked: URL[] = [];
  vi.stubGlobal('fetch', vi.fn(async (input: string) => {
    const url = new URL(input); asked.push(url);
    const answer = answers[url.pathname.replace('/3/', '')];
    const body = typeof answer === 'function' ? answer(url) : answer;
    return new Response(JSON.stringify(body ?? {}), { status: body === undefined ? 404 : 200 });
  }));
  return asked;
}

afterEach(() => vi.unstubAllGlobals());

describe('TmdbProvider.getRelatedTitles', () => {
  it('lists recommendations first, then well-rated similar titles, once each', async () => {
    stubTmdb({
      'movie/34544/recommendations': (url: URL) => ({ results: url.searchParams.get('page') === '2' ? [film(3)] : [film(1), film(2, { adult: true })] }),
      'movie/34544/similar': { results: [film(1), film(4), film(5, { vote_count: 3 })] }
    });
    const titles = await new TmdbProvider('key').getRelatedTitles('34544', 'movie');
    expect(titles.map((title) => title.id)).toEqual(['1', '3', '4']);
    expect(titles[0]).toEqual({ id: '1', mediaType: 'movie', title: 'Film 1', releaseDate: '2010-06-10', posterUrl: 'https://image.tmdb.org/t/p/w342/1.jpg', rating: 6.5, role: null });
  });

  it('throws when TMDb fails, so nothing half-complete is cached', async () => {
    stubTmdb({ 'movie/1/recommendations': { results: [] } });
    await expect(new TmdbProvider('key').getRelatedTitles('1', 'movie')).rejects.toThrow('404');
  });
});

describe('TmdbProvider.getPersonTitles', () => {
  const credits = { cast: [
    { ...film(10, { vote_count: 50 }), media_type: 'movie', character: 'Abby' },
    { ...film(11, { vote_count: 900 }), media_type: 'movie', character: ' Sophie ' },
    { ...film(12), media_type: 'movie', character: 'Self' },
    { ...film(13), media_type: 'movie', character: 'Herself (archive footage)' },
    { id: 20, name: 'The Sinner', first_air_date: '2017-08-02', media_type: 'tv', character: 'Cora', episode_count: 8, vote_count: 400, vote_average: 7.5 },
    { id: 21, name: 'Guest Spot', first_air_date: '2015-01-01', media_type: 'tv', character: 'Waitress', episode_count: 1, vote_count: 5000 },
    { id: 22, name: 'Late Show', first_air_date: '2015-01-01', media_type: 'tv', character: '', episode_count: 9, genre_ids: [10767], vote_count: 5000 }
  ] };

  it('finds the person through a title they are credited in and keeps real roles, best known first', async () => {
    const asked = stubTmdb({ 'movie/34544/credits': { cast: [{ id: 1, name: 'Liam Neeson' }, { id: 10860, name: 'Jessica Biel' }] }, 'person/10860/combined_credits': credits });
    const titles = await new TmdbProvider('key').getPersonTitles('Jessica Biel', { providerId: '34544', mediaType: 'movie' });
    expect(titles.map(({ title, mediaType, role }) => [title, mediaType, role])).toEqual([['Film 11', 'movie', 'Sophie'], ['The Sinner', 'tv', 'Cora'], ['Film 10', 'movie', 'Abby']]);
    expect(asked.some((url) => url.pathname.includes('search'))).toBe(false);
  });

  it('searches by exact name when no title settles who it is', async () => {
    stubTmdb({ 'search/person': { results: [{ id: 5, name: 'Jessica Bielski' }, { id: 10860, name: 'jessica biel' }] }, 'person/10860/combined_credits': credits });
    expect(await new TmdbProvider('key').getPersonTitles('Jessica Biel')).toHaveLength(3);
    stubTmdb({ 'search/person': { results: [{ id: 5, name: 'Jessica Bielski' }] } });
    expect(await new TmdbProvider('key').getPersonTitles('Jessica Biel')).toEqual([]);
  });
});
