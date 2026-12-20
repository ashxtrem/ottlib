import { expect, it } from 'vitest';
import { getTitleOriginShelfPath } from './useBackToLibrary';
import { initialShelfMovieFilters } from '../utils/shelfMovieFilters';
import { readShelfFilters, shelfFilterParams } from './useShelfFilters';

it('reconstructs the filtered shelf from the Details return path before resolving its card', () => {
  const filters = {
    ...initialShelfMovieFilters, search: 'A & B ', genre: 'Science Fiction', watched: false,
    sort: 'year', minRating: 7.5, needsReview: true, availability: 'available' as const
  };
  const shelfSearch = '?' + shelfFilterParams(filters);
  const path = getTitleOriginShelfPath({ fromShelf: true, shelfId: 9, shelfSearch });
  expect(path).toBe('/shelves/9' + shelfSearch);
  expect(readShelfFilters(new URL(path!, 'https://example.test').searchParams)).toEqual(filters);
});

it('keeps the original shelf order and all availability when no filters are selected', () => {
  expect(shelfFilterParams(initialShelfMovieFilters).size).toBe(0);
  expect(readShelfFilters(new URLSearchParams())).toEqual(initialShelfMovieFilters);
  expect(getTitleOriginShelfPath({ fromShelf: true, shelfId: 9 })).toBe('/shelves/9');
});
