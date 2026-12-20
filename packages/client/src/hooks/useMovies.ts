import type { NextDecision, QueueIntent } from '@ottlib/shared/catalog';
import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient, type InfiniteData } from '@tanstack/react-query';
import type { DeleteCopyResponse, DuplicateComparison, ManualMatchCandidate, RelinkCandidate, MatchCandidate, Movie, MovieFilterOptions, MovieListPage, Recommendation } from '@ottlib/shared';
import { api } from './apiClient';
import { useToast } from './useToast';

export interface MovieFilters { search?: string; watched?: boolean; availability?: 'available' | 'unavailable'; mediaType?: 'movie' | 'tv'; sort?: string; genre?: string; collection?: string; actor?: string; quality?: string; audioLanguage?: string; minRating?: number; needsReview?: boolean }
type MovieListData = InfiniteData<MovieListPage, string | undefined>;

function movieParams(filters: MovieFilters, cursor?: string): URLSearchParams {
  const params = new URLSearchParams(); if (filters.search) params.set('search', filters.search); if (filters.watched !== undefined) params.set('watched', String(filters.watched)); if (filters.availability) params.set('availability', filters.availability); if (filters.mediaType) params.set('mediaType', filters.mediaType); if (filters.sort) params.set('sort', filters.sort); if (filters.genre) params.set('genre', filters.genre); if (filters.collection) params.set('collection', filters.collection); if (filters.actor) params.set('actor', filters.actor); if (filters.quality) params.set('quality', filters.quality); if (filters.audioLanguage) params.set('audioLanguage', filters.audioLanguage); if (filters.minRating !== undefined) params.set('minRating', String(filters.minRating)); if (filters.needsReview) params.set('needsReview', 'true'); if (cursor) params.set('cursor', cursor);
  return params;
}

export function nextMovieCursor(next: string | null | undefined, cursors: (string | undefined)[]) {
  return next && !cursors.includes(next) ? next : undefined;
}

export function hiddenPageCount(pages: MovieListPage[], hidden: (movie: MovieListPage['items'][number]) => boolean) {
  let count = 0;
  for (let i = pages.length - 1; i >= 0 && pages[i].items.every(hidden); --i) count++;
  return count;
}

export function useMovies(filters: MovieFilters = {}) {
  const query = useInfiniteQuery({
    queryKey: ['movies', filters], initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) => {
      const params = movieParams(filters, pageParam);
      return api<MovieListPage>('/api/movies' + (params.size ? '?' + params : ''), { signal });
    },
    getNextPageParam: (page, _pages, _cursor, cursors) => nextMovieCursor(page.nextCursor, cursors),
    retry: false,
    refetchOnWindowFocus: query => query.state.status !== 'error',
    refetchOnReconnect: query => query.state.status !== 'error',
    refetchOnMount: query => query.state.status !== 'error',
    placeholderData: keepPreviousData
  });
  const data = query.data && { items: query.data.pages.flatMap((page) => page.items), total: query.data.pages[0]?.total ?? 0 };
  return { ...query, data, pages: query.data?.pages ?? [] };
}
export function useLibraryTitleCount() { return useQuery({ queryKey: ['library-title-count'], queryFn: async () => (await api<MovieListPage>('/api/movies?limit=1')).total }); }
export function useUnavailableMovieCount() { return useQuery({ queryKey: ['unavailable-movie-count'], queryFn: async () => (await api<MovieListPage>('/api/movies?availability=unavailable&limit=1')).total }); }
export function useSuggestedMovieCount() { return useQuery({ queryKey: ['suggested-movie-count'], queryFn: async () => (await api<MovieListPage>('/api/movies?needsReview=true&limit=1')).total }); }
export function useAvailableSuggestedMovieCount() { return useQuery({ queryKey: ['suggested-movie-count', 'available'], queryFn: async () => (await api<MovieListPage>('/api/movies?availability=available&needsReview=true&limit=1')).total }); }
export function useMovieFilterOptions() { return useQuery({ queryKey: ['movie-filter-options'], queryFn: () => api<MovieFilterOptions>('/api/movies/filter-options') }); }
export function useMovie(id: string | undefined) { return useQuery({ queryKey: ['movie', id], enabled: Boolean(id), queryFn: () => api<Movie>(`/api/movies/${id}`) }); }
export function useMatchCandidates(id: string | undefined, enabled: boolean) {
  return useQuery({ queryKey: ['movie-candidates', id], enabled: Boolean(id) && enabled, queryFn: () => api<MatchCandidate[]>(`/api/movies/${id}/candidates`) });
}
export function comparisonDetails(value: DuplicateComparison | Movie[]): DuplicateComparison {
  if (Array.isArray(value)) return { movies: value, deletableIds: [] };
  if (!Array.isArray(value?.movies)) throw new Error('File comparison unavailable');
  return { movies: value.movies, deletableIds: Array.isArray(value.deletableIds) && value.deletableIds.every(Number.isSafeInteger) ? value.deletableIds : [] };
}

export function useMovieDuplicates(id: string | undefined) {
  return useQuery({ queryKey: ['movie-duplicates', id], enabled: Boolean(id), queryFn: () => api<DuplicateComparison>(`/api/movies/${id}/duplicates?comparison=details`).then(comparisonDetails) });
}
export function useRelinkCandidate(id: number, enabled: boolean) {
  return useQuery({ queryKey: ['movie-relink', id], enabled, queryFn: () => api<RelinkCandidate | null>(`/api/movies/${id}/relink`) });
}
export function useConfirmRelink(id: number) {
  const client = useQueryClient(); const { show } = useToast();
  return useMutation({
    mutationFn: (path: string) => api<Movie>(`/api/movies/${id}/relink`, { method: 'POST', body: JSON.stringify({ path, confirmed: true }) }),
    onSuccess: (movie) => {
      client.setQueryData(['movie', String(id)], movie);
      for (const key of ['catalog', 'movie-next', 'movies', 'movie-relink', 'movie-duplicates', 'home-rows', 'unavailable-movie-count', 'shelf']) {
        void client.invalidateQueries({ queryKey: [key] });
      }
      show('The moved file was relinked.', 'success');
    },
    onError: (error) => {
      void client.invalidateQueries({ queryKey: ['movie-relink', id] });
      show(error.message, 'error');
    }
  });
}
export function useMovieRecommendations(id: string | undefined) {
  return useQuery({ queryKey: ['movie-recommendations', id], enabled: Boolean(id), staleTime: 5 * 60_000, queryFn: () => api<Recommendation[]>(`/api/movies/${id}/recommendations?limit=24`) });
}
export function useNextTitle(id: string | undefined, shelfId?: number, intent?:QueueIntent) {
  return useQuery<NextDecision>({
    queryKey:['movie-next',id,shelfId,intent],enabled:Boolean(id),
    queryFn:async ({signal}):Promise<NextDecision>=>{
      const url='/api/movies/'+id+'/next';
      if(intent) return api<NextDecision>(url+'?decision=details&intent='+intent,{signal});
      const target=await api<Movie|null>(url+(shelfId?'?shelfId='+shelfId:''),{signal});
      return {intent:shelfId?'orderedShelf':'single',shelfId:shelfId ?? null,target,reason:'legacy',requiresConfirmation:true,gap:false,autoplay:false};
    }
  });
}
export function useDeleteMovieFile() {
  const client = useQueryClient(); const { show } = useToast();
  return useMutation({
    mutationFn: (id: number) => api<DeleteCopyResponse>(`/api/movies/${id}/file?comparison=details`, { method: 'DELETE', body: JSON.stringify({ confirmed: true }) }).then(result => {
      if (!Number.isSafeInteger(result?.survivorId) || result.survivorId <= 0 || result.survivorId === id) throw new Error('Could not verify the surviving copy. Refresh the library.');
      return result;
    }),
    onSuccess: () => {
      ['catalog', 'movies', 'movie', 'movie-duplicates', 'movie-recommendations', 'movie-next', 'shelf', 'shelves', 'library-title-count', 'unavailable-movie-count', 'movie-filter-options', 'home-rows'].forEach((key) => { void client.invalidateQueries({ queryKey: [key] }); });
      show('The file was deleted from disk.', 'success');
    },
    onError: (error) => {
      void client.invalidateQueries({ queryKey: ['movie-duplicates'] });
      show(error.message, 'error');
    }
  });
}
export function useMovieActions() {
  const client = useQueryClient(); const { show } = useToast();
  const refresh = (id?: number) => {
    for(const key of ['catalog','movie-next','home-rows'])void client.invalidateQueries({queryKey:[key]});
    client.invalidateQueries({ queryKey: ['movies'] }); client.invalidateQueries({ queryKey: ['movie'] }); client.invalidateQueries({ queryKey: ['movie-duplicates'] }); client.invalidateQueries({ queryKey: ['shelf'] }); client.invalidateQueries({ queryKey: ['movie-filter-options'] }); if (id !== undefined) client.invalidateQueries({ queryKey: ['movie-candidates', String(id)] }); };
  const watch = useMutation({
    mutationFn: ({ id, watched }: { id: number; watched: boolean; silent?: boolean }) => api<Movie>(`/api/movies/${id}/watch-state`, { method: 'PUT', body: JSON.stringify({ watched }) }),
    onMutate: async ({ id, watched }) => {
      await client.cancelQueries({ queryKey: ['movies'] }); await client.cancelQueries({ queryKey: ['movie'] });
      const previousMovieLists = client.getQueriesData<MovieListData>({ queryKey: ['movies'] }); const previousMovies = client.getQueriesData<Movie>({ queryKey: ['movie'] });
      client.setQueriesData<MovieListData>({ queryKey: ['movies'] }, (data) => data && ({ ...data, pages: data.pages.map((page) => ({ ...page, items: page.items.map((movie) => movie.id === id ? { ...movie, watched } : movie) })) }));
      client.setQueriesData<Movie>({ queryKey: ['movie'] }, (movie) => movie?.id === id ? { ...movie, watched } : movie);
      return { previousMovieLists, previousMovies };
    },
    onError: (error, _variables, context) => {
      context?.previousMovieLists.forEach(([key, data]) => client.setQueryData(key, data)); context?.previousMovies.forEach(([key, data]) => client.setQueryData(key, data)); show(error.message, 'error');
    },
    onSuccess: (movie, variables) => {
      for(const key of ['catalog','movie-next'])void client.invalidateQueries({queryKey:[key]});
      client.setQueriesData<Movie>({ queryKey: ['movie'] }, (current) => current?.id === movie.id ? movie : current);
      if (!variables.silent) show(variables.watched ? 'Marked as watched.' : 'Marked as unwatched.', 'success', {
        action: { label: 'Undo', onClick: () => watch.mutate({ id: movie.id, watched: !variables.watched, silent: true }) }
      });
    },
    onSettled: () => { void client.invalidateQueries({ queryKey: ['movies'], refetchType: 'active' }); void client.invalidateQueries({ queryKey: ['movie'], refetchType: 'active' }); void client.invalidateQueries({ queryKey: ['shelf'], refetchType: 'active' }); void client.invalidateQueries({ queryKey: ['home-rows'], refetchType: 'active' }); }
  });
  const rematch = useMutation({ mutationFn: ({ id, title }: { id: number; title?: string }) => api<ManualMatchCandidate[]>(`/api/movies/${id}/rematch`, { method: 'POST', body: JSON.stringify({ title }) }), onSuccess:(_,variables)=>refresh(variables.id), onError: (error) => show(error.message, 'error') });
  const acceptCandidate = useMutation({ mutationFn: ({ id, candidateId, season, episode }: { id: number; candidateId: number; season?: number; episode?: number }) => api(`/api/movies/${id}/candidates/${candidateId}/accept`, { method: 'POST', body: JSON.stringify({ season, episode }) }), onSuccess: (_data, variables) => { refresh(variables.id); show('Match accepted and saved.', 'success'); }, onError: (error) => show(error.message, 'error') });
  const acceptManualCandidate = useMutation({ mutationFn: ({ id, candidate, season, episode }: { id: number; candidate: ManualMatchCandidate; season?: number; episode?: number }) => api(`/api/movies/${id}/manual-candidates/accept`, { method: 'POST', body: JSON.stringify({ candidate: { provider: candidate.provider, providerId: candidate.providerId, mediaType: candidate.mediaType, season: candidate.season, episode: candidate.episode }, season, episode }) }), onSuccess: (_data, variables) => { refresh(variables.id); show('Match accepted and saved.', 'success'); }, onError: (error) => show(error.message, 'error') });
  const rejectCandidates = useMutation({ mutationFn: (id: number) => api(`/api/movies/${id}/candidates/reject`, { method: 'POST' }), onSuccess: (_data, id) => { refresh(id); show('Suggestions dismissed.', 'success'); }, onError: (error) => show(error.message, 'error') });
  const lookupImdb = useMutation({ mutationFn: ({ id, imdbId }: { id: number; imdbId: string }) => api(`/api/movies/${id}/candidates/from-imdb`, { method: 'POST', body: JSON.stringify({ imdbId }) }), onSuccess: (_data, variables) => { refresh(variables.id); show('Found it — review and accept below.', 'success'); }, onError: (error) => show(error.message, 'error') });
  const titleOverride = useMutation({ mutationFn: ({ id, titleOverride }: { id: number; titleOverride: string | null }) => api(`/api/movies/${id}`, { method: 'PATCH', body: JSON.stringify({ titleOverride }) }), onSuccess: () => { refresh(); show('Title override saved.', 'success'); }, onError: (error) => show(error.message, 'error') });
  return { watch, rematch, titleOverride, acceptCandidate, acceptManualCandidate, rejectCandidates, lookupImdb };
}
