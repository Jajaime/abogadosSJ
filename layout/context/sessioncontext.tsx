'use client';

import { createContext, useContext, type ReactNode } from 'react';
import { useSession } from '@/hooks/useSession';

const SessionContext = createContext<ReturnType<typeof useSession> | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const session = useSession();
  return <SessionContext.Provider value={session}>{children}</SessionContext.Provider>;
}

export function useAccountSession() {
  const session = useContext(SessionContext);
  if (!session) throw new Error('SessionProvider requerido');
  return session;
}
