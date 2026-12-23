import { useQuery } from '@tanstack/react-query';
import type { TitleSuggestion, UnownedTitle } from '@ottlib/shared';
import { api } from './apiClient';

const staleTime = 5 * 60_000;

/** Titles like this one that the library does not have. */
export function useTitleSuggestions(movieId: string | number) {
  return useQuery({ queryKey: ['title-suggestions', String(movieId)], staleTime, queryFn: () => api<TitleSuggestion[]>(`/api/movies/${movieId}/suggestions`) });
}

/** What there is to read about a title the library does not have. */
export function useUnownedTitle(mediaType: string | undefined, tmdbId: string | undefined) {
  return useQuery({ queryKey: ['unowned-title', mediaType, tmdbId], enabled: Boolean(mediaType && tmdbId), staleTime, queryFn: () => api<UnownedTitle>(`/api/suggestions/${encodeURIComponent(mediaType!)}/${encodeURIComponent(tmdbId!)}`) });
}

/** What else a person credited in the library acts in; empty for a name the library does not know. */
export function usePersonSuggestions(name: string) {
  const person = name.trim();
  return useQuery({ queryKey: ['person-suggestions', person.toLowerCase()], enabled: person !== '', staleTime, queryFn: () => api<TitleSuggestion[]>(`/api/people/suggestions?name=${encodeURIComponent(person)}`) });
}
