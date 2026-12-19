import { useQuery } from '@tanstack/react-query';
import type { MaintenanceStatus } from '@ottlib/shared';
import { api } from './apiClient';

export function useMaintenanceStatus() {
  return useQuery({ queryKey: ['maintenance-status'], queryFn: () => api<MaintenanceStatus>('/api/maintenance/status') });
}
