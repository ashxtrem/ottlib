import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import type { MovieFilterOptions, MovieListItem, MovieListPage, ShelfDetail, ShelfSummary } from '@ottlib/shared';
import { useScanStatus } from './useScanStatus';
import { useScanMovieRefresh } from './useScanMovieRefresh';
import { api } from './apiClient';
import { homeGenres } from '../utils/homeGenres';
import { toShelfPosterItems } from '../utils/shelfMovieFilters';

export interface HomeRow { key: string; title: string; items: MovieListItem[]; seeAllPath?: string }

export const homeRowsQueryKey = ['home-rows'];

export interface RowSource {
  key: string;
  title: string;
  seeAllPath?: string;
  load: (signal: AbortSignal) => Promise<MovieListItem[]>;
}

function titles(path: string) {
  return async (signal: AbortSignal) => (await api<MovieListPage>(path, { signal })).items;
}

export const coreRows: RowSource[] = [
  { key: 'continue', title: 'Continue watching', load: signal => api<MovieListItem[]>('/api/movies/continue-watching?limit=20', { signal }) },
  { key: 'recent', title: 'Recently added', seeAllPath: '/library?sort=added', load: titles('/api/movies?sort=added&limit=30') },
  { key: 'unwatched', title: 'Unwatched', seeAllPath: '/library?sort=added&watched=false', load: titles('/api/movies?sort=added&watched=false&limit=30') }
];

export function rowQuery(source: RowSource) {
  return { queryKey: [...homeRowsQueryKey, source.key], queryFn: ({ signal }: { signal: AbortSignal }) => source.load(signal), retry: false };
}

export function useHomeRow(source: RowSource, enabled: boolean) {
  return useQuery({ ...rowQuery(source), enabled });
}

export function useHomeRows() {
  const client = useQueryClient();
  useScanMovieRefresh(useScanStatus().data?.status, () => client.invalidateQueries({ queryKey: homeRowsQueryKey }));
  const core = useQueries({ queries: coreRows.map(rowQuery) });
  const shelves = useQuery({
    queryKey: [...homeRowsQueryKey, 'shelves'], retry: false,
    queryFn: ({ signal }) => api<ShelfSummary[]>('/api/shelves', { signal })
  });
  const options = useQuery({
    queryKey: [...homeRowsQueryKey, 'genres'], retry: false,
    queryFn: ({ signal }) => api<MovieFilterOptions>('/api/movies/filter-options', { signal })
  });
  const optional: RowSource[] = [
    ...(shelves.data ?? []).filter(s => s.movieCount > 0).map(({ id, name }) => ({
      key: 'shelf-' + id, title: name, seeAllPath: '/shelves/' + id,
      load: async (signal: AbortSignal) => {
        const shelf = await api<ShelfDetail>('/api/shelves/' + id, { signal });
        return toShelfPosterItems(shelf.movies.filter(movie => !movie.missing));
      }
    })),
    ...homeGenres(options.data?.genres ?? []).map(genre => ({
      key: 'genre-' + genre, title: genre, seeAllPath: '/library?' + new URLSearchParams({ genre }),
      load: titles('/api/movies?' + new URLSearchParams({ genre, sort: 'added', limit: '24' }))
    }))
  ];
  return { core, shelves, options, optional };
}


