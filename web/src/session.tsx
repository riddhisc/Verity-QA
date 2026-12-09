import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { getJson, type Session } from './lib';

const Ctx = createContext<Session>({ passwordProtected: false, user: '', role: 'owner' });
export const useSession = () => useContext(Ctx);

/** Loads who is signed in once, and shows the page only when that is known. */
export function SessionProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  useEffect(() => {
    getJson<Session>('/api/session').then(setSession).catch(() => setSession({ passwordProtected: false, user: '', role: 'owner' }));
  }, []);
  return session ? <Ctx.Provider value={session}>{children}</Ctx.Provider> : null;
}
