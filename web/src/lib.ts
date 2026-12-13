import { useEffect, useRef } from 'react';

export type Json = any; // the server's replies are described in docs/DOCUMENTATION.md

export interface Limits { maxPages: number; maxDepth: number; maxElements: number; maxViewports: number; dailyRuns: number; maxMinutes: number; maxProjects: number; githubMaxRepos: number; githubDailyScans: number }
export interface Session { passwordProtected: boolean; user: string; name?: string; role: 'owner' | 'guest'; limits?: Limits; windows?: boolean }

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

// ---- Console problems. Everything here comes from the tested site, so it is only ever shown as text.
export const LEVEL_NAME: Record<string, string> = {
  error: 'Console error', warning: 'Console warning', exception: 'Script crash', rejection: 'Unhandled promise error',
  violation: 'Browser warning', issue: 'Browser issue',
};
const LEVEL_RANK: Record<string, number> = { exception: 0, rejection: 1, error: 2, violation: 3, issue: 4, warning: 5 };
/** Levels that turn the Console badge red. */
export const SERIOUS = ['error', 'exception', 'rejection'];

export interface ConsoleGroup {
  key: string; level: string; text: string; source?: string; line?: number; count: number;
  pages: string[]; control?: string; stack?: string; atMs: number; ignored: boolean;
}
/** The same message on several pages becomes one group. Runs saved before console capture have no list, which counts as empty. */
export function consoleGroups(records: Json[]): ConsoleGroup[] {
  const map = new Map<string, ConsoleGroup>();
  for (const r of records) for (const e of r.console ?? []) {
    const key = [e.level, e.text, e.source ?? '', e.line ?? '', e.ignored ? 'i' : ''].join('\u0000');
    const g: ConsoleGroup = map.get(key) ?? { key, level: e.level, text: e.text, source: e.source, line: e.line, count: 0, pages: [], control: undefined, stack: undefined, atMs: e.atMs, ignored: !!e.ignored };
    g.count += e.count;
    const path = pathOf(r.url);
    if (!g.pages.includes(path)) g.pages.push(path);
    g.control ??= e.control;
    g.stack ??= e.stack;
    map.set(key, g);
  }
  return [...map.values()].sort((a, b) => LEVEL_RANK[a.level] - LEVEL_RANK[b.level] || b.count - a.count);
}
/** How many console messages count (ignored ones do not), and how many of those are serious. */
export function consoleCounts(records: Json[]) {
  let total = 0, serious = 0;
  for (const g of consoleGroups(records)) if (!g.ignored) { total += g.count; if (SERIOUS.includes(g.level)) serious += g.count; }
  return { total, serious };
}
/** "3 console errors and 1 script crash on 2 pages", or an empty string. */
export function consoleSentence(records: Json[]): string {
  const by: Record<string, number> = {};
  const pages = new Set<string>();
  for (const r of records) for (const e of r.console ?? []) if (!e.ignored) { by[e.level] = (by[e.level] ?? 0) + e.count; pages.add(r.url); }
  const parts: string[] = [];
  const add = (n: number, one: string, many = one + 's') => { if (n) parts.push(`${n} ${n === 1 ? one : many}`); };
  add(by.error ?? 0, 'console error');
  add((by.exception ?? 0) + (by.rejection ?? 0), 'script crash', 'script crashes');
  add(by.warning ?? 0, 'console warning');
  add((by.violation ?? 0) + (by.issue ?? 0), 'browser warning');
  if (!parts.length) return '';
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0];
  return `${list} on ${plural(pages.size, 'page')}`;
}
export const afterLoad = (ms: number) => ms < 1000 ? `${Math.round(ms)} ms after the page started loading` : `${(ms / 1000).toFixed(1)} s after the page started loading`;
