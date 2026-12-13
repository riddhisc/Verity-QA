import type { BrowserContextOptions } from 'playwright';
/** A saved sign-in, as the browser wants it. */
export type StorageState = Exclude<BrowserContextOptions['storageState'], string | undefined>;
export type Status = 'pending' | 'testing' | 'passed' | 'warning' | 'failed' | 'skipped';
export type Verdict = 'working' | 'broken' | 'no-effect' | 'not-verified' | 'skipped';
export type Speed = 'slow' | 'normal' | 'fast';
export type ConsolePolicy = 'off' | 'report' | 'fail-errors' | 'fail-all';
export const CONSOLE_POLICIES: ConsolePolicy[] = ['off', 'report', 'fail-errors', 'fail-all'];
export type Mode = 'dry' | 'full';
export const VIEWPORTS = {
  desktop: { viewport: { width: 1280, height: 800 } },
  tablet: { viewport: { width: 820, height: 1180 }, isMobile: true, hasTouch: true },
  mobile: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
};
export type ViewportName = keyof typeof VIEWPORTS;

export interface Expectation {
  path: string; click: string;
  expect: { selector?: string; textContains?: string; increases?: boolean; visible?: boolean; urlContains?: string };
}
export interface Settings {
  url: string; maxPages: number; maxDepth: number; maxElements: number;
  ignoreSelectors: string[]; ignorePaths: string[]; expectations: Expectation[];
  /** Notes about the site, saved with the project and printed in the report. */
  description?: string;
  /** Pages that matter most: tested first, with more controls checked. */
  focusPages?: string[];
  /** What to do with console problems. Missing means 'report'. */
  consolePolicy?: ConsolePolicy;
  /** Simple text patterns (* is a wildcard) for console messages that should never fail a run. */
  consoleIgnore?: string[];
}
export interface Options extends Settings {
  speed: Speed; mode: Mode; testElements: boolean; viewport: ViewportName; storageState?: StorageState;
  /** Guest accounts: refuse any request to a private or internal address. */
  publicOnly?: boolean;
  /** A sample file to hand to any upload button or file field. */
  uploadFile?: string;
}
export type SpeedRating = 'fast' | 'ok' | 'slow' | 'very-slow' | 'critical';

export interface ResourceTiming {
  url: string;
  resourceType: string;
  /** Time from request start until the response finished */
  durationMs?: number;
  sizeBytes?: number;
  external: boolean;
}

export interface PerfReport {
  /** Wall-clock time until the browser "load" event (or until the timeout) */
  loadMs: number;
  rating: SpeedRating;
  /** Time until the server started answering (time to first byte) */
  ttfbMs?: number;
  domContentLoadedMs?: number;
  /** First contentful paint: when something first appears on screen */
  fcpMs?: number;
  /** Largest contentful paint: when the main content has appeared */
  lcpMs?: number;
  requestCount: number;
  transferBytes: number;
  slowestRequests: ResourceTiming[];
  largestResources: ResourceTiming[];
  /** Plain-language advice on how to make the page faster */
  suggestions: string[];
  timedOut?: boolean;
}

export type ConsoleLevel = 'error' | 'warning' | 'exception' | 'rejection' | 'violation' | 'issue';
export type ConsoleDuring = 'load' | 'control' | 'expectation' | 'idle';
/** One distinct message from the browser console. Identical messages are merged and counted. */
export interface ConsoleEntry {
  level: ConsoleLevel;
  text: string;
  source?: string; line?: number; column?: number;
  stack?: string;
  /** Milliseconds since the page started loading. */
  atMs: number;
  during: ConsoleDuring;
  /** The control being tested when this first happened. */
  control?: string;
  count: number;
  /** True when a "console ignore" pattern matches. Still listed, but never fails a run. */
  ignored?: boolean;
}
export interface PageResult {
  id: number; url: string; depth: number; status: Status;
  parent?: string; label?: string; httpStatus?: number; loadMs?: number; note?: string; focus?: boolean;
  consoleErrors: string[]; exceptions: string[]; failedRequests: string[]; shot?: string; perf?: PerfReport;
  /** Everything the browser console reported, merged and counted. Runs saved before this existed do not have it. */
  console: ConsoleEntry[];
  /** Messages not listed because the page already had 100 distinct ones. */
  consoleDropped?: number;
}
export interface ElementResult {
  id: number; pageId: number; url: string; kind: string; label: string; selector: string;
  verdict: Verdict; detail: string; steps: string[]; shot?: string;
  /** Survives small page changes (id, test id, name, role and label), so runs can be compared fairly. Old runs do not have it. */
  stableKey?: string;
}
export type Emit = (type: string, data: unknown) => void;
