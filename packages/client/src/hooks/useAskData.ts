import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  askHistoryDetailSchema, askHistorySchema, askMemorySchema, askPreferencesSchema, askProviderInfoSchema,
  askSettingsResponseSchema, askStatusSchema, type AskFeedback, type AskMemoryUpdate, type AskPreferences,
  type AskProviderId, type AskSettings,
} from '@ottlib/shared/ask';
import { useAskViewer } from '../ask/context';
import { messageFor } from '../ask/reducer';
import { api, ApiError } from './apiClient';

interface Decoder<T> { parse(value: unknown): T }

function useRead<T>(path: string, schema: Decoder<T>, enabled = true) {
  const { session } = useAskViewer();
  const client = useQueryClient();
  return useQuery({
    queryKey: ['ask', session.key, path], enabled, retry: false, gcTime: 0,
    refetchOnReconnect: 'always', staleTime: 10_000, networkMode: 'always',
    queryFn: async ({ signal }) => {
      if (!session.current()) throw new Error('Profile changed');
      const result = await api('/api/ask/' + path, { cache: 'no-store', signal }, session.token).catch(error => {
        if (error instanceof ApiError && error.status === 403 && session.current()) {
          void client.invalidateQueries({ queryKey: ['capabilities'] });
        }
        throw error;
      });
      if (!session.current()) throw new Error('Profile changed');
      return schema.parse(result);
    },
  });
}

/** Never enqueue a personal edit for a future viewer, or retain the payload in a long-lived cache. */
function useAction<Input, Result = void>(
  describe: (input: Input) => { method: string; path: string; body?: unknown },
  schema?: Decoder<Result>, refresh: string[] = [],
) {
  const { session } = useAskViewer();
  const client = useQueryClient();
  return useMutation({
    networkMode: 'always', retry: false, gcTime: 0,
    mutationFn: async (input: Input) => {
      if (!session.current()) throw new Error('Profile changed');
      const { path, method, body } = describe(input);
      const result = await api('/api/ask/' + path, { method, body: JSON.stringify(body), cache: 'no-store' }, session.token);
      if (!session.current()) throw new Error('Profile changed');
      return schema?.parse(result) as Result;
    },
    onSuccess: (result, input) => {
      if (!session.current()) return;
      if (refresh.includes('settings')) void client.invalidateQueries({ queryKey: ['capabilities'] });
      for (const key of refresh) {
        const queryKey = ['ask', session.key, key];
        if (result !== undefined && key === describe(input).path) client.setQueryData(queryKey, result);
        else void client.invalidateQueries({ queryKey });
      }
    },
    onError: error => {
      if (error instanceof ApiError && error.status === 403 && session.current()) {
        void client.invalidateQueries({ queryKey: ['capabilities'] });
      }
    },
  });
}

export const useAskStatus = () => useRead('status', askStatusSchema);
export const useAskHistory = () => useRead('history', askHistorySchema);
export const useAskOpen = () => useAction((id: string) => ({ method: 'GET', path: 'history/' + id }), askHistoryDetailSchema);
export const useAskForget = () => useAction((id: string | null) => ({
  method: 'DELETE', path: id ? 'history/' + id : 'history',
}), undefined, ['history', 'memory']);
export const useAskFeedback = () => useAction((body: AskFeedback) => ({ method: 'PUT', path: 'feedback', body }), undefined, ['memory']);

export const useAskPreferences = () => useRead('preferences', askPreferencesSchema);
export const useAskSavePreferences = () => useAction((body: Partial<AskPreferences>) => ({
  method: 'PATCH', path: 'preferences', body,
}), askPreferencesSchema, ['preferences', 'memory']);
export const useAskMemory = () => useRead('memory', askMemorySchema);
export const useAskSaveMemory = () => useAction((body: AskMemoryUpdate) => ({
  method: 'PUT', path: 'memory', body,
}), askMemorySchema, ['memory']);
export const useAskClear = () => useAction((section: 'memory' | 'history' | 'all') => section === 'all'
  ? { method: 'POST', path: 'reset', body: { confirm: true } }
  : { method: 'DELETE', path: section }, undefined, ['memory', 'history', 'preferences']);

export const useAskSettings = () => useRead('settings', askSettingsResponseSchema);
export const useAskSaveSettings = () => useAction((body: AskSettings) => ({
  method: 'PUT', path: 'settings', body,
}), askSettingsResponseSchema, ['settings', 'status']);
export const useAskProbe = () => useAction((provider: AskProviderId) => ({
  method: 'POST', path: 'providers/' + provider + '/probe',
}), askProviderInfoSchema);

export function askError(error: Error | null) {
  if (error instanceof ApiError) {
    if (error.code === 'INVALID_PROFILES') return 'Choose unrestricted profiles that still exist. Reload the list and try again.';
    if (error.code === 'INVALID_MODEL') return 'Choose an available model and a compatible effort, then try again.';
    if (error.code === 'MEMORY_TOO_LARGE') return 'Shorten the saved preferences to fit the 8 KiB memory limit.';
    if (error.code && (error.status === 503 || error.status === 429)) return messageFor(error.code);
    if (error.status === 409) return 'These settings have changed. Reload to review the latest version.';
    if (error.status === 403) return 'This profile does not have permission to do that.';
    if (error.status === 404 || error.status === 410) return 'This item is no longer available.';
    if (error.status === 400) return 'Some choices could not be saved. Review the options and try again.';
  }
  return 'Could not reach Ask OttLib. Check the server and try again.';
}
