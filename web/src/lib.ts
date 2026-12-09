import { useEffect, useRef } from 'react';

export type Json = any; // the server's replies are described in docs/DOCUMENTATION.md

export interface Limits { maxPages: number; maxDepth: number; maxElements: number; maxViewports: number; dailyRuns: number; maxMinutes: number; maxProjects: number; githubMaxRepos: number; githubDailyScans: number }
export interface Session { passwordProtected: boolean; user: string; role: 'owner' | 'guest'; limits?: Limits; windows?: boolean }

export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
export const cap = (s: string) => s[0].toUpperCase() + s.slice(1);
export const when = (iso: string) => new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
export const pathOf = (address: string) => { const u = new URL(address); return u.pathname + u.search + u.hash; };

/** Plain wording and a colour group for every result. */
export const RESULT: Record<string, [string, string]> = {
  pending: ['Waiting', ''], testing: ['Checking', 'active'], passed: ['Passed', 'ok'], warning: ['Warning', 'attention'],
  failed: ['Failed', 'problem'], skipped: ['Skipped', ''], working: ['Works', 'ok'], broken: ['Broken', 'problem'],
  'no-effect': ['No visible effect', 'attention'], 'not-verified': ['Not verified', 'attention'],
};

export async function getJson<T = Json>(path: string): Promise<T> {
  const res = await fetch(path);
  if (!res.ok) throw new Error(String(res.status));
  return res.json();
}

/** POST some JSON. Never throws: a network problem comes back as `error`. */
export async function post(path: string, data: unknown = {}): Promise<{ ok: boolean; data: Json }> {
  try {
    const res = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) });
    return { ok: res.ok, data: await res.json().catch(() => ({})) };
  } catch {
    return { ok: false, data: { error: 'Verity-QA is not responding. Check your connection and try again.' } };
  }
}

/** Listens to a server-sent event stream for as long as the component is on screen. */
export function useEvents(url: string, handlers: Record<string, (data: any) => void>) {
  const latest = useRef(handlers);
  latest.current = handlers;
  useEffect(() => {
    const source = new EventSource(url);
    for (const type of Object.keys(handlers)) {
      source.addEventListener(type, e => latest.current[type](JSON.parse((e as MessageEvent).data)));
    }
    return () => source.close();
    // The stream is opened once. Handlers are always read from the latest render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url]);
}

/** Saves a small value in this browser. Private windows can refuse, so every access is guarded. */
export const remember = {
  get(key: string): string | null { try { return localStorage.getItem(key); } catch { return null; } },
  set(key: string, value: string) { try { localStorage.setItem(key, value); } catch { /* not saved */ } },
};
