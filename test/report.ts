// Report quality: stable comparison keys, expectations for pages never visited, trailing slashes, extra report sections.
import assert from 'node:assert/strict';
import { Crawler } from '../src/crawler.ts';
import { samePath } from '../src/interact.ts';
import { summarise, compare, toHtml, type Run } from '../src/report.ts';
import type { ElementResult, PageResult } from '../src/types.ts';
import { BASE, demo } from './demo.ts';

const page = (over: Partial<PageResult> = {}): PageResult => ({ id: 0, url: 'http://x.test/a', depth: 0, status: 'passed', consoleErrors: [], exceptions: [], failedRequests: [], ...over });
const el = (over: Partial<ElementResult> = {}): ElementResult => ({ id: 0, pageId: 0, url: 'http://x.test/a', kind: 'button', label: 'Buy', selector: 'html > body:nth-of-type(1) > button:nth-of-type(1)',
  verdict: 'broken', detail: 'boom', steps: [], ...over });
const run = (pages: PageResult[], elements: ElementResult[], id: string): Run => ({ key: 'k', id, name: 'Demo', url: 'http://x.test/', viewport: 'desktop', mode: 'dry', startedAt: id, completed: true,
  pages, elements, blocked: [], ...summarise(pages, elements) });
try {
  // 1. A small change in the page layout (a new element before the button) must not look like a new failure.
  const before = run([page()], [el({ stableKey: 'id:buy' })], '1');
  const after = run([page()], [el({ stableKey: 'id:buy', selector: 'html > body:nth-of-type(1) > div:nth-of-type(1) > button:nth-of-type(2)' })], '2');
  const same = compare(after, before)!;
  assert.deepEqual([same.new.length, same.stillBroken.length, same.fixed.length], [0, 1, 0], 'same control, moved: still broken, not new');
  // Without a stable key (an old run) the old behaviour is kept.
  const old = run([page()], [el()], '0');
  assert.equal(compare(old, old)!.stillBroken.length, 1);
  assert.equal(compare(run([page()], [el({ stableKey: 'id:buy', verdict: 'working' })], '3'), before)!.fixed.length, 1);

  // 2. Trailing slashes.
  assert.ok(samePath('/shop/', '/shop')); assert.ok(samePath('/shop?a=1', '/shop/?a=1')); assert.ok(!samePath('/shop', '/shops'));

  // 3. An expectation for a page that is never visited is "not verified", and one with a trailing slash still runs.
  const crawler = new Crawler({ url: `${BASE}/controls`, maxPages: 1, maxDepth: 0, maxElements: 3, speed: 'fast', mode: 'dry', testElements: false, viewport: 'desktop',
    ignorePaths: [], ignoreSelectors: [], focusPages: [], expectations: [
      { path: '/never-visited', click: '#x', expect: { urlContains: '/y' } },
      { path: '/controls/', click: '#add', expect: { selector: '#count', increases: true } },
    ] }, () => {});
  await crawler.run();
  const missed = crawler.elements.find(e => e.kind === 'expectation' && e.label.includes('#x'))!;
  assert.equal(missed.verdict, 'not-verified');
  assert.match(missed.detail, /This page was not tested, so the expectation did not run/);
  assert.equal(crawler.elements.find(e => e.kind === 'expectation' && e.label.includes('#add'))?.verdict, 'working', 'a trailing slash still matches');
  assert.ok(crawler.elements.every(e => e.kind !== 'button' || e.stableKey), 'found controls carry a stable key');

  // 4. The HTML report has the new sections.
  const html = toHtml(run([page({ status: 'warning', note: 'slow', httpStatus: 200, loadMs: 4200 }), page({ id: 1, url: 'http://x.test/b' })],
    [el({ verdict: 'no-effect', label: 'Dead' }), el({ verdict: 'not-verified', label: 'Held' }), el({ verdict: 'broken', label: 'Bad' })], '9'));
  for (const text of ['Warnings (1)', 'No effect (1)', 'Not verified (1)', 'Pages (2)', 'Failures (1)', '4.2 s', '<details>']) assert.ok(html.includes(text), text);
  console.log('Report checks passed');
} finally { demo.kill(); }
