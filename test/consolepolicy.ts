// Console policy and ignore list: what makes a page fail, and what is only shown.
import assert from 'node:assert/strict';
import { Crawler } from '../src/crawler.ts';
import { consoleVerdict, isConsoleIgnored } from '../src/console.ts';
import { settings } from '../src/store.ts';
import { summarise } from '../src/report.ts';
import type { ConsoleEntry, ConsoleLevel, Options } from '../src/types.ts';
import { BASE, demo } from './demo.ts';

// --- Settings ------------------------------------------------------------------------------------
const site = { url: 'http://x.test/' };
assert.equal(settings(site).consolePolicy, 'report', 'the default keeps today\'s behaviour');
assert.deepEqual(settings(site).consoleIgnore, []);
for (const p of ['off', 'report', 'fail-errors', 'fail-all']) assert.equal(settings({ ...site, consolePolicy: p }).consolePolicy, p);
assert.throws(() => settings({ ...site, consolePolicy: 'loud' }), /console setting must be one of/);
assert.deepEqual(settings({ ...site, consoleIgnore: ' one \n\ntwo*' }).consoleIgnore, ['one', 'two*']);
assert.equal(settings({ ...site, consoleIgnore: Array.from({ length: 50 }, (_, i) => 'p' + i) }).consoleIgnore!.length, 50);
assert.throws(() => settings({ ...site, consoleIgnore: Array.from({ length: 51 }, (_, i) => 'p' + i) }), /at most 50 console messages to ignore/);
assert.throws(() => settings({ ...site, consoleIgnore: ['x'.repeat(301)] }), /at most 300 characters/);

// --- Ignore patterns -----------------------------------------------------------------------------
assert.ok(isConsoleIgnored({ text: 'Widget failed to load' }, ['failed to LOAD']), 'contains, any case');
assert.ok(isConsoleIgnored({ text: 'thirdparty-widget: boom' }, ['thirdparty*boom']));
assert.ok(isConsoleIgnored({ text: 'Oops', source: 'https://cdn.ads.test/a.js' }, ['ads.test']), 'matches the source too');
assert.ok(!isConsoleIgnored({ text: 'Oops' }, ['other']));
assert.ok(!isConsoleIgnored({ text: 'Oops' }, []));
assert.ok(isConsoleIgnored({ text: 'a.b(c)[d]+' }, ['a.b(c)[d]+']), 'text is never treated as a regular expression');
assert.ok(!isConsoleIgnored({ text: 'axb' }, ['a.b']), 'a dot is only a dot');
{
  const started = Date.now();
  isConsoleIgnored({ text: 'a'.repeat(5000) }, ['*a*a*a*a*a*a*a*a*a*a*a*a*b']);
  assert.ok(Date.now() - started < 500, 'many wildcards cannot make matching slow');
}

// --- Verdict table -------------------------------------------------------------------------------
const e = (level: ConsoleLevel, during: ConsoleEntry['during'] = 'load', ignored = false): ConsoleEntry => ({ level, text: level, atMs: 1, during, count: 1, ignored });
const table: [string, ConsoleLevel, ReturnType<typeof consoleVerdict>][] = [
  ['off', 'exception', 'ok'], ['off', 'error', 'ok'],
  ['report', 'error', 'warning'], ['report', 'exception', 'failed'], ['report', 'rejection', 'failed'], ['report', 'warning', 'ok'], ['report', 'violation', 'ok'], ['report', 'issue', 'ok'],
  ['fail-errors', 'error', 'failed'], ['fail-errors', 'exception', 'failed'], ['fail-errors', 'rejection', 'failed'], ['fail-errors', 'violation', 'failed'],
  ['fail-errors', 'warning', 'ok'], ['fail-errors', 'issue', 'ok'],
  ['fail-all', 'warning', 'failed'], ['fail-all', 'issue', 'failed'], ['fail-all', 'error', 'failed'],
];
for (const [policy, level, want] of table) assert.equal(consoleVerdict(policy as any, [e(level)]), want, `${policy} + ${level}`);
assert.equal(consoleVerdict('fail-all', [e('error', 'load', true)]), 'ok', 'ignored entries never fail');
assert.equal(consoleVerdict('report', [e('error', 'control')]), 'ok', 'report only looks at the page load, as before');
assert.equal(consoleVerdict('fail-errors', [e('error', 'control')]), 'failed', 'fail policies also look at what happens while controls are tested');
assert.equal(consoleVerdict('report', [e('exception')], true), 'warning', 'a crash during a blocked dry run is only a warning, as before');

// --- Browser -------------------------------------------------------------------------------------
const base: Options = { url: BASE, maxPages: 1, maxDepth: 0, maxElements: 10, speed: 'fast', mode: 'dry', testElements: false, viewport: 'desktop',
  ignorePaths: [], ignoreSelectors: [], expectations: [] };
const one = async (path: string, over: Partial<Options>) => {
  const c = new Crawler({ ...base, url: `${BASE}/console/${path}`, ...over }, () => {});
  await c.run();
  return c;
};

const [errFail, warnFail, warnAll, off, ignoredFail, ignoredReport, clickFail, clickReport] = await Promise.all([
  one('error', { consolePolicy: 'fail-errors' }),
  one('warn', { consolePolicy: 'fail-errors' }),
  one('warn', { consolePolicy: 'fail-all' }),
  one('exception', { consolePolicy: 'off' }),
  one('noisy', { consolePolicy: 'fail-errors', consoleIgnore: ['thirdparty-widget*'] }),
  one('noisy', { consolePolicy: 'report', consoleIgnore: ['THIRDPARTY'] }),
  one('click', { consolePolicy: 'fail-errors', testElements: true }),
  one('click', { consolePolicy: 'report', testElements: true }),
]);
assert.equal(errFail.results[0].status, 'failed', 'fail-errors: a console error fails the page');
assert.equal(warnFail.results[0].status, 'passed', 'fail-errors: a warning does not');
assert.equal(warnAll.results[0].status, 'failed', 'fail-all: a warning fails the page');
assert.equal(off.results[0].status, 'passed', 'off: nothing is recorded, even a crash');
assert.deepEqual(off.results[0].console, []);
assert.deepEqual(off.results[0].exceptions, []);
for (const c of [ignoredFail, ignoredReport]) {
  const r = c.results[0];
  assert.equal(r.status, 'passed', 'an ignored message does not change the status');
  assert.equal(r.console.length, 1, 'but it is still listed');
  assert.equal(r.console[0].ignored, true);
}
assert.equal(clickFail.results[0].status, 'failed', 'fail-errors: a crash while a control is tested fails the page');
assert.equal(clickReport.results[0].status, 'passed', 'report: it does not');
assert.ok(clickFail.elements.some(x => x.verdict === 'broken'), 'the control itself is still marked broken');

// The failure list names the console entry that caused it.
{
  const pages = errFail.results;
  const run = summarise(pages, errFail.elements, 'fail-errors');
  assert.equal(run.issues.length, 1);
  assert.match(run.issues[0].error, /console error: Load problem: price list is empty/);
}

demo.kill();
console.log('console policy ok');
