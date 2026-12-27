import { useMutation, useQuery, useQueryClient, type Query } from '@tanstack/react-query';
import { useEffect, useSyncExternalStore } from 'react';
import type { ProfileSelectResult, ProfileSummary } from '@ottlib/shared';
import { api, ApiError } from './apiClient';
import { closeAskBeforeSwitch } from '../ask/viewerChange';
import { clearProfileToken, getProfileToken, profileRequiredEvent, setLastProfileId, setProfileToken, subscribeProfileToken } from './profileSession';

export const profileKeys = { all: ['profile'], me: ['profile', 'me'], list: ['profile', 'list'] } as const;

/** `null` means the server wants a profile picked first; the gate then shows the picker. */
export type CurrentProfile = { profile: ProfileSummary; token: string | null } | null;
const currentProfileKey = (token: string | null) => [...profileKeys.me, token] as const;

async function fetchCurrentProfile(token: string | null): Promise<CurrentProfile> {
  try {
    const result = await api<{ profile: ProfileSummary }>('/api/profiles/me', {}, token);
    return { ...result, token };
  } catch (error) {
    if (error instanceof ApiError && error.status === 409 && error.code === 'PROFILE_REQUIRED') return null;
    throw error;
  }
}

/** The profile this browser acts as. Any request answered with PROFILE_REQUIRED drops it, which shows the picker. */
export function useCurrentProfile() {
  const client = useQueryClient();
  const token = useSyncExternalStore(subscribeProfileToken, getProfileToken, () => null);
  useEffect(() => {
    // Set, not invalidate: refetching /me would answer 409 again and fire this event in a loop.
    const showPicker = () => client.setQueryData<CurrentProfile>(currentProfileKey(getProfileToken()), null);
    window.addEventListener(profileRequiredEvent, showPicker);
    return () => window.removeEventListener(profileRequiredEvent, showPicker);
  }, [client]);
  return useQuery({ queryKey: currentProfileKey(token), queryFn: () => fetchCurrentProfile(token), staleTime: Infinity, retry: 1 });
}

export function useProfiles() {
  return useQuery({ queryKey: profileKeys.list, queryFn: () => api<ProfileSummary[]>('/api/profiles') });
}

// The access-PIN status and profile data are not per profile; everything else is reloaded for the new profile.
const keptAcrossProfiles = (query: Query) => query.queryKey[0] === profileKeys.all[0] || query.queryKey[0] === 'auth-status';

export function useSelectProfile() {
  const client = useQueryClient();
  return useMutation({
    onMutate: closeAskBeforeSwitch,
    mutationFn: ({ id, pin }: { id: number; pin?: string }) => api<ProfileSelectResult>(`/api/profiles/${id}/select`, { method: 'POST', body: JSON.stringify(pin ? { pin } : {}) }),
    onSuccess: (result) => {
      const current: CurrentProfile = { profile: result.profile, token: result.token };
      client.setQueryData<CurrentProfile>(currentProfileKey(result.token), current);
      setProfileToken(result.token);
      setLastProfileId(result.profile.id);
      client.removeQueries({ predicate: (query) => !keptAcrossProfiles(query) });
      void client.invalidateQueries();
    }
  });
}

/** Ends this browser's profile session; /me then answers PROFILE_REQUIRED (picker) or the single-profile fallback. */
export function useDeselectProfile() {
  const client = useQueryClient();
  return useMutation({
    onMutate: closeAskBeforeSwitch,
    mutationFn: () => api<void>('/api/profiles/deselect', { method: 'POST' }),
    onSettled: () => {
      client.removeQueries({ predicate: query => query.queryKey[0] !== "auth-status" });
      clearProfileToken();
      window.location.replace('/');
    }
  });
}
