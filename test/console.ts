// Console capture: every kind of browser message is recorded with where and when it happened.
import assert from 'node:assert/strict';
import { Crawler } from '../src/crawler.ts';
import { recordConsole, MAX_CONSOLE_ENTRIES, MAX_TEXT, MAX_STACK } from '../src/console.ts';
import type { PageResult, Options } from '../src/types.ts';
import { BASE, demo } from './demo.ts';

const blank = (): PageResult => ({ id: 0, url: 'http://x.test/', depth: 0, status: 'passed', consoleErrors: [], exceptions: [], failedRequests: [], console: [] });
const raw = (text: string, extra = {}) => ({ level: 'error' as const, text, atMs: 10, during: 'load' as const, ...extra });

// --- Unit: merging, limits, truncation -----------------------------------------------------------
{
  const r = blank();
  for (let i = 0; i < 60; i++) recordConsole(r, raw('same'));
  assert.equal(r.console.length, 1);
  assert.equal(r.console[0].count, 60);
  recordConsole(r, raw('same', { level: 'warning' }));
  recordConsole(r, raw('same', { source: 'http://x.test/a.js', line: 3 }));
  assert.equal(r.console.length, 3, 'level and source+line make entries distinct');

  const full = blank();
  for (let i = 0; i < MAX_CONSOLE_ENTRIES + 25; i++) recordConsole(full, raw('problem ' + i));
  assert.equal(full.console.length, MAX_CONSOLE_ENTRIES);
  assert.equal(full.consoleDropped, 25);
  recordConsole(full, raw('problem 0')); // an existing message still counts
  assert.equal(full.console[0].count, 2);

  const long = blank();
  const entry = recordConsole(long, raw('x'.repeat(5000) + ' end', { stack: 'at '.repeat(5000) }))!;
  assert.equal(entry.text.length, MAX_TEXT);
  assert.equal(entry.stack!.length, MAX_STACK);

  const idle = blank();
  recordConsole(idle, raw('again'));
  recordConsole(idle, raw('again', { during: 'idle' }));
  assert.equal(idle.console[0].count, 1, 'the same message repeating while idle (a page reload) is not counted again');
}

// --- Browser: one crawl of the demo console pages ------------------------------------------------
const base: Options = { url: `${BASE}/console`, maxPages: 30, maxDepth: 1, maxElements: 10, speed: 'fast', mode: 'dry', testElements: true,
  viewport: 'desktop', ignorePaths: [], ignoreSelectors: [], expectations: [] };
const crawl = async (over: Partial<Options>) => {
  const c = new Crawler({ ...base, ...over }, () => {});
  await c.run();
  return (name: string) => c.results.find(r => r.url === `${BASE}/console/${name}`)!;
};

const logs: string[] = [];
const page = await crawl({});
const only = (name: string) => page(name).console;

{
  const [e] = only('error');
  assert.deepEqual([e.level, e.during, e.count], ['error', 'load', 1]);
  assert.match(e.text, /price list is empty/);
  assert.match(e.source!, /\/console\/error$/);
  assert.ok(e.atMs >= 0 && e.atMs < 20_000);
  assert.deepEqual(page('error').consoleErrors.length, 1, 'the old consoleErrors list is still filled');
  assert.equal(page('error').status, 'warning');
}
{
  const [w] = only('warn');
  assert.deepEqual([w.level, w.during], ['warning', 'load']);
  assert.equal(page('warn').consoleErrors.length, 0, 'warnings are not added to the old list');
  assert.equal(page('warn').status, 'passed', 'warnings alone do not change the status by default');
}
{
  const [x] = only('exception');
  assert.deepEqual([x.level, x.during], ['exception', 'load']);
  assert.match(x.text, /TypeError: Cannot read price of undefined/);
  assert.match(x.stack!, /at inner/);
  assert.match(x.stack!, /at outer/);
  assert.equal(page('exception').exceptions.length, 1);
  assert.equal(page('exception').status, 'failed');
}
{
  const [x] = only('rejection');
  assert.deepEqual([x.level, x.during], ['rejection', 'load']);
  assert.match(x.text, /Rejected on purpose/);
}
{
  const x = only('click').find(e => e.text.includes('Checkout exploded'))!;
  assert.deepEqual([x.level, x.during], ['exception', 'control']);
  assert.match(x.control!, /Run check/);
  assert.equal(page('click').status, 'passed', 'with the default policy a crash during a control does not fail the page');
}
{
  const issue = only('csp').find(e => e.level === 'issue');
  assert.ok(issue, 'a content security policy problem is recorded as an issue');
  assert.match(issue.text, /Content Security Policy|content security policy/i);
}
{
  const [f] = only('flood');
  assert.equal(only('flood').length, 1);
  assert.equal(f.count, 60);
}
{
  assert.equal(only('many').length, MAX_CONSOLE_ENTRIES);
  assert.equal(page('many').consoleDropped, 30);
}
{
  const [s] = only('secret');
  assert.ok(!s.text.includes('abc.def.ghi') && !s.text.includes('SECRET123'), s.text);
  assert.match(s.text, /Bearer \[hidden\]/);
  assert.match(s.text, /token=\[hidden\]/);
}
assert.equal(only('html')[0].text, '<img src=x onerror=alert(1)>', 'markup is kept as plain text');
{
  // A message that arrives after the page finished loading. This page is crawled alone so nothing navigates away first.
  const c = new Crawler({ ...base, url: `${BASE}/console/late`, maxPages: 1, maxDepth: 0, testElements: false }, () => {});
  await c.run();
  const late = c.results[0].console.find(e => /Late problem/.test(e.text))!;
  assert.ok(late, 'a message after the page finished loading is still captured');
  assert.equal(late.during, 'idle');
  assert.ok(late.atMs >= 1000);
}
assert.ok(only('worker').some(e => /Worker problem/.test(e.text)), 'messages from a web worker are captured');
assert.ok(only('noisy').length === 1);

// --- A failed DevTools connection must not break the run -----------------------------------------
{
  process.env.VERITY_SIMULATE_CDP_FAILURE = '1';
  const messages: string[] = [];
  const c = new Crawler({ ...base, url: `${BASE}/console/exception`, maxPages: 1, maxDepth: 0, testElements: false }, (t, d) => { if (t === 'log') messages.push(String(d)); });
  await c.run();
  delete process.env.VERITY_SIMULATE_CDP_FAILURE;
  const r = c.results[0];
  assert.equal(r.status, 'failed');
  assert.ok(r.console.some(e => e.level === 'exception' && /Cannot read price/.test(e.text)), 'the basic report still has the crash');
  assert.ok(messages.some(m => /not available/.test(m)), 'the limitation is logged');
}

demo.kill();
console.log('console ok');
