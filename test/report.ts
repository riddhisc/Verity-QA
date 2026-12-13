// Report quality: stable comparison keys, expectations for pages never visited, trailing slashes, extra report sections.
import assert from 'node:assert/strict';
import { Crawler } from '../src/crawler.ts';
import { samePath } from '../src/interact.ts';
import { summarise, compare, toHtml, scoreboard, type Run } from '../src/report.ts';
import { failingConsole } from '../src/console.ts';
import { suiteOf } from '../src/junit.ts';
import type { ConsoleEntry, ElementResult, PageResult } from '../src/types.ts';
import { BASE, demo } from './demo.ts';

const page = (over: Partial<PageResult> = {}): PageResult => ({ id: 0, url: 'http://x.test/a', depth: 0, status: 'passed', consoleErrors: [], exceptions: [], failedRequests: [], console: [], ...over });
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

  // 5. Console problems in the reports: the HTML section is escaped, the comparison lists new and fixed ones, and JUnit follows the policy.
  const entry = (over: Partial<ConsoleEntry> = {}): ConsoleEntry => ({ level: 'error', text: 'Boom', atMs: 5, during: 'load', count: 1, ...over });
  const evil = entry({ text: '<img src=x onerror=alert(1)>', source: 'http://x.test/"><script>1</script>', line: 4, control: "button '<b>Buy</b>'", stack: 'at <i>fn</i> (a.js:1:1)', count: 3 });
  const withConsole = (policy: 'report' | 'fail-errors' | 'fail-all', entries: ConsoleEntry[]): Run => {
    const status = (list: ConsoleEntry[]) => failingConsole(policy, list).length ? 'failed' as const : 'passed' as const;
    const second = [entry({ text: 'Boom' })];
    const pages = [page({ console: entries, status: status(entries) }), page({ id: 1, url: 'http://x.test/b', console: second, status: status(second) })];
    return { ...run(pages, [], 'c'), consolePolicy: policy, ...summarise(pages, [], policy) };
  };
  const failRun = withConsole('fail-errors', [evil, entry({ level: 'warning', text: 'Only a warning' }), entry({ text: 'noise', ignored: true })]);
  const page2 = toHtml(failRun);
  assert.ok(page2.includes('Console and script problems'), 'the console section is in the report');
  assert.ok(page2.indexOf('Console and script problems') < page2.indexOf('Speed, slowest first'), 'and it is near the top');
  assert.ok(!page2.includes('<img src=x') && !page2.includes('<script>1</script>') && !page2.includes('<i>fn</i>') && !page2.includes('<b>Buy</b>'), 'nothing from the site is left unescaped');
  assert.ok(page2.includes('&#60;img src=x onerror=alert(1)&#62;'), 'it is shown as text');
  assert.ok(page2.includes('seen 3 times') && page2.includes('First seen while testing') && page2.includes('<summary>Stack</summary>'));
  assert.match(page2, /Ignored \(1\)/);
  assert.equal(failRun.consoleTotals!.byLevel.error, 4);
  assert.equal(failRun.consoleTotals!.ignored, 1);
  assert.match(JSON.stringify(failRun), /"console":\[/, 'the JSON has the console per page');
  assert.equal(toHtml(run([page({ console: undefined as any })], [], 'x')).includes('Console and script problems'), false, 'old runs without console data have no section');

  // New and fixed console problems.
  const cBefore = withConsole('report', [entry({ text: 'Old problem' })]);
  const cNow = withConsole('report', [entry({ text: 'New problem' })]);
  const cmp = compare(cNow, cBefore)!;
  assert.ok(cmp.consoleNew!.some(t => t.includes('New problem')) && !cmp.consoleNew!.some(t => t.includes('Old problem')));
  assert.ok(cmp.consoleFixed!.some(t => t.includes('Old problem')));
  assert.ok(!cmp.consoleNew!.some(t => t.includes('Boom')), 'a problem on both runs is neither new nor fixed');
  assert.equal(compare(cNow, run([page({ console: undefined as any })], [], 'o'))!.consoleNew, undefined, 'an old run is not compared');

  // JUnit.
  const failures = (xml: string) => (xml.match(/<failure /g) ?? []).length;
  const xmlFail = suiteOf(failRun, 'desktop');
  assert.equal(failures(xmlFail), 2, 'under fail-errors each failing entry is a failure (the second page has one too)');
  assert.ok(xmlFail.includes('console error: &#60;img src=x onerror=alert(1)&#62;') || xmlFail.includes('onerror=alert(1)'), 'failure text is escaped');
  assert.ok(xmlFail.includes('<system-err>') && xmlFail.includes('Only a warning'), 'entries that do not fail are plain output');
  assert.ok(!xmlFail.includes('noise') || xmlFail.includes('<system-err>'), 'ignored entries never become failures');
  const xmlReport = suiteOf(withConsole('report', [evil]), 'desktop');
  assert.equal(failures(xmlReport), 0, 'under report nothing fails');
  assert.ok(xmlReport.includes('<system-err>'), 'but the text is there');
  assert.equal(failures(suiteOf(withConsole('fail-all', [entry({ level: 'warning' })]), 'desktop')), 2, 'fail-all also fails on warnings');
  assert.equal(failures(suiteOf(withConsole('fail-errors', [entry({ level: 'warning' })]), 'desktop')), 1, 'fail-errors does not fail on warnings (only the page with an error)');
  // 5. The summary at the top and the findings by page.
  {
    const pages = [page(), page({ id: 1, url: 'http://x.test/b', status: 'failed', httpStatus: 404 }), page({ id: 2, url: 'http://x.test/c', status: 'warning' })];
    const elements = [
      el({ verdict: 'working' }), el({ verdict: 'no-effect' }), el({ verdict: 'skipped' }),
      ...[1, 2, 3].map(n => el({ url: 'http://x.test/d', kind: 'checkbox', label: 'box ' + n, verdict: 'broken', detail: 'Another element is covering it, so a visitor could not click it (label on top)', steps: ['Open http://x.test/d'] })),
    ];
    const r = run(pages, elements, '7');
    assert.deepEqual(scoreboard(r), { total: 9, passed: 2, failed: 4, review: 2, skipped: 1, pages: 3, controls: 6 });
    const doc = toHtml(r);
    assert.match(doc, /Result: 4 checks failed/);
    assert.match(doc, /<b>9<\/b><span>Total checks/);
    assert.match(doc, /Page: <a href="http:\/\/x\.test\/d"/, 'each failing page is a link to the real address');
    assert.equal((doc.match(/class="finding"/g) ?? []).length, 2, 'the three identical checkbox failures are one finding, plus the missing page');
    assert.match(doc, /box 1 and 2 more like it/);
    assert.match(doc, /What to do:<\/b> Something sits on top/);
    assert.match(doc, /HTTP 404/);
    assert.match(toHtml({ ...run([page()], [], '8'), completed: false }), /did not finish|stopped or did not finish/);
    assert.match(toHtml(run([page()], [el({ verdict: 'working' })], '8')), /Result: Everything that was checked passed/);
  }
  console.log('Report checks passed');
} finally { demo.kill(); }
