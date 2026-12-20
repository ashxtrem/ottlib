import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import type { MaintenanceStatus } from '@ottlib/shared';
import { api, maintenanceDeniedEvent } from './apiClient';

const queryKey = ['maintenance-status'];

export function useMaintenanceStatus() {
  const query = useQuery({
    queryKey, retry: false, staleTime: 5000,
    refetchOnReconnect: 'always', refetchOnWindowFocus: 'always',
    queryFn: async ({ signal }) => {
      const result = await api<MaintenanceStatus>('/api/maintenance/status', { signal });
      if (typeof result?.canMaintain !== 'boolean' || typeof result.localOnly !== 'boolean') throw new Error('Maintenance status unavailable');
      return result;
    }
  });
  return { ...query, data: query.isError ? undefined : query.data };
}

export function useMaintenanceRecheck() {
  const client = useQueryClient();
  useEffect(() => {
    const recheck = () => {
      void client.cancelQueries({ queryKey });
      client.setQueryData<MaintenanceStatus>(queryKey, { localOnly: true, canMaintain: false });
      void client.invalidateQueries({ queryKey });
    };
    window.addEventListener(maintenanceDeniedEvent, recheck);
    return () => window.removeEventListener(maintenanceDeniedEvent, recheck);
  }, [client]);
}
