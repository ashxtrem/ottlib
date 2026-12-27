import { useEffect, useMemo, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useLocation } from 'react-router-dom';
import { useCapabilities } from '../catalog/useCatalog';
import { useCurrentProfile } from '../hooks/useProfile';
import { unauthorizedEvent } from '../hooks/apiClient';
import { profileRequiredEvent, subscribeProfileToken } from '../hooks/profileSession';
import { AskContext } from './context';
import { AskSession } from './session';
import { onAskViewerChange } from './viewerChange';

const childPath = /^\/(movie|series|titles|suggested|watch)(\/|$)/;

export function AskProvider({ children }: { children: ReactNode }) {
  const client = useQueryClient();
  const { scope, caps, owner, catalog } = useCapabilities();
  const profile = useCurrentProfile().data;
  const { pathname } = useLocation();
  const token = profile?.token ?? null;
  const permitted = !!profile && !!scope && !caps?.features.restricted;
  const canAsk = permitted && caps?.features.ask === 1;
  const admin = permitted && !!owner && caps?.features.askAdmin === 1;
  const session = useMemo(() => {
    if (!canAsk && !admin) return null;
    return new AskSession(token, () => {
      void client.invalidateQueries({ queryKey: ['ask'] });
      void client.invalidateQueries({ queryKey: ['capabilities'] });
    });
  }, [client, scope, token, canAsk, admin]);

  useEffect(() => {
    if (!session) return;
    const dispose = session.mount();
    const unbind = onAskViewerChange(session.clear);
    const unsubscribe = subscribeProfileToken(() => { if (!session.current()) void session.clear(); });
    window.addEventListener('pagehide', session.clear);
    window.addEventListener(unauthorizedEvent, session.clear);
    window.addEventListener(profileRequiredEvent, session.clear);
    return () => {
      dispose();
      unbind();
      unsubscribe();
      window.removeEventListener('pagehide', session.clear);
      window.removeEventListener(unauthorizedEvent, session.clear);
      window.removeEventListener(profileRequiredEvent, session.clear);
      client.removeQueries({ queryKey: ['ask', session.key] });
    };
  }, [session, client]);

  useEffect(() => {
    if (!session || pathname === '/ask' || (session.anchor && childPath.test(pathname))) return;
    session.anchor = undefined;
    if (session.getSnapshot().private) void session.clear();
    else void session.stop();
  }, [session, pathname]);

  const value = session && profile ? { session, profileName: profile.profile.name, canAsk, admin, grouped: catalog } : null;
  return <AskContext.Provider value={value}>{children}</AskContext.Provider>;
}
