import { expect, it } from 'vitest';
import { interpret, satisfies, type Facts } from './criteria.js';

const read = (text: string) => interpret({ text, requestId: '', scopes: ['library', 'discover'], private: false, unwatched: false });
const film: Facts = {
  kind: 'movie', year: 1998, minutes: 120, watched: false, rating: 8.1, genres: ['Comedy', 'Mystery'],
  cast: ['Zoë Smith'], directors: ['Carrie Chu'], audio: ['hindi'], hdr: true, quality: '4k'
};

it('distinguishes inclusive, strict, and soft duration requests', () => {
  expect(satisfies(film, read('under two hours with Hindi audio').hard)).toBe(false);
  expect(satisfies(film, read('two hours or less with Hindi audio').hard)).toBe(true);
  expect(satisfies(film, read('at most 1 hour and 59 minutes').hard)).toBe(false);
  const soft = read('Prefer something under two hours');
  expect(satisfies(film, soft.hard)).toBe(true);
  expect(satisfies(film, soft.preferred)).toBe(false);
  expect(satisfies({ ...film, minutes: null }, read('under 150 mins').hard)).toBe(false);
});

it('preserves negations in genre lists, avoids hard-filtering a similarity seed and checks the full decade', () => {
  const excluded = read('Avoid horror, action and thrillers. I love mysteries.').hard;
  expect(excluded.avoidGenres).toEqual(['horror', 'action', 'thriller']);
  expect(excluded.genre).toBeUndefined();
  expect(satisfies(film, excluded)).toBe(true);
  expect(satisfies({ ...film, genres: ['Drama', 'Thriller'] }, excluded)).toBe(false);
  expect(satisfies({ ...film, genres: [] }, excluded)).toBe(false);
  expect(read('Like an action movie but funnier').hard.genre).toBeUndefined();
  expect(read('a comedy film from the 1990s').hard).toMatchObject({ kind: 'movie', minYear: 1990, maxYear: 1999 });
  expect(read('watch with my family').hard.genre).toBeUndefined();
});

it('enforces one precise set of facts and never substitutes subtitles for the audio', () => {
  const rule = read('an unwatched 4K HDR mystery movie with Hindi audio rated at least 8').hard;
  expect(rule).toMatchObject({ genre: 'mystery', quality: '4k', audio: 'hindi', hdr: true, unwatched: true, minRating: 8 });
  expect(satisfies(film, { ...rule, actor: 'Zoe Smith', director: 'Carrie Chu' })).toBe(true);
  for (const patch of [{ audio: undefined }, { audio: ['english'] }, { hdr: undefined }, { quality: '1080p' },
    { watched: true }, { rating: null }, { rating: 7.9 }, { genres: ['Drama'] }]) {
    expect(satisfies({ ...film, ...patch }, rule)).toBe(false);
  }
  expect(read('English subtitles').hard.audio).toBeUndefined();
  expect(read('What is in my library?').hard.libraryOnly).toBe(true);
});

it('checks explicit credits, ratings and genres locally without promoting soft preferences', () => {
  const { hard, preferred } = read('Looking for comedy starring Zoe Smith and directed by Carrie Chu, preferably under 90 minutes');
  expect(hard).toMatchObject({ actor: 'zoe smith', director: 'carrie chu', genre: 'comedy' });
  expect(satisfies(film, hard)).toBe(true);
  expect(satisfies(film, preferred)).toBe(false);
  expect(satisfies({ ...film, cast: [] }, hard)).toBe(false);
  expect(satisfies({ ...film, directors: [] }, hard)).toBe(false);
  expect(satisfies(film, read('rated above 8.1').hard)).toBe(false);
  expect(read('starring Zoe Smith or Carrie Chu').hard.actor).toBeUndefined();
  expect(read('not directed by Carrie Chu').hard.director).toBeUndefined();
});
