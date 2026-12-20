import { findMode, type FindMode } from '@ottlib/shared';
import { useMaintenanceStatus } from './useMaintenanceStatus';
import { useSettings } from './useSettings';

/** What Find does right now: `off` (entry points hidden), `qbittorrent` (in-app search) or `hashlark` (hand-off to the server PC). */
export function useFindMode(): FindMode {
  const settings = useSettings().data;
  const canMaintain = useMaintenanceStatus().data?.canMaintain;
  const mode = settings ? findMode(settings) : 'off';
  return mode === 'hashlark' && !canMaintain ? 'off' : mode;
}
