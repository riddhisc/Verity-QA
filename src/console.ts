import { globMatch } from './safety.ts';
import { redact } from './redact.ts';
import type { ConsoleDuring, ConsoleEntry, ConsoleLevel, ConsolePolicy, PageResult } from './types.ts';

export const MAX_CONSOLE_ENTRIES = 100;
export const MAX_TEXT = 2000;
export const MAX_STACK = 4000;

export interface RawConsole {
  level: ConsoleLevel; text: string; source?: string; line?: number; column?: number; stack?: string;
  atMs: number; during: ConsoleDuring; control?: string;
}

export const consoleKey = (e: Pick<ConsoleEntry, 'level' | 'text' | 'source' | 'line'>) =>
  `${e.level}\u0000${e.text}\u0000${e.source ?? ''}\u0000${e.line ?? ''}`;

/** Old saved runs have no console list. */
export const consoleOf = (r: { console?: ConsoleEntry[] }): ConsoleEntry[] => r.console ?? [];

/** True when an ignore pattern is found anywhere in the message text or its source. Case does not matter; * is a wildcard. */
export function isConsoleIgnored(e: { text: string; source?: string }, patterns: string[] = []): boolean {
  const text = e.text.toLowerCase(), source = (e.source ?? '').toLowerCase();
  return patterns.some(p => {
    const rule = '*' + p.toLowerCase().replace(/\*+/g, '*') + '*';
    return globMatch(rule, text) || (source !== '' && globMatch(rule, source));
  });
}

const indexes = new WeakMap<PageResult, Map<string, ConsoleEntry>>();

/** Adds a message to a page. Identical messages are merged. Returns the stored entry, or undefined when the page is full. */
export function recordConsole(r: PageResult, raw: RawConsole, ignore: string[] = []): ConsoleEntry | undefined {
  // The page is opened again for every control, so a message that repeats while nothing is being tested is the same load again.
  r.console ??= [];
  let index = indexes.get(r);
  if (!index) { index = new Map(r.console.map(e => [consoleKey(e), e])); indexes.set(r, index); }
  const text = redact(raw.text).slice(0, MAX_TEXT);
  const source = raw.source ? redact(raw.source).slice(0, 500) : undefined;
  const key = consoleKey({ level: raw.level, text, source, line: raw.line });
  const known = index.get(key);
  if (known) { if (raw.during !== 'idle') known.count++; return known; }
  if (r.console.length >= MAX_CONSOLE_ENTRIES) { if (raw.during !== 'idle') r.consoleDropped = (r.consoleDropped ?? 0) + 1; return undefined; }
  const entry: ConsoleEntry = { level: raw.level, text, atMs: Math.max(0, Math.round(raw.atMs)), during: raw.during, count: 1 };
  if (source) entry.source = source;
  if (raw.line !== undefined) entry.line = raw.line;
  if (raw.column !== undefined) entry.column = raw.column;
  if (raw.stack) entry.stack = redact(raw.stack).slice(0, MAX_STACK);
  if (raw.control) entry.control = raw.control.slice(0, 200);
  if (isConsoleIgnored(entry, ignore)) entry.ignored = true;
  index.set(key, entry);
  r.console.push(entry);
  return entry;
}

const SERIOUS: ConsoleLevel[] = ['error', 'exception', 'rejection', 'violation'];
const CRASH: ConsoleLevel[] = ['exception', 'rejection'];

/**
 * What the console says about a page, under a policy.
 * 'report' keeps the original rules: only what happened while the page loaded counts, crashes fail the page and errors warn.
 * The 'fail-' policies look at everything, including what happened while controls were tested.
 */
export function consoleVerdict(policy: ConsolePolicy, entries: ConsoleEntry[], dryRunBlocked = false): 'failed' | 'warning' | 'ok' {
  if (policy === 'off') return 'ok';
  const live = entries.filter(e => !e.ignored);
  if (policy === 'report') {
    const load = live.filter(e => e.during === 'load');
    if (load.some(e => CRASH.includes(e.level))) return dryRunBlocked ? 'warning' : 'failed';
    return load.some(e => e.level === 'error') ? 'warning' : 'ok';
  }
  return failingConsole(policy, entries).length ? 'failed' : 'ok';
}

/** The entries that make a page fail under a 'fail-' policy. Ignored ones never do. */
export function failingConsole(policy: ConsolePolicy, entries: ConsoleEntry[]): ConsoleEntry[] {
  if (policy !== 'fail-errors' && policy !== 'fail-all') return [];
  return entries.filter(e => !e.ignored && (policy === 'fail-all' || SERIOUS.includes(e.level)));
}

/** One line of text for an entry, such as "error: Something broke (/app.js:3)". */
export const describeConsole = (e: ConsoleEntry) =>
  `console ${e.level}: ${e.text}${e.source ? ` (${e.source}${e.line ? ':' + e.line : ''})` : ''}${e.count > 1 ? ` x${e.count}` : ''}`;

/** Sums messages by level. Ignored ones are counted apart. */
export function consoleTotals(results: { console?: ConsoleEntry[]; consoleDropped?: number }[]) {
  const byLevel: Record<ConsoleLevel, number> = { error: 0, warning: 0, exception: 0, rejection: 0, violation: 0, issue: 0 };
  let ignored = 0, dropped = 0, pages = 0;
  for (const r of results) {
    const live = consoleOf(r).filter(e => !e.ignored);
    if (live.length) pages++;
    for (const e of consoleOf(r)) { if (e.ignored) ignored += e.count; else byLevel[e.level] += e.count; }
    dropped += r.consoleDropped ?? 0;
  }
  return { byLevel, ignored, dropped, pagesAffected: pages, total: Object.values(byLevel).reduce((a, b) => a + b, 0) };
}

export interface ConsoleGroup {
  level: ConsoleLevel; text: string; source?: string; line?: number;
  count: number; pages: string[]; control?: string; stack?: string; ignored: boolean; atMs: number;
}

/** Groups the same message across pages, most serious first. */
export function groupConsole(results: { url: string; console?: ConsoleEntry[] }[]): ConsoleGroup[] {
  const map = new Map<string, ConsoleGroup>();
  for (const r of results) for (const e of consoleOf(r)) {
    const key = consoleKey(e) + (e.ignored ? '\u0000i' : '');
    const g = map.get(key) ?? { level: e.level, text: e.text, source: e.source, line: e.line, count: 0, pages: [], control: undefined, stack: undefined, ignored: !!e.ignored, atMs: e.atMs };
    g.count += e.count;
    if (!g.pages.includes(r.url)) g.pages.push(r.url);
    g.control ??= e.control;
    g.stack ??= e.stack;
    map.set(key, g);
  }
  const rank: Record<ConsoleLevel, number> = { exception: 0, rejection: 1, error: 2, violation: 3, issue: 4, warning: 5 };
  return [...map.values()].sort((a, b) => rank[a.level] - rank[b.level] || b.count - a.count);
}

/** The one-line summary, such as "3 console errors and 1 script crash on 2 pages". Empty when there is nothing. */
export function consoleSentence(results: { console?: ConsoleEntry[]; consoleDropped?: number }[]): string {
  const t = consoleTotals(results);
  const parts: string[] = [];
  const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`;
  if (t.byLevel.error) parts.push(plural(t.byLevel.error, 'console error'));
  const crashes = t.byLevel.exception + t.byLevel.rejection;
  if (crashes) parts.push(plural(crashes, 'script crash', 'script crashes'));
  if (t.byLevel.warning) parts.push(plural(t.byLevel.warning, 'console warning'));
  const other = t.byLevel.violation + t.byLevel.issue;
  if (other) parts.push(plural(other, 'browser warning'));
  if (!parts.length) return '';
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0];
  return `${list} on ${plural(t.pagesAffected, 'page')}`;
}
