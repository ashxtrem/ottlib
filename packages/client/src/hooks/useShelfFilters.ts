import { useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { initialShelfMovieFilters, shelfSortOptions, type ShelfMovieFilters } from '../utils/shelfMovieFilters';
import { libraryStateFromSearchParams } from './useLibraryViewState';

export function readShelfFilters(params: URLSearchParams): ShelfMovieFilters {
  const { search, genre, actor, quality, audioLanguage, minRating, watched, needsReview } = libraryStateFromSearchParams(params);
  const availability = params.get('availability');
  const sort = shelfSortOptions.find(option => option.value === params.get('sort'))?.value;
  return {
    search, genre, actor, quality, audioLanguage, minRating, watched, needsReview,
    availability: availability === 'available' || availability === 'unavailable' ? availability : undefined,
    sort: sort ?? initialShelfMovieFilters.sort
  };
}

export function shelfFilterParams(filters: ShelfMovieFilters) {
  const params = new URLSearchParams();
  for (const key of Object.keys(initialShelfMovieFilters) as (keyof ShelfMovieFilters)[]) {
    const value = filters[key];
    if (value !== undefined && value !== initialShelfMovieFilters[key]) params.set(key, String(value));
  }
  return params;
}

/** Resolve the shelf order before the grid mounts and the browse anchor restores focus. */
export function useShelfFilters() {
  const [params, setParams] = useSearchParams();
  const filters = useMemo(() => readShelfFilters(params), [params]);
  const updateFilters = (change: Partial<ShelfMovieFilters>) => setParams(shelfFilterParams({ ...filters, ...change }), { replace: true });
  return { filters, updateFilters, clearFilters: () => updateFilters(initialShelfMovieFilters) };
}
