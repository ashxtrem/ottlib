import { useEffect, type ReactNode } from 'react';
import { useCurrentProfile } from '../hooks/useProfile';
import { ProfilePicker } from './ProfilePicker';
import { capabilitiesSchema } from '@ottlib/shared/catalog';
import { scopeOf } from '../catalog/useCatalog';
import { api, ApiError } from '../hooks/apiClient';
import { retryProgress } from '../hooks/pendingPlaybackProgress';

/**
 * Shows the profile picker instead of the app until this browser acts as a profile. Sits inside the access-PIN gate.
 * A library with one PIN-less profile answers /me with it, so the picker never shows there.
 */
export function ProfileGate({ children }: { children: ReactNode }) {
  const current = useCurrentProfile();
  const profileId = current.data?.profile.id;
  const token = current.data?.token ?? null;
  useEffect(() => {
    if (profileId === undefined) return;
    const viewer = { origin: window.location.origin, profileId, token };
    const retry = async () => {
      try {
        const caps=capabilitiesSchema.parse(await api('/api/capabilities',{},token));
        if(caps.profileId===profileId) await retryProgress({...viewer,scope:scopeOf(caps)});
      } catch(e) {
        if(e instanceof ApiError && e.status===404) await retryProgress(viewer);
      }
    };
    retry();
    window.addEventListener('online', retry);
    window.addEventListener('focus', retry);
    return () => {
      window.removeEventListener('online', retry);
      window.removeEventListener('focus', retry);
    };
  }, [profileId, token]);
  // A server without profiles (or a failed check) keeps the app usable rather than blocking it.
  if (current.data === undefined) return current.isError ? <>{children}</> : null;
  if (current.data === null) return <ProfilePicker />;
  return <>{children}</>;
}
