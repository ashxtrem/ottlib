import type { Movie, MovieListPage } from '@ottlib/shared';
import { expect, it } from 'vitest';
import { comparisonDetails, hiddenPageCount, nextMovieCursor } from './useMovies';

it('stops repeated cursors including cycles and accepts an unseen next page', () => {
  expect(nextMovieCursor('a', [undefined, 'a', 'b'])).toBeUndefined();
  expect(nextMovieCursor('c', [undefined, 'a', 'b'])).toBe('c');
});

it('counts only consecutive hidden pages at the end of the results', () => {
  const page = (id: number) => ({ items: [{ id }] } as MovieListPage);
  expect(hiddenPageCount([page(2), page(1), page(2), page(2), page(2)], movie => movie.id === 2)).toBe(3);
  expect(hiddenPageCount([page(2), page(1)], movie => movie.id === 2)).toBe(0);
});

it('keeps legacy comparisons readable without offering deletion', () => {
  const movies = [{ id: 7 }] as Movie[];
  expect(comparisonDetails(movies)).toEqual({ movies, deletableIds: [] });
  expect(comparisonDetails({ movies, deletableIds: [7] }).deletableIds).toEqual([7]);
  expect(comparisonDetails({ movies, deletableIds: [NaN] }).deletableIds).toEqual([]);
});
