import { isPublicHost, pinPublicHost } from './netguard.ts';
import { launch as launchBrowser } from './browser.ts';
import type { Browser, Page, CDPSession } from 'playwright';
import { VIEWPORTS, type Options, type PageResult, type ElementResult, type Speed, type Emit } from './types.ts';
import { isRisky, isIgnoredPath } from './safety.ts';
import { consoleVerdict, isConsoleIgnored, recordConsole, MAX_TEXT, type RawConsole } from './console.ts';
import { redact } from './redact.ts';
import { describeIssue, issueSource } from './issues.ts';
import { testElements, testExpectations, reportUnmatchedExpectations } from './interact.ts';
import { buildPerfReport, fmtSeconds, type PerfSample } from './perf.ts';
import type { ResourceTiming } from './types.ts';

export type { PageResult, ElementResult, Speed };

// Long on purpose: a very slow page should be measured and reported, not cut off early.
export const NAV_TIMEOUT = Number(process.env.SITETESTER_NAV_TIMEOUT_MS ?? 120_000);
const IGNORE_HTTPS = process.env.SITETESTER_IGNORE_HTTPS_ERRORS === '1';

const DELAY: Record<Speed, number> = { slow: 1400, normal: 700, fast: 150 };
const FILE_EXT = /\.(zip|gz|tgz|tar|rar|7z|bz2|xz|pdf|docx?|xlsx?|pptx?|csv|odt|ods|epub|exe|msi|dmg|pkg|deb|rpm|apk|iso|bin|jar|mp3|wav|flac|ogg|mp4|mov|avi|mkv|webm|png|jpe?g|gif|svg|webp|avif|bmp|ico|woff2?|ttf|otf)$/i;

/** Addresses differing only in query order or a trailing slash count as one page. */
function sameKey(url: string): string {
  const u = new URL(url);
  u.searchParams.sort();
  if (u.pathname.length > 1) u.pathname = u.pathname.replace(/\/+$/, '');
  return u.href;
}

/** Normalises a URL so the same page is not tested twice. */
export function normalise(href: string, base: string): URL | null {
  try {
    const u = new URL(href, base);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    // Keep hash routes (#/page), drop in-page anchors (#section).
    if (!u.hash.startsWith('#/') && !u.hash.startsWith('#!')) u.hash = '';
    return u;
  } catch { return null; }
}

export class Crawler {
  results: PageResult[] = [];
  elements: ElementResult[] = [];
  /** Write requests stopped by dry run. */
  blocked: string[] = [];
  /** Collects what happens while one button or form is being tried. */
  watch?: { errors: string[]; failed: string[]; statuses: number[]; requests: number; dialogs: number; chooser?: boolean };
  paused = false;
  speed: Speed;
  private stopped = false;
  /** Links seen but not tested, for the summary at the end. */
  private notFollowed = { external: new Set<string>(), depth: new Set<string>(), limit: new Set<string>() };
  private resources: ResourceTiming[] = [];
  private sizing: Promise<void>[] = [];
  private steps = 0;
  private seen = new Set<string>();
  private browser?: Browser;
  page!: Page;
  origin = '';
  private current?: PageResult;
  /** The page whose console messages are collected. Unlike `current` it stays set after the page test ends, so late messages are not lost. */
  private consolePage?: PageResult;
  private pageStart = Date.now();
  private loading = false;
  /** Set while one control or expectation is being tried. */
  active?: { during: 'control' | 'expectation'; control: string };
  private failedUrls = new Set<string>();
  /** True when the CDP session delivers exceptions, so Playwright's pageerror does not add a second entry. */
  private cdpExceptions = false;

  constructor(readonly opts: Options, private emit: Emit) { this.speed = opts.speed; }

  get wasStopped() { return this.stopped; }
  stop() { this.stopped = true; this.browser?.close().catch(() => {}); }
  step() { if (this.paused) this.steps++; }
  resume() { this.paused = false; this.steps = 0; }

  log(message: string) { this.emit('log', message); }

  /** How many controls to test on a page. Important pages get up to three times as many. */
  elementLimit(r: PageResult) {
    if (!r.focus) return this.opts.maxElements;
    return this.opts.publicOnly ? Math.min(30, this.opts.maxElements * 2) : Math.min(200, Math.max(this.opts.maxElements * 3, 60));
  }

  /** Waits while paused. Each Step press releases exactly one action. */
  async gate() {
    while (this.paused && !this.stopped && this.steps === 0) await new Promise(r => setTimeout(r, 100));
    if (this.stopped) throw new Error('stopped');
    if (this.paused) this.steps--;
  }
  wait(factor = 1) { return this.page.waitForTimeout(DELAY[this.speed] * factor); }

  add(url: string, depth: number, parent?: string, label?: string, skip?: string, focus = false) {
    const key = sameKey(url);
    if (this.seen.has(key)) {
      if (focus) { const same = this.results.find(r => sameKey(r.url) === key); if (same) same.focus = true; }
      return;
    }
    const queued = this.results.filter(r => r.status !== 'skipped').length;
    // Important pages are always tested, even when the page limit is reached.
    if (!skip && !focus && queued >= this.opts.maxPages) { this.notFollowed.limit.add(key); return; }
    this.seen.add(key);
    const r: PageResult = { id: this.results.length, url, depth, parent, label,
      status: skip ? 'skipped' : 'pending', note: skip, focus: focus || undefined,
      consoleErrors: [], exceptions: [], failedRequests: [], console: [] };
    this.results.push(r);
    this.emit('page', r);
  }

  addElement(e: Omit<ElementResult, 'id'>) {
    const full = { ...e, id: this.elements.length };
    this.elements.push(full);
    this.emit('element', { ...full, shot: undefined });
    this.log(`${full.verdict.toUpperCase()}: ${full.kind} '${full.label}'`);
  }

  async screenshot(): Promise<string | undefined> {
    return this.page.screenshot({ type: 'jpeg', quality: 50, timeout: 5000 }).then(b => b.toString('base64')).catch(() => undefined);
  }

  /** Removes the pointer and highlight drawn on the page. */
  async clearOverlay() {
    await this.page.evaluate(() => document.querySelectorAll('[data-sitetester]').forEach(e => e.remove())).catch(() => {});
  }

  /** Moves the hand pointer to an area and shows a click ripple. */
  async point(box: { x: number; y: number; width: number; height: number }) {
    const x = box.x + box.width / 2, y = box.y + box.height / 2;
    await this.page.evaluate(({ box, x, y, ms }) => {
      const make = (css: string, text = '') => {
        const el = document.createElement('div');
        el.dataset.sitetester = '';
        el.textContent = text;
        el.style.cssText = 'position:fixed;pointer-events:none;z-index:2147483647;' + css;
        document.documentElement.appendChild(el);
        return el;
      };
      make(`left:${box.x - 4}px;top:${box.y - 4}px;width:${box.width + 8}px;height:${box.height + 8}px;border:2px solid #1463ff;border-radius:6px;box-sizing:border-box;box-shadow:0 0 0 2px #fff,0 0 0 6px rgba(20,99,255,.22)`);
      // A mouse cursor, built node by node so that strict sites cannot reject it.
      const hand = make(`left:${innerWidth / 2}px;top:${innerHeight / 2}px;width:28px;height:28px;filter:drop-shadow(0 2px 3px rgba(0,0,0,.35));transition:left ${ms}ms cubic-bezier(.22,.8,.24,1),top ${ms}ms cubic-bezier(.22,.8,.24,1)`);
      const ns = 'http://www.w3.org/2000/svg';
      const svg = document.createElementNS(ns, 'svg');
      svg.setAttribute('viewBox', '0 0 28 28');
      svg.setAttribute('width', '28');
      svg.setAttribute('height', '28');
      const arrow = document.createElementNS(ns, 'path');
      arrow.setAttribute('d', 'M3 2v21l5.6-5.2 3.7 8.4 4.3-1.9-3.7-8.2h7.7z');
      arrow.setAttribute('fill', '#111c27');
      arrow.setAttribute('stroke', '#fff');
      arrow.setAttribute('stroke-width', '1.8');
      arrow.setAttribute('stroke-linejoin', 'round');
      svg.appendChild(arrow);
      hand.appendChild(svg);
      hand.getBoundingClientRect();
      hand.style.left = `${x - 3}px`;
      hand.style.top = `${y - 2}px`;
    }, { box, x, y, ms: DELAY[this.speed] });
    await this.wait(1.2);
    await this.page.evaluate(({ x, y }) => {
      const ring = document.createElement('div');
      ring.dataset.sitetester = '';
      ring.style.cssText = `position:fixed;pointer-events:none;z-index:2147483647;left:${x - 20}px;top:${y - 20}px;width:40px;height:40px;border-radius:50%;border:3px solid #1463ff;box-sizing:border-box`;
      document.documentElement.appendChild(ring);
      ring.animate([{ transform: 'scale(.2)', opacity: 1 }, { transform: 'scale(1.8)', opacity: 0 }], { duration: 400, fill: 'forwards' });
    }, { x, y });
    await this.wait(0.5);
  }

  /** Opens the browser with the live view, safety rules and error recording. */
  async launch(): Promise<URL | null> {
    const start = normalise(this.opts.url, this.opts.url);
    if (!start) throw new Error('Enter a full http:// or https:// address');
    // For a guest, use the address checked just now for the start site, so it cannot change to a private one afterwards.
    const pin = this.opts.publicOnly ? await pinPublicHost(start.hostname) : undefined;
    this.browser = await launchBrowser({ guest: !!this.opts.publicOnly, pin });
      if (this.stopped) return null;
      const context = await this.browser.newContext({
        ...VIEWPORTS[this.opts.viewport], storageState: this.opts.storageState,
        acceptDownloads: false, serviceWorkers: 'block', ignoreHTTPSErrors: IGNORE_HTTPS,
      });
      // Must be the first init script. tsx wraps named functions in __name(), which does not exist inside the browser page.
      await context.addInitScript('globalThis.__name = (fn) => fn;');
      if (this.opts.mode === 'dry') {
        await context.route('**/*', route => {
          const q = route.request();
          if (['GET', 'HEAD', 'OPTIONS'].includes(q.method())) return route.fallback();
          this.blocked.push(`${q.method()} ${q.url()}`);
          return route.abort('blockedbyclient');
        });
        // Let WebSocket messages arrive, but send none from the page.
        await context.routeWebSocket(/.*/, async ws => {
          if (this.opts.publicOnly && !(await isPublicHost(new URL(ws.url()).hostname))) { await ws.close(); return; }
          ws.connectToServer(); ws.onMessage(() => { this.blocked.push(`WebSocket message to ${ws.url()}`); });
        });
        // Requests sent while a page is closing can slip past interception, so stop them inside the page too.
        await context.exposeBinding('__sitetesterBlocked', (_source, what: string) => { this.blocked.push(what); });
        await context.addInitScript(() => {
          const w = window as any;
          const held = (what: string) => { w.__sitetesterBlocked?.(what); };
          navigator.sendBeacon = url => { held(`beacon ${url}`); return true; };
          const originalFetch = window.fetch.bind(window);
          window.fetch = (input, init) => {
            const request = input instanceof Request ? input : undefined;
            const method = (init?.method ?? request?.method ?? 'GET').toUpperCase();
            if ((init?.keepalive ?? request?.keepalive) && !['GET', 'HEAD', 'OPTIONS'].includes(method)) {
              held(`${method} ${request?.url ?? input}`);
              return Promise.reject(new TypeError('Blocked by Verity-QA dry run'));
            }
            return originalFetch(input, init);
          };
          if ('fetchLater' in window) w.fetchLater = (url: unknown) => { held(`fetchLater ${url}`); return { activated: false }; };
          addEventListener('click', e => (e.target as Element).closest?.('a[ping]')?.removeAttribute('ping'), true);
          addEventListener('submit', e => { w.__heldSubmit = true; e.preventDefault(); }, true);
          HTMLFormElement.prototype.submit = () => { w.__heldSubmit = true; };
        });
      }
      if (this.opts.publicOnly) {
        // Registered after the dry-run rule, so it runs first.
        await context.route('**/*', async route => {
          const url = new URL(route.request().url());
          if (!['http:', 'https:', 'ws:', 'wss:'].includes(url.protocol) || await isPublicHost(url.hostname)) return route.fallback();
          this.blocked.push(`Blocked private address ${url.hostname}`);
          return route.abort('blockedbyclient');
        });
      }
      await context.addInitScript(`try {
        new PerformanceObserver(list => { const all = list.getEntries(); if (all.length) window.__siteTesterLcp = all[all.length - 1].startTime; })
          .observe({ type: 'largest-contentful-paint', buffered: true });
      } catch (e) {}`);
      // Report client-side route changes made with the History API.
      await context.addInitScript(() => {
        const w = window as any;
        w.__routes = [];
        for (const name of ['pushState', 'replaceState'] as const) {
          const original = history[name].bind(history);
          history[name] = (state: any, title: string, url?: string | URL | null) => {
            original(state, title, url);
            w.__routes.push(location.href);
          };
        }
      });
      this.page = await context.newPage();
      context.on('page', other => { if (other !== this.page) other.close().catch(() => {}); });
      this.listen();
      const cdp = await context.newCDPSession(this.page);
      // Without this, later pages would look fast only because files were cached.
      await cdp.send('Network.enable');
      await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
      await this.screencast(cdp);
      await this.watchConsole(this.page);

      this.origin = start.origin;
      return start;
  }

  async close() { await this.browser?.close().catch(() => {}); }

  async run() {
    try {
      const start = await this.launch();
      if (!start) return;
      this.add(start.href, 0);
      // Important pages go to the front of the queue.
      for (const entry of this.opts.focusPages ?? []) {
        const u = normalise(entry, start.href);
        if (!u || u.origin !== start.origin) { this.log(`Important page left out, it is not on this site: ${entry}`); continue; }
        this.add(u.href, 0, undefined, 'Important page', undefined, true);
      }

      // The queue grows while we walk it (breadth-first).
      for (let i = 0; i < this.results.length && !this.stopped; i++) {
        const r = this.results[i];
        if (r.status !== 'pending') continue;
        await this.test(r);
      }
      if (!this.stopped) reportUnmatchedExpectations(this);
      // A short wait so messages that arrive just after the last page finished are still caught.
      if (!this.stopped && this.consolePage && this.policy !== 'off') await this.page.waitForTimeout(700).catch(() => {});
      // Messages that arrived after a page was finished (timers, late requests) can still change its status.
      for (const r of this.results) { const status = r.status; this.settleConsole(r, false); if (r.status !== status) this.emit('page', { ...r, shot: undefined }); }
      const { external, depth, limit } = this.notFollowed;
      if (external.size + depth.size + limit.size) {
        this.log(`Not followed: ${external.size} external, ${depth.size} beyond the depth limit, ${limit.size} beyond the page limit`);
      }
    } catch (e) {
      if (!this.stopped) throw e;
    } finally {
      await this.browser?.close().catch(() => {});
    }
  }

  private listen() {
    const push = (list: string[], text: string) => {
      if (list.length < 20 && !list.includes(text)) list.push(text.slice(0, 300));
    };
    // Chromium's own "Failed to load resource" line repeats what the request events report.
    this.page.on('requestfinished', q => {
      if (!this.current || this.resources.length >= 2000 || !/^https?:/.test(q.url())) return;
      const end = q.timing().responseEnd;
      const entry: ResourceTiming = { url: q.url().slice(0, 1000), resourceType: q.resourceType(),
        external: !q.url().startsWith(this.origin + '/'), durationMs: end >= 0 ? Math.round(end) : undefined };
      this.resources.push(entry);
      this.sizing.push(q.sizes().then(z => { entry.sizeBytes = z.responseBodySize + z.responseHeadersSize; }, () => {}));
    });
    this.page.on('console', m => {
      const text = m.text(), at = m.location();
      const known = text.startsWith('Failed to load resource') && (this.failedUrls.has(at.url) || /ERR_ABORTED|ERR_BLOCKED_BY_CLIENT/.test(text));
      if (m.type() === 'error' && !text.startsWith('Failed to load resource')) {
        if (this.policy !== 'off') {
          if (this.current) push(this.current.consoleErrors, text + (at.url ? ` (${at.url}:${at.lineNumber + 1})` : ''));
          if (this.watch && !this.ignoredText(text, at.url)) push(this.watch.errors, text);
        }
      }
      if ((m.type() === 'error' || m.type() === 'warning') && !known) {
        const w = m.worker();
        this.note({ level: m.type() === 'error' ? 'error' : 'warning', text: w ? `[web worker] ${text}` : text,
          source: at.url || undefined, line: at.url ? at.lineNumber + 1 : undefined, column: at.url ? at.columnNumber + 1 : undefined });
      }
    });
    this.page.on('pageerror', e => {
      if (this.policy !== 'off') {
        if (this.current) push(this.current.exceptions, e.message);
        if (this.watch && !this.ignoredText(e.message)) push(this.watch.errors, e.message);
      }
      if (!this.cdpExceptions) this.note({ level: 'exception', text: `${e.name}: ${e.message}`, stack: e.stack });
    });
    this.page.on('request', () => { if (this.watch) this.watch.requests++; });
    this.page.on('requestfailed', q => {
      const why = q.failure()?.errorText ?? 'failed';
      // Aborts are normal during navigation; blocked requests are dry run's own doing.
      if (why === 'net::ERR_ABORTED' || why.includes('BLOCKED_BY_CLIENT')) return;
      const text = `${q.method()} ${q.url()} (${why})`;
      this.failedUrls.add(q.url());
      if (this.current) push(this.current.failedRequests, text);
      if (this.watch) push(this.watch.failed, text);
    });
    this.page.on('response', s => {
      if (s.status() < 400) return;
      const text = `${s.request().method()} ${s.url()} (HTTP ${s.status()})`;
      this.failedUrls.add(s.url());
      if (this.watch) { push(this.watch.failed, text); this.watch.statuses.push(s.status()); }
      if (s.request().isNavigationRequest() && s.frame() === this.page.mainFrame()) return;
      if (this.current) push(this.current.failedRequests, text);
    });
    // A button that opens the file picker gets the sample file when there is one.
    this.page.on('filechooser', async chooser => {
      if (this.watch) this.watch.chooser = true;
      if (this.opts.uploadFile) {
        this.log('Handing the sample file to the file picker');
        await chooser.setFiles(this.opts.uploadFile).catch(() => {});
      }
    });
    this.page.on('dialog', d => {
      if (this.watch) this.watch.dialogs++;
      this.log(`Dismissed a ${d.type()} dialog`);
      d.dismiss().catch(() => {});
    });
  }

  /** With a 'fail-' policy, problems found while testing controls (or later) can still fail a page that loaded cleanly. */
  settleConsole(r: PageResult, announce = true) {
    if (this.policy !== 'fail-errors' && this.policy !== 'fail-all') return;
    if (r.status !== 'passed' && r.status !== 'warning') return;
    if (consoleVerdict(this.policy, r.console, false) !== 'failed') return;
    r.status = 'failed';
    if (announce) this.emit('page', { ...r, shot: undefined });
  }

  private get policy() { return this.opts.consolePolicy ?? 'report'; }
  private ignoredText(text: string, source?: string) { return isConsoleIgnored({ text, source }, this.opts.consoleIgnore); }

  /** Stores one console message on the page it belongs to. */
  private note(raw: Omit<RawConsole, 'atMs' | 'during' | 'control'>) {
    const r = this.consolePage;
    if (!r || this.policy === 'off') return;
    recordConsole(r, { ...raw, atMs: Date.now() - this.pageStart,
      during: this.active?.during ?? (this.loading ? 'load' : 'idle'), control: this.active?.control }, this.opts.consoleIgnore);
  }

  /**
   * Opens a second DevTools session for what the console API does not show: crashes with full stack traces,
   * browser warnings (deprecations, slow handlers) and issues (content security policy, mixed content, cookies).
   * Chromium only. If anything here fails the run carries on with what Playwright reports.
   */
  private async watchConsole(page: Page) {
    if (this.policy === 'off') return;
    try {
      if (process.env.VERITY_SIMULATE_CDP_FAILURE) throw new Error('simulated DevTools failure');
      const cdp = await page.context().newCDPSession(page);
      cdp.on('Runtime.exceptionThrown', ({ exceptionDetails: d }) => {
        try {
          const ex = d.exception;
          const full = ex?.description ?? (ex?.value !== undefined ? String(ex.value) : d.text);
          const at = full.indexOf('\n    at ');
          const frames = d.stackTrace?.callFrames.map(f => `    at ${f.functionName || '<anonymous>'} (${f.url}:${f.lineNumber + 1}:${f.columnNumber + 1})`).join('\n');
          const rejected = /in promise/.test(d.text);
          const message = at >= 0 ? full.slice(0, at) : full;
          this.note({ level: rejected ? 'rejection' : 'exception', text: message, source: d.url || undefined,
            line: d.url ? d.lineNumber + 1 : undefined, column: d.url ? d.columnNumber + 1 : undefined,
            stack: at >= 0 ? full : frames || undefined });
        } catch { /* one odd message must not stop the run */ }
      });
      cdp.on('Log.entryAdded', ({ entry: e }) => {
        try {
          if (e.source === 'network' && (this.failedUrls.has(e.url ?? '') || /ERR_ABORTED|ERR_BLOCKED_BY_CLIENT/.test(e.text))) return;
          const kind = e.source === 'violation' ? 'violation'
            : ['deprecation', 'intervention', 'recommendation', 'security', 'rendering', 'storage', 'other', 'appcache', 'xml'].includes(e.source) ? 'issue' : undefined;
          // console.error and console.warn are already caught by Playwright; this is for what the browser says by itself.
          const level = kind ?? (e.source === 'network' && e.level === 'error' ? 'error' : undefined);
          if (this.consolePage?.console.some(x => x.text === redact(e.text).slice(0, MAX_TEXT))) return; // already reported through the console
          if (!level || (level === 'issue' && !['warning', 'error'].includes(e.level) && !['deprecation', 'intervention'].includes(e.source))) return;
          this.note({ level, text: e.text, source: e.url || undefined, line: e.lineNumber !== undefined ? e.lineNumber + 1 : undefined });
        } catch { /* ignore */ }
      });
      cdp.on('Audits.issueAdded', ({ issue }) => {
        try { this.note({ level: 'issue', text: describeIssue(issue), source: issueSource(issue) }); } catch { /* ignore */ }
      });
      await cdp.send('Runtime.enable');
      this.cdpExceptions = true;
      await cdp.send('Log.enable');
      await cdp.send('Log.startViolationsReport', { config: [
        { name: 'longTask', threshold: 200 }, { name: 'longLayout', threshold: 200 }, { name: 'blockedEvent', threshold: 200 },
        { name: 'blockedParser', threshold: -1 }, { name: 'handler', threshold: 200 }, { name: 'recurringHandler', threshold: 200 }, { name: 'discouragedAPIUse', threshold: -1 },
      ] }).catch(() => {});
      await cdp.send('Audits.enable').catch(() => {});
    } catch (e) {
      this.log(`Extra console details are not available (${(e as Error).message.split('\n')[0]}); using the basic console report`);
    }
  }

  private async screencast(cdp: CDPSession) {
    cdp.on('Page.screencastFrame', f => {
      this.emit('frame', f.data);
      cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
    });
    await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 60, maxWidth: 1280, maxHeight: 1200 });
  }

  /** Opens the parent page and clicks the link with an animated pointer. */
  private async clickThrough(r: PageResult, onClick: () => void): Promise<boolean> {
    if (!r.parent) return false;
    if (this.page.url() !== r.parent) {
      await this.page.goto(r.parent, { waitUntil: 'load', timeout: NAV_TIMEOUT });
    }
    const handle = await this.page.evaluateHandle((target) => {
      for (const a of Array.from(document.querySelectorAll<HTMLAnchorElement>('a[href]'))) {
        const u = new URL(a.href, location.href);
        if (!u.hash.startsWith('#/') && !u.hash.startsWith('#!')) u.hash = '';
        if (u.href === target && a.getClientRects().length) return a;
      }
      return null;
    }, r.url);
    const link = handle.asElement();
    if (!link) return false;
    await link.scrollIntoViewIfNeeded({ timeout: 3000 });
    const box = await link.boundingBox();
    if (!box) return false;
    await this.gate();
    this.log(`Clicking '${r.label || r.url}' on ${new URL(r.parent).pathname}`);
    await this.point(box);
    // Stay in the same tab so the live view keeps following.
    await link.evaluate(a => (a as HTMLAnchorElement).removeAttribute('target'));
    onClick();
    const leaving = this.page.waitForRequest(q => q.isNavigationRequest() && q.frame() === this.page.mainFrame(), { timeout: 3000 })
      .then(() => true, () => false);
    await link.click({ timeout: 3000, noWaitAfter: true });
    // A real page load has started: give it the full time. Otherwise it is a route change inside the app.
    const full = r.url.includes('#') ? false : await Promise.race([leaving, this.page.waitForURL(r.url).then(() => false, () => false)]);
    await this.page.waitForURL(r.url, { timeout: full ? NAV_TIMEOUT : 3000 }).catch(() => {});
    await this.clearOverlay();
    return true;
  }

  private async test(r: PageResult) {
    // No pause point here: every Step must lead to a visible click or page visit.
    if (this.stopped) throw new Error('stopped');
    r.status = 'testing';
    this.emit('page', r);

    let started = Date.now();
    let navigated = false;
    const blockedBefore = this.blocked.length;
    let fullLoad = false;
    const record = () => {
      this.current = r; this.consolePage = r; this.loading = true; started = this.pageStart = Date.now();
      this.resources = []; this.sizing = []; this.failedUrls = new Set();
    };
    const onResponse = (s: import('playwright').Response) => {
      if (this.current === r && s.request().isNavigationRequest() && s.frame() === this.page.mainFrame()) {
        r.httpStatus = s.status();
        fullLoad = true;
      }
    };
    this.page.on('response', onResponse);
    try {
      try { navigated = await this.clickThrough(r, record); }
      catch (e) {
        if (this.stopped) throw e;
        this.log(`Could not click the link: ${(e as Error).message.split('\n')[0]}`);
      }
      // Fall back to opening the address directly if the click did not get there.
      if (!navigated || normalise(this.page.url(), r.url)?.href !== r.url) {
        if (navigated) r.note = 'Clicking the link did not open this address; it was opened directly';
        await this.gate();
        this.log(`Opening ${r.url}`);
        record();
        const response = await this.page.goto(r.url, { waitUntil: 'load', timeout: NAV_TIMEOUT });
        if (response) r.httpStatus = response.status();
      }
      await this.page.waitForLoadState('load', { timeout: NAV_TIMEOUT });
      r.loadMs = Date.now() - started;
      await this.page.waitForLoadState('networkidle', { timeout: 3000 }).catch(() => {});
      // Speed is only measured for real page loads, not route changes inside an app.
      if (fullLoad) await this.measure(r, false);
      await this.wait();

      const here = new URL(this.page.url());
      if (here.origin !== this.origin) {
        r.note = `Redirected to another site: ${here.origin}`;
      } else {
        await this.discover(r);
      }

      const blocked = this.blocked.length > blockedBefore;
      if (blocked) r.note = 'Dry run blocked a write request while loading, so this page is not fully verified';
      const rating = r.perf?.rating;
      const said = consoleVerdict(this.policy, r.console, blocked);
      if (said === 'failed' || (r.httpStatus ?? 200) >= 400 || rating === 'critical') r.status = 'failed';
      else if (said === 'warning' || r.failedRequests.length || r.note || rating === 'slow' || rating === 'very-slow') r.status = 'warning';
      else r.status = 'passed';
    } catch (e) {
      if (this.stopped) throw e;
      const message = (e as Error).message.split('\n')[0];
      if (/Download is starting/i.test(message)) { r.status = 'skipped'; r.note = 'File download'; }
      else if (/Timeout .*exceeded/i.test(message)) {
        r.status = 'failed';
        r.loadMs = Date.now() - started;
        await this.measure(r, true);
        r.note = `The page did not finish loading within ${fmtSeconds(NAV_TIMEOUT)}`;
      } else { r.status = 'failed'; r.note = message; }
    } finally {
      this.current = undefined;
      this.loading = false;
      this.page.off('response', onResponse);
    }
    if (r.status === 'failed') r.shot = await this.screenshot();
    this.emit('page', { ...r, shot: undefined });
    this.log(`${r.status.toUpperCase()}: ${r.url}`);

    // Only pages that loaded and stayed on this site have anything to interact with.
    const loaded = r.loadMs !== undefined && (r.httpStatus ?? 200) < 400 && this.page.url().startsWith(this.origin);
    if (loaded) {
      try {
        await testExpectations(this, r);
        if (this.opts.testElements) await testElements(this, r);
        this.settleConsole(r, false);
      } catch (e) {
        if (this.stopped) throw e;
        // One awkward page must not end the whole run.
        this.addElement({ pageId: r.id, url: r.url, kind: 'page controls', label: 'could not be tested', selector: 'html',
          verdict: 'broken', detail: (e as Error).message.split('\n')[0], steps: [`Open ${r.url}`] });
      }
      // Controls may have caused console messages, so the page is sent again with them.
      this.emit('page', { ...r, shot: undefined });
    }
  }

  private async measure(r: PageResult, timedOut: boolean) {
    let sample: PerfSample | undefined;
    if (!timedOut) {
      sample = await this.page.evaluate(`(() => {
        const nav = performance.getEntriesByType('navigation')[0];
        const fcp = performance.getEntriesByName('first-contentful-paint')[0];
        return { ttfb: nav ? nav.responseStart : null, dcl: nav ? nav.domContentLoadedEventEnd : null,
          fcp: fcp ? fcp.startTime : null, lcp: window.__siteTesterLcp ?? null };
      })()`).catch(() => undefined) as PerfSample | undefined;
    }
    await Promise.race([Promise.all(this.sizing), new Promise(done => setTimeout(done, 2000))]);
    r.perf = buildPerfReport({ loadMs: r.loadMs!, timedOut, sample, resources: this.resources, failedCount: r.failedRequests.length });
  }

  async discover(r: PageResult) {
    const here = this.page.url();
    const found = await this.page.evaluate(() => ({
      links: Array.from(document.querySelectorAll<HTMLAnchorElement>('a[href]')).map(a => ({
        href: a.href,
        label: (a.innerText || a.getAttribute('aria-label') || a.title || '').trim().slice(0, 60),
        download: a.hasAttribute('download'),
      })),
      routes: [
        ...((window as any).__routes ?? []),
        ...Array.from(document.querySelectorAll('[data-href], [data-route], [data-to], [routerlink]'))
          .map(e => e.getAttribute('data-href') || e.getAttribute('data-route') || e.getAttribute('data-to') || e.getAttribute('routerlink') || ''),
        ...Array.from(document.querySelectorAll<HTMLAreaElement>('area[href]')).map(a => a.href),
      ].filter(Boolean) as string[],
    }));
    const links = [...found.links, ...found.routes.map(href => ({ href, label: '', download: false }))];
    for (const l of links) {
      const u = normalise(l.href, here);
      if (!u) continue;
      if (u.origin !== this.origin) { this.notFollowed.external.add(u.href); continue; }
      if (r.depth >= this.opts.maxDepth) { if (!this.seen.has(sameKey(u.href))) this.notFollowed.depth.add(sameKey(u.href)); continue; }
      let skip: string | undefined;
      if (l.download || FILE_EXT.test(u.pathname)) skip = 'File download';
      else if (isRisky(l.label, u.pathname + u.search + u.hash)) skip = 'Looks destructive or account-changing';
      else if (isIgnoredPath(u, this.opts.ignorePaths)) skip = 'Matches an ignore rule';
      this.add(u.href, r.depth + 1, here, l.label, skip);
    }
  }
}
