// Measures Verity-QA and prints numbers you can put on a CV. Every figure comes from a real run on this computer.
//   npm run stats            about 4 minutes: accuracy, speed, safety, code size
//   npm run stats -- --tests also runs the whole test suite and times it (adds several minutes)
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, extname } from 'node:path';
import { gzipSync } from 'node:zlib';

type Json = Record<string, any>;
const withTests = process.argv.includes('--tests');
const say = (s = '') => console.log(s);

// ---- 1. Start the demo website. It has faults planted on purpose, so the right answer is known. ----
const port: number = await new Promise((ok, no) => {
  const p = createServer().once('error', no).listen(0, '127.0.0.1', () => { const n = (p.address() as { port: number }).port; p.close(() => ok(n)); });
});
const demo = spawn(process.execPath, ['demo/site.mjs'], { stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, DEMO_PORT: String(port) } });
await new Promise((ok, no) => { demo.stdout.once('data', ok); demo.once('exit', no); });
const site = `http://127.0.0.1:${port}`; // not "localhost": on Windows that can resolve to ::1, where the demo is not listening
process.on('exit', () => demo.kill());
process.on('uncaughtException', e => { console.error(e instanceof Error ? e.message : e); process.exit(1); });

// ---- 2. Run the real command line tool, the same way a person or CI would. ----
async function scan(viewport: string): Promise<{ run: Json; seconds: number }> {
  const out = mkdtempSync(join(tmpdir(), 'vqa-stats-'));
  const start = Date.now();
  const child = spawn(process.execPath, [...process.execArgv, 'src/cli.ts', '--url', site, '--viewport', viewport, '--out', out, '--max-pages', '30', '--max-depth', '3'], { stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  child.stdout!.on('data', d => log += d);
  child.stderr!.on('data', d => log += d);
  await new Promise(done => child.once('exit', done));
  const seconds = (Date.now() - start) / 1000;
  const file = readdirSync(out).find(f => f.endsWith('.json'));
  if (!file) throw new Error(`The ${viewport} scan did not produce a report.\nWhat the scanner said:\n${log.trim() || '(nothing)'}`);
  const run = JSON.parse(readFileSync(join(out, file), 'utf8')) as Json;
  if (!(run.pages as Json[]).some(p => p.status !== 'skipped')) throw new Error(`The ${viewport} scan visited no pages, so the numbers would be meaningless.\nWhat the scanner said:\n${log.trim() || '(nothing)'}\nBlocked: ${JSON.stringify(run.blocked ?? null)}`);
  return { run, seconds };
}

const urlEnds = (u: string, tail: string) => new URL(u).pathname === tail;
const page = (run: Json, path: string) => (run.pages as Json[]).find(p => urlEnds(p.url, path));
const control = (run: Json, label: string) => (run.elements as Json[]).find(e => e.label === label || e.label.startsWith(label));

// The faults planted in demo/site.mjs, and how each should show up.
const planted: [string, (r: Json) => boolean][] = [
  ['Page that does not exist (404)', r => page(r, '/missing')?.status === 'failed'],
  ['Server error page (500)', r => page(r, '/server-error')?.status === 'failed'],
  ['Page that crashes with a script error', r => page(r, '/crash')?.status === 'failed'],
  ['Error written to the browser console', r => (page(r, '/console-error')?.consoleErrors ?? []).length > 0],
  ['Image that fails to load', r => (page(r, '/broken-image')?.failedRequests ?? []).length > 0],
  ['Background request that fails (HTTP 500)', r => (page(r, '/bad-api')?.failedRequests ?? []).length > 0],
  ['Button that throws an error when clicked', r => control(r, 'Throws error')?.verdict === 'broken'],
  ['Button that does nothing', r => control(r, 'Does nothing')?.verdict === 'no-effect'],
];
// Things that work. Flagging any of them would be a false alarm.
const healthy: [string, (r: Json) => boolean][] = [
  ...['/', '/about', '/app', '/routed'].map(p => [`Page ${p}`, (r: Json) => page(r, p)?.status !== 'passed' && page(r, p) !== undefined] as [string, (r: Json) => boolean]),
  ...['Show message', 'Show alert', 'Open modal', 'Go by script', 'Add', 'Agree'].map(l => [`Control “${l}”`, (r: Json) => ['broken', 'no-effect'].includes(control(r, l)?.verdict)] as [string, (r: Json) => boolean]),
];

say('Verity-QA stats. Scanning the demo website with the real tool…');
const runs: { viewport: string; run: Json; seconds: number }[] = [];
for (const viewport of ['desktop', 'desktop', 'tablet', 'mobile']) {
  process.stdout.write(`  ${viewport}${runs.some(r => r.viewport === viewport) ? ' (repeat)' : ''}… `);
  const r = await scan(viewport);
  runs.push({ viewport, ...r });
  say(`${r.seconds.toFixed(1)}s`);
}
const writes: string[] = JSON.parse(await (await fetch(`${site}/__writes`)).text());
demo.kill();

// ---- 3. Work out the numbers. ----
const first = runs[0].run;
const found = planted.filter(([, test]) => test(first));
const missed = planted.filter(([, test]) => !test(first)).map(([n]) => n);
const falseAlarms = healthy.filter(([, test]) => test(first)).map(([n]) => n);
const fingerprint = (run: Json) => JSON.stringify([...(run.issues as Json[]).map(i => i.key)].sort());
const repeatable = fingerprint(runs[0].run) === fingerprint(runs[1].run);
const sum = (f: (r: Json) => number) => runs.reduce((n, r) => n + f(r.run), 0);
const pagesVisited = sum(r => r.pages.filter((p: Json) => p.status !== 'skipped').length);
const controlsTried = sum(r => r.elements.filter((e: Json) => e.verdict !== 'skipped').length);
const blocked = sum(r => r.elements.filter((e: Json) => /^Dry run blocked/.test(e.detail ?? '')).length);
const totalSeconds = runs.reduce((n, r) => n + r.seconds, 0);
const perPage = runs[0].run.pages.filter((p: Json) => p.loadMs).map((p: Json) => p.loadMs as number);
const median = (a: number[]) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)] ?? 0;

// ---- 4. The size of the project. ----
const SKIP = new Set(['node_modules', 'data', 'reports', 'web-dist', '.git', 'dist']);
function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const full = join(dir, name);
    statSync(full).isDirectory() ? walk(full, out) : out.push(full);
  }
  return out;
}
const lines = (files: string[]) => files.reduce((n, f) => n + readFileSync(f, 'utf8').split('\n').length, 0);
const code = (dir: string, exts: string[]) => existsSync(dir) ? walk(dir).filter(f => exts.includes(extname(f))) : [];
const server = code('src', ['.ts']);
const ui = code('web/src', ['.ts', '.tsx', '.css']);
const tests = code('test', ['.ts']);
const testFilesInSuite = (JSON.parse(readFileSync('package.json', 'utf8')).scripts.test as string).split('&&').length;
const gitCount = spawnSync('git', ['rev-list', '--count', 'HEAD'], { encoding: 'utf8' });
let bundle = '';
if (existsSync('web-dist/assets')) {
  const files = readdirSync('web-dist/assets').filter(f => /\.(js|css)$/.test(f));
  const raw = files.reduce((n, f) => n + statSync(join('web-dist/assets', f)).size, 0);
  const zipped = files.reduce((n, f) => n + gzipSync(readFileSync(join('web-dist/assets', f))).length, 0);
  bundle = `${Math.round(raw / 1024)} KB, ${Math.round(zipped / 1024)} KB gzipped`;
}

// ---- 5. Optional: the whole test suite. ----
let suite = '';
if (withTests) {
  say('Running the whole test suite. This takes a while…');
  const t = Date.now();
  const r = spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['test'], { stdio: 'ignore', shell: process.platform === 'win32' });
  suite = r.status === 0 ? `all ${testFilesInSuite} test files passed in ${((Date.now() - t) / 60000).toFixed(1)} minutes` : 'FAILED. Fix the tests before quoting numbers';
}

// ---- 6. Print and save. ----
const pct = (a: number, b: number) => `${Math.round((a / b) * 100)}%`;
const lines_: string[] = [
  `Detection        ${found.length} of ${planted.length} planted faults found (${pct(found.length, planted.length)})${missed.length ? `. Missed: ${missed.join('; ')}` : ''}`,
  `False alarms     ${falseAlarms.length} of ${healthy.length} healthy pages and controls flagged${falseAlarms.length ? `: ${falseAlarms.join(', ')}` : ''}`,
  `Repeatability    ${repeatable ? 'two desktop scans gave identical findings' : 'two desktop scans gave DIFFERENT findings'}`,
  `Safe mode        ${writes.length} data-sending requests reached the site while ${blocked} were blocked`,
  `Coverage         ${pagesVisited} pages and ${controlsTried} controls tested across 3 screen sizes (4 scans)`,
  `Speed            ${(totalSeconds / runs.length).toFixed(1)}s per scan on average, ${(pagesVisited / (totalSeconds / 60)).toFixed(0)} pages/min, ${(controlsTried / (totalSeconds / 60)).toFixed(0)} controls/min`,
  `Page load        median ${median(perPage)} ms per page measured`,
  `Code             ${server.length} server files (${lines(server).toLocaleString()} lines), ${ui.length} interface files (${lines(ui).toLocaleString()} lines), ${tests.length} test files (${lines(tests).toLocaleString()} lines)`,
  `Tests            ${testFilesInSuite} test files in the suite${suite ? `: ${suite}` : ' (run with --tests to time them)'}`,
  ...(bundle ? [`Interface size   ${bundle}`] : []),
  ...(gitCount.status === 0 ? [`Commits          ${gitCount.stdout.trim()}`] : []),
];
say('\n==== Results ====');
for (const l of lines_) say(l);
mkdirSync('reports', { recursive: true });
writeFileSync('reports/stats.json', JSON.stringify({ at: new Date().toISOString(), lines: lines_, scans: runs.map(r => ({ viewport: r.viewport, seconds: r.seconds })) }, null, 2));
say('\nSaved to reports/stats.json. Paste the Results block into the chat and I will turn it into resume bullets.');
process.exit(0);
