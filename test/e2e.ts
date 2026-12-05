// Runs the tool against the demo site and checks every verdict, including what the site received.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Options } from '../src/types.ts';

const temp = mkdtempSync(join(tmpdir(), 'sitetester-'));
process.env.SITETESTER_DATA = temp;
const { prepare } = await import('../src/runner.ts');
const { toHtml } = await import('../src/report.ts');

const BASE = 'http://localhost:4100';
const demo = spawn(process.execPath, ['demo/site.mjs'], { stdio: ['ignore', 'pipe', 'inherit'] });
await new Promise(resolve => demo.stdout.once('data', resolve));
const writes = async (): Promise<string[]> => (await fetch(`${BASE}/__writes`)).json();

const options: Options = {
  url: BASE, maxPages: 50, maxDepth: 3, maxElements: 30, speed: 'fast', mode: 'dry', testElements: false, viewport: 'desktop',
  ignoreSelectors: ['.skip-me'], ignorePaths: [], expectations: [],
};
const go = async (o: Partial<Options>) => {
  const logs: string[] = [];
  let frames = 0;
  const job = prepare({ name: 'demo', project: 'demo', options: { ...options, ...o } }, (type, data) => {
    if (type === 'log') logs.push(data as string);
    if (type === 'frame') frames++;
  });
  return { run: await job.execute(), logs, frames };
};
const verdicts = (run: Awaited<ReturnType<typeof go>>['run']) => Object.fromEntries(run.elements.map(e => [e.label, e.verdict]));

try {
  console.log('1. pages');
  const first = await go({});
  assert.equal(first.run.error, undefined);
  const got = Object.fromEntries(first.run.pages.map(r => [r.url.replace(BASE, ''), r.status]));
  assert.deepEqual(got, {
    '/': 'passed', '/about': 'passed', '/missing': 'failed', '/server-error': 'failed', '/crash': 'failed',
    '/console-error': 'warning', '/broken-image': 'warning', '/bad-api': 'warning', '/app': 'passed', '/controls': 'passed',
    '/file.pdf': 'skipped', '/logout': 'skipped', '/app#/settings': 'passed',
  });
  assert.ok(first.frames > 0, 'live view sent no frames');
  assert.deepEqual(first.logs.filter(l => /^(Opening|Could not click)/.test(l)), [`Opening ${BASE}/`]);

  console.log('2. dry run');
  const controls = { url: `${BASE}/controls`, maxDepth: 1, maxPages: 3, testElements: true };
  const expectations = [{ path: '/controls', click: '#add', expect: { selector: '#count', increases: true } }];
  const dry = await go({ ...controls, maxPages: 20, ignorePaths: ['/c', '/b', '/s', '/m', '/a'], expectations });
  const d = verdicts(dry.run);
  console.table(d);
  const expected = {
    'Show message': 'working', 'Throws error': 'broken', 'Does nothing': 'no-effect', 'Show alert': 'working', 'Open modal': 'working',
    'Save item': 'not-verified', 'Trash': 'skipped', 'Ignored': 'skipped', 'Off': 'skipped', 'Go by script': 'working', 'Add': 'working',
    'Agree': 'working', 'size': 'working',
    'signup (empty input)': 'not-verified', 'signup (invalid input)': 'not-verified', 'signup (valid input)': 'not-verified', 'contact': 'skipped',
  };
  for (const [label, verdict] of Object.entries(expected)) assert.equal(d[label], verdict, label);
  assert.equal(dry.run.elements.find(e => e.kind === 'expectation')?.verdict, 'working');
  assert.ok(dry.run.pages.some(p => p.url === `${BASE}/routed`), 'script-only route not discovered');
  assert.deepEqual(await writes(), [], 'dry run let a write request through');

  await go({ url: `${BASE}/leaving`, maxPages: 1, testElements: true });
  assert.deepEqual(await writes(), [], 'dry run let a request through while leaving a page');

  console.log('3. comparison');
  const again = await go({ ...controls, maxPages: 1 });
  const third = await go({ ...controls, maxPages: 1, ignoreSelectors: ['.skip-me', '#throws'] });
  assert.ok(again.run.comparison!.stillBroken.some(k => k.includes('#throws')));
  assert.ok(third.run.comparison!.notRetested.some(k => k.includes('#throws')), 'ignored item must not count as fixed');
  assert.ok(!third.run.comparison!.fixed.some(k => k.includes('#throws')));

  console.log('4. full mode');
  const full = await go({ ...controls, maxPages: 1, mode: 'full' });
  const f = verdicts(full.run);
  assert.equal(f['Save item'], 'working');
  assert.equal(f['Trash'], 'skipped');
  assert.equal(f['contact'], 'skipped');
  for (const kind of ['empty', 'invalid', 'valid']) assert.equal(f[`signup (${kind} input)`], 'working', kind);
  assert.deepEqual((await writes()).sort(), ['POST /api/save', 'POST /api/signup', 'POST /api/signup', 'POST /api/signup']);

  console.log('5. failing expectation, mobile, report');
  const bad = await go({ ...controls, maxPages: 1, viewport: 'mobile', testElements: false,
    expectations: [{ path: '/controls', click: '#dead', expect: { selector: '#out', textContains: 'Done' } }] });
  assert.equal(bad.run.issues.length, 1);
  assert.ok(bad.run.issues[0].shot && bad.run.issues[0].steps.length === 3);
  assert.ok(!toHtml({ ...bad.run, name: '<script>x</script>' }).includes('<script>'), 'report must escape text');

  console.log('6. command line');
  const cli = (...args: string[]) => spawnSync(process.execPath, [...process.execArgv, 'src/cli.ts', ...args, '--out', join(temp, 'out')], { encoding: 'utf8' });
  assert.equal(cli('--url', `${BASE}/about`, '--pages-only').status, 1); // the demo's menu links to broken pages
  assert.equal(cli('--url', BASE, '--full').status, 2);
  assert.equal(cli('--url', 'http://localhost:1', '--pages-only').status, 1);
  console.log('ALL CHECKS PASSED');
} finally {
  demo.kill();
  rmSync(temp, { recursive: true, force: true });
}
