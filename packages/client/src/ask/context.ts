import { createContext, useContext } from 'react';
import type { AskSession } from './session';

export interface AskAccess {
  session: AskSession;
  profileName: string;
  canAsk: boolean;
  admin: boolean;
  grouped: boolean;
}

export const AskContext = createContext<AskAccess | null>(null);
export const useAskAccess = () => useContext(AskContext);

export function useAskViewer() {
  const viewer = useAskAccess();
  if (!viewer) throw new Error('No active Ask profile.');
  return viewer;
}
