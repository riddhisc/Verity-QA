// Important pages are tested first, even past the page limit, with more controls; the description reaches the report.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { prepare } from '../src/runner.ts';
import { settings } from '../src/store.ts';
import { toHtml } from '../src/report.ts';

const BASE = 'http://localhost:4100';
const demo = spawn(process.execPath, ['demo/site.mjs'], { stdio: ['ignore', 'pipe', 'inherit'] });
await new Promise(r => demo.stdout.once('data', r));
try {
  // The settings keep and limit what was typed.
  const typed = settings({ url: BASE, description: '  Demo shop  ', focusPages: `/about\n\n/shop\n${'x'.repeat(400)}` });
  assert.equal(typed.description, 'Demo shop');
  assert.deepEqual(typed.focusPages!.slice(0, 2), ['/about', '/shop']);
  assert.equal(typed.focusPages![2].length, 300);
  assert.equal(settings({ url: BASE, focusPages: Array.from({ length: 40 }, (_, i) => `/p${i}`).join('\n') }).focusPages!.length, 20);

  // Page limit 1: only the home page would be tested, but the important pages still are, right after it.
  const logs: string[] = [];
  const { crawler, execute } = prepare({ name: 'Demo', options: {
    ...settings({ url: BASE, maxPages: 1, maxDepth: 1, maxElements: 2, description: 'A demo site', focusPages: '/about\nhttp://other.example/x\n/' }),
    speed: 'fast', mode: 'dry', testElements: true, viewport: 'desktop' } }, (t, d) => { if (t === 'log') logs.push(d as string); });
  const run = await execute();
  const pages = crawler.results;
  assert.equal(pages[0].url, `${BASE}/`); assert.equal(pages[0].focus, true, 'the home page can be important too');
  assert.equal(pages[1].url, `${BASE}/about`); assert.equal(pages[1].focus, true);
  assert.equal(pages.filter(p => !p.focus && p.status !== 'skipped').length, 0, 'the page limit of 1 still held for other pages');
  assert.ok(pages.every(p => p.status !== 'pending'));
  assert.ok(logs.some(l => /left out, it is not on this site: http:\/\/other\.example/.test(l)));
  assert.equal(crawler.elementLimit(pages[1]), 60, 'important pages get 3x controls, at least 60');
  assert.equal(crawler.elementLimit({ ...pages[1], focus: undefined }), 2);
  assert.equal(run.description, 'A demo site');
  const html = toHtml(run);
  assert.match(html, /About this site:<\/b> A demo site/);
  assert.match(html, /Important pages checked first:<\/b> \//);
  console.log('Focus page checks passed');
} finally {
  demo.kill();
}
