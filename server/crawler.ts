import { chromium, type Browser, type BrowserContext, type Page, type Request, type Response } from 'playwright';
import type {
  ConsoleIssue, ExceptionIssue, NetworkIssue, PageRecord, ResourceTiming, RunInfo, Settings,
} from '../shared/types';
import { buildPerfReport, fmtSeconds, type PerfSample } from './perf';
import { isDownloadUrl, normalizeUrl } from './url';

// ---- tuning -----------------------------------------------------------------
// Long on purpose: a page that takes over a minute must be measured and reported as unusable, not cut off early.
const NAV_TIMEOUT_MS = Number(process.env.SITETESTER_NAV_TIMEOUT_MS ?? 120_000);
const IDLE_WAIT_MS = 3_000; // best-effort wait for network idle so SPAs can render their links
const SETTLE_MS = 300;
const MAX_ISSUES = 100; // per kind, per page
const MAX_TEXT = 1_000;
const IGNORE_HTTPS_ERRORS = process.env.SITETESTER_IGNORE_HTTPS_ERRORS === '1';

// Both scripts are plain strings on purpose: tsx/esbuild can inject helpers into
// functions passed to page.evaluate(), which then fail inside the browser.

/** Records client-side navigations (history.pushState / replaceState / hashchange). */
const ROUTE_HOOK = `
(() => {
  try {
    const routes = [];
    window.__siteTesterRoutes = routes;
    try {
      new PerformanceObserver((list) => {
        const entries = list.getEntries();
        const last = entries[entries.length - 1];
        if (last) window.__siteTesterLcp = last.startTime;
      }).observe({ type: 'largest-contentful-paint', buffered: true });
    } catch (e) {}
    for (const name of ['pushState', 'replaceState']) {
      const original = history[name];
      history[name] = function (state, title, url) {
        try { if (url != null) routes.push(new URL(String(url), location.href).href); } catch (e) {}
        return original.apply(this, arguments);
      };
    }
    addEventListener('hashchange', () => routes.push(location.href));
  } catch (e) {}
})();
`;

/** Collects link candidates from the rendered DOM plus routes the app pushed to history. */
const EXTRACT_LINKS = `
(() => {
  const links = new Set();
  const downloads = new Set();
  const add = (raw, el) => {
    if (!raw) return;
    let abs;
    try { abs = new URL(raw, document.baseURI).href; } catch (e) { return; }
    if (el && el.hasAttribute('download')) downloads.add(abs); else links.add(abs);
  };
  document.querySelectorAll('a[href], area[href]').forEach((el) => add(el.getAttribute('href'), el));
  document.querySelectorAll('[data-href], [data-route], [data-to], [routerlink]').forEach((el) =>
    add(el.getAttribute('data-href') || el.getAttribute('data-route') ||
        el.getAttribute('data-to') || el.getAttribute('routerlink'), null));
  (window.__siteTesterRoutes || []).forEach((r) => add(r, null));
  return { links: Array.from(links), downloads: Array.from(downloads) };
})()
`;

/** Reads navigation timing and paint metrics after the page has settled. */
const PERF_SCRIPT = `
(() => {
  const nav = performance.getEntriesByType('navigation')[0];
  const fcp = performance.getEntriesByName('first-contentful-paint')[0];
  return {
    ttfb: nav ? nav.responseStart : null,
    dcl: nav ? nav.domContentLoadedEventEnd : null,
    fcp: fcp ? fcp.startTime : null,
    lcp: window.__siteTesterLcp != null ? window.__siteTesterLcp : null,
  };
})()
`;

interface ExtractResult {
  links: string[];
  downloads: string[];
}

export interface CrawlEvents {
  onPage(page: PageRecord): void;
  onRemoved(id: number): void;
  onRun(run: RunInfo): void;
}

const clip = (s: string) => (s.length > MAX_TEXT ? `${s.slice(0, MAX_TEXT)}…` : s);
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export class Crawl {
  readonly pages = new Map<number, PageRecord>();
  readonly run: RunInfo;

  private readonly origin: string;
  private readonly seen = new Set<string>();
  private readonly queue: PageRecord[] = [];
  private nextId = 1;
  private stopRequested = false;
  private finished = false;
  private browser?: Browser;
  private activeContext?: BrowserContext;
  private duplicates = 0;
  private readonly skipped = {
    external: new Set<string>(),
    download: new Set<string>(),
    depth: new Set<string>(),
    limit: new Set<string>(),
  };

  constructor(
    private readonly startUrl: string,
    private readonly settings: Settings,
    private readonly events: CrawlEvents,
  ) {
    this.origin = new URL(startUrl).origin;
    this.run = { status: 'running', startUrl, settings, startedAt: Date.now(), skipped: this.skipStats() };
  }

  /** Runs the whole crawl. Never rejects: failures end up in run.status / run.error. */
  async start(): Promise<void> {
    this.emitRun();
    try {
      this.browser = await chromium.launch({ headless: true });
      this.enqueue(this.startUrl, 0);
      while (!this.stopRequested) {
        const next = this.queue.shift();
        if (!next) break;
        await this.testPage(next);
      }
      this.run.status = this.stopRequested ? 'stopped' : 'finished';
    } catch (err) {
      if (this.stopRequested) {
        this.run.status = 'stopped';
      } else {
        this.run.status = 'error';
        const msg = errText(err);
        this.run.error = /executable doesn't exist|browserType\.launch/i.test(msg)
          ? 'Chromium is not installed for Playwright. Run: npx playwright install chromium'
          : msg.split('\n')[0];
      }
    } finally {
      await this.browser?.close().catch(() => {});
      this.finished = true;
      this.run.finishedAt = Date.now();
      this.emitRun();
    }
  }

  async stop(): Promise<void> {
    if (this.stopRequested || this.finished) return;
    this.stopRequested = true;
    this.run.status = 'stopping';
    this.emitRun();
    await this.activeContext?.close().catch(() => {});
    await this.browser?.close().catch(() => {});
  }

  // ---- queue ----------------------------------------------------------------

  private enqueue(url: string, depth: number, foundOn?: string): void {
    this.seen.add(url);
    const rec: PageRecord = {
      id: this.nextId++, url, depth, foundOn, status: 'pending',
      consoleErrors: [], exceptions: [], failedRequests: [], reasons: [],
    };
    this.pages.set(rec.id, rec);
    this.queue.push(rec);
    this.events.onPage(rec);
  }

  private sameOrigin(url: string): boolean {
    try { return new URL(url).origin === this.origin; } catch { return false; }
  }

  private discover(from: PageRecord, found: ExtractResult): void {
    for (const raw of found.downloads) {
      const n = normalizeUrl(raw);
      if (n) this.skipped.download.add(n);
    }
    for (const raw of found.links) {
      const n = normalizeUrl(raw);
      if (!n) continue; // mailto:, tel:, javascript:, ...
      if (!this.sameOrigin(n)) { this.skipped.external.add(n); continue; }
      if (isDownloadUrl(n)) { this.skipped.download.add(n); continue; }
      if (this.seen.has(n)) { this.duplicates++; continue; }
      const depth = from.depth + 1;
      if (depth > this.settings.maxDepth) { this.skipped.depth.add(n); continue; }
      if (this.pages.size >= this.settings.maxPages) { this.skipped.limit.add(n); continue; }
      this.enqueue(n, depth, from.url);
    }
    this.emitRun();
  }

  // ---- testing one page -------------------------------------------------------

  private async testPage(rec: PageRecord): Promise<void> {
    rec.status = 'testing';
    this.events.onPage(rec);

    // A fresh context per page keeps cache/cookies from leaking between measurements.
    const context = await this.browser!.newContext({
      acceptDownloads: false,
      ignoreHTTPSErrors: IGNORE_HTTPS_ERRORS,
      serviceWorkers: 'block',
      viewport: { width: 1280, height: 800 },
    });
    this.activeContext = context;

    try {
      await context.addInitScript(ROUTE_HOOK);
      const page = await context.newPage();

      let collecting = true;
      let downloadStarted = false;
      const consoleErrors: ConsoleIssue[] = [];
      const exceptions: ExceptionIssue[] = [];
      const failedRequests: NetworkIssue[] = [];

      const isMainNavigation = (req: Request): boolean => {
        try { return req.isNavigationRequest() && req.frame() === page.mainFrame(); } catch { return false; }
      };
      const addNetwork = (req: Request, extra: Pick<NetworkIssue, 'status' | 'error'>) => {
        if (failedRequests.length >= MAX_ISSUES) return;
        failedRequests.push({
          url: clip(req.url()), method: req.method(), resourceType: req.resourceType(),
          external: !this.sameOrigin(req.url()), ...extra,
        });
      };

      const finished: ResourceTiming[] = [];
      const sizeJobs: Promise<void>[] = [];

      page.on('download', () => { downloadStarted = true; });
      page.on('requestfinished', (req) => {
        if (!collecting || finished.length >= 2000 || !/^https?:/.test(req.url())) return;
        const timing = req.timing();
        const entry: ResourceTiming = {
          url: clip(req.url()), resourceType: req.resourceType(), external: !this.sameOrigin(req.url()),
          durationMs: timing.responseEnd >= 0 ? Math.round(timing.responseEnd) : undefined,
        };
        finished.push(entry);
        sizeJobs.push(
          req.sizes().then((s) => { entry.sizeBytes = s.responseBodySize + s.responseHeadersSize; }, () => {}),
        );
      });
      page.on('console', (msg) => {
        if (!collecting || msg.type() !== 'error' || consoleErrors.length >= MAX_ISSUES) return;
        const text = msg.text();
        // Chromium logs one of these per failed/4xx/5xx resource; they are reported as failed requests instead.
        if (text.startsWith('Failed to load resource')) return;
        const loc = msg.location();
        consoleErrors.push({
          text: clip(text),
          source: loc.url ? `${loc.url}:${loc.lineNumber + 1}:${loc.columnNumber + 1}` : undefined,
        });
      });
      page.on('pageerror', (err) => {
        if (!collecting || exceptions.length >= MAX_ISSUES) return;
        exceptions.push({ message: clip(err.message), stack: err.stack ? clip(err.stack) : undefined });
      });
      page.on('requestfailed', (req) => {
        if (!collecting || isMainNavigation(req)) return;
        const error = req.failure()?.errorText ?? 'Request failed';
        if (error === 'net::ERR_ABORTED') return; // cancelled by the page itself, not a failure
        addNetwork(req, { error });
      });
      page.on('response', (res: Response) => {
        if (!collecting || res.status() < 400 || isMainNavigation(res.request())) return;
        addNetwork(res.request(), { status: res.status() });
      });

      // ---- navigate ----
      const started = performance.now();
      let response: Response | null = null;
      let navError: string | undefined;
      try {
        response = await page.goto(rec.url, { waitUntil: 'load', timeout: NAV_TIMEOUT_MS });
      } catch (err) {
        navError = errText(err);
      }
      const loadTimeMs = Math.round(performance.now() - started);
      if (this.stopRequested) return this.revert(rec);

      // Downloads: Chromium refuses to "navigate" to them.
      if (downloadStarted || (navError && /download is starting/i.test(navError))) {
        return this.discardAsFile(rec);
      }
      if (response) {
        const status = response.status();
        const headers = response.headers();
        const type = (headers['content-type'] ?? '').toLowerCase();
        const disposition = (headers['content-disposition'] ?? '').toLowerCase();
        const nonHtml = type !== '' && !type.includes('html');
        if (status < 400 && (disposition.includes('attachment') || nonHtml)) return this.discardAsFile(rec);
        rec.httpStatus = status;
      }

      // ---- let the SPA render, then read the final URL and links ----
      let found: ExtractResult = { links: [], downloads: [] };
      let leftOrigin: string | undefined;
      if (!navError) {
        await page.waitForLoadState('networkidle', { timeout: IDLE_WAIT_MS }).catch(() => {});
        await page.waitForTimeout(SETTLE_MS);
        if (this.stopRequested) return this.revert(rec);

        const finalUrl = normalizeUrl(page.url());
        if (finalUrl && finalUrl !== rec.url) {
          rec.finalUrl = finalUrl;
          this.seen.add(finalUrl); // already tested under this URL
        }
        if (finalUrl && !this.sameOrigin(finalUrl)) leftOrigin = finalUrl;
        else found = await this.collectLinks(page);
        if (this.stopRequested) return this.revert(rec);
      }
      let sample: PerfSample | undefined;
      if (!navError) {
        try { sample = (await page.evaluate(PERF_SCRIPT)) as PerfSample; } catch { /* page navigated away */ }
      }
      await Promise.all(sizeJobs);
      collecting = false;

      const timedOut = !!navError && /timeout/i.test(navError);
      rec.perf = buildPerfReport({ loadMs: loadTimeMs, timedOut, sample, resources: finished, failedCount: failedRequests.length });
      rec.loadTimeMs = loadTimeMs;
      rec.consoleErrors = consoleErrors;
      rec.exceptions = exceptions;
      rec.failedRequests = failedRequests;
      rec.navigationError = !navError ? undefined
        : timedOut ? `Page did not finish loading within ${Math.round(NAV_TIMEOUT_MS / 1000)} s`
        : clip(navError.split('\n')[0]);
      rec.testedAt = Date.now();
      this.classify(rec, leftOrigin);
      this.events.onPage(rec);
      this.discover(rec, found);
    } catch (err) {
      if (this.stopRequested) return this.revert(rec);
      rec.navigationError = clip(errText(err).split('\n')[0]);
      rec.reasons = [`Test crashed: ${rec.navigationError}`];
      rec.status = 'failed';
      this.events.onPage(rec);
    } finally {
      await context.close().catch(() => {});
      if (this.activeContext === context) this.activeContext = undefined;
    }
  }

  private async collectLinks(page: Page): Promise<ExtractResult> {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        return (await page.evaluate(EXTRACT_LINKS)) as ExtractResult;
      } catch {
        // The page navigated while we were reading it (client-side redirect); wait and retry once.
        await page.waitForLoadState('load', { timeout: 5_000 }).catch(() => {});
      }
    }
    return { links: [], downloads: [] };
  }

  private classify(rec: PageRecord, leftOrigin?: string): void {
    const failed: string[] = [];
    const warnings: string[] = [];
    const n = (count: number, noun: string) => `${count} ${noun}${count === 1 ? '' : 's'}`;

    if (rec.navigationError) failed.push(`Navigation failed: ${rec.navigationError}`);
    if (rec.httpStatus !== undefined && rec.httpStatus >= 400) failed.push(`HTTP ${rec.httpStatus}`);
    if (rec.exceptions.length) failed.push(n(rec.exceptions.length, 'uncaught exception'));

    if (rec.consoleErrors.length) warnings.push(n(rec.consoleErrors.length, 'console error'));
    if (rec.failedRequests.length) warnings.push(n(rec.failedRequests.length, 'failed request'));
    const perf = rec.perf;
    if (perf) {
      const took = fmtSeconds(perf.loadMs);
      if (perf.rating === 'critical' && !rec.navigationError) failed.push(`Unusably slow: ${took} to load (over 1 minute)`);
      else if (perf.rating === 'very-slow') warnings.push(`Very slow: ${took} to load`);
      else if (perf.rating === 'slow') warnings.push(`Slow: ${took} to load`);
    }
    if (leftOrigin) warnings.push(`Ended on another origin: ${leftOrigin}`);

    rec.reasons = [...failed, ...warnings];
    rec.status = failed.length ? 'failed' : warnings.length ? 'warning' : 'passed';
  }

  private revert(rec: PageRecord): void {
    rec.status = 'pending';
    rec.httpStatus = undefined;
    rec.loadTimeMs = undefined;
    rec.perf = undefined;
    rec.finalUrl = undefined;
    rec.consoleErrors = [];
    rec.exceptions = [];
    rec.failedRequests = [];
    rec.reasons = [];
    this.events.onPage(rec);
  }

  private discardAsFile(rec: PageRecord): void {
    this.skipped.download.add(rec.url);
    this.pages.delete(rec.id);
    this.events.onRemoved(rec.id);
    this.emitRun();
  }

  private skipStats() {
    return {
      duplicate: this.duplicates,
      external: this.skipped.external.size,
      download: this.skipped.download.size,
      depth: this.skipped.depth.size,
      limit: this.skipped.limit.size,
    };
  }

  private emitRun(): void {
    this.run.skipped = this.skipStats();
    this.events.onRun({ ...this.run });
  }
}
