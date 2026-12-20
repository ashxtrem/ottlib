import { QueryClientContext } from '@tanstack/react-query';
import { refreshProgress } from '../hooks/progressRefresh';
import { useContext,useEffect, type ReactNode } from 'react';
import { useCurrentProfile } from '../hooks/useProfile';
import { BlockedProfile } from './BlockedProfile';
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
  const client=useContext(QueryClientContext);
  const current = useCurrentProfile();
  const profileId = current.data?.profile.id;
  const token = current.data?.token ?? null;
  useEffect(() => {
    if (profileId === undefined) return;
    const viewer = { origin: window.location.origin, profileId, token };
    const accepted=()=>{if(client)refreshProgress(client);};
    const retry = async () => {
      try {
        const caps=capabilitiesSchema.parse(await api('/api/capabilities',{},token));
        if(caps.profileId===profileId) await retryProgress({...viewer,scope:scopeOf(caps)},undefined,accepted);
      } catch(e) {
        if(e instanceof ApiError && e.status===404) await retryProgress(viewer,undefined,accepted);
      }
    };
    retry();
    window.addEventListener('online', retry);
    window.addEventListener('focus', retry);
    return () => {
      window.removeEventListener('online', retry);
      window.removeEventListener('focus', retry);
    };
  }, [profileId, token,client]);
  if(current.error instanceof ApiError && current.error.status===403)return <BlockedProfile selectedId={profileId}/>;
  // A server without profiles keeps the app usable.
  if(current.data===undefined && current.isError && current.error && !(current.error instanceof ApiError && current.error.status===404))
    return <button className="p-6" onClick={()=>current.refetch()}>Wake the server and retry profile verification</button>;
  if (current.data === undefined) return current.isError ? <>{children}</> : null;
  if (current.data === null) return <ProfilePicker />;
  return <>{children}</>;
}
