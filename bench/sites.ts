// Scans a list of real websites on three screen sizes and averages the results.
//   npm run stats:sites                     all sites, all three screen sizes (20 to 40 minutes)
//   npm run stats:sites -- --quick          first 4 sites only, to try it out
//   npm run stats:sites -- --sites my.json  your own list, same format as bench/sites.json
// A site that cannot be reached is reported and left out of the averages, never counted as a result.
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

type Json = Record<string, any>;
const args = process.argv.slice(2);
const quick = args.includes('--quick');
const listFile = args.includes('--sites') ? args[args.indexOf('--sites') + 1] : 'bench/sites.json';
let sites: string[] = (JSON.parse(readFileSync(listFile, 'utf8')).sites as string[]);
if (quick) sites = sites.slice(0, 4);
const VIEWPORTS = ['desktop', 'tablet', 'mobile'] as const;
const LIMIT_MS = 5 * 60_000; // one scan never runs longer than this

type Scan = { site: string; viewport: string; ok: boolean; why?: string; seconds: number; pages: number; controls: number; findings: number; loadMs: number[]; completed: boolean };

async function scan(site: string, viewport: string): Promise<Scan> {
  const out = mkdtempSync(join(tmpdir(), 'vqa-sites-'));
  const t = Date.now();
  const child = spawn(process.execPath, [...process.execArgv, 'src/cli.ts', '--url', site, '--viewport', viewport, '--out', out, '--max-pages', '10', '--max-depth', '2', '--max-elements', '10'], { stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  child.stdout!.on('data', d => log += d);
  child.stderr!.on('data', d => log += d);
  const timer = setTimeout(() => child.kill(), LIMIT_MS);
  await new Promise(done => child.once('exit', done));
  clearTimeout(timer);
  const seconds = (Date.now() - t) / 1000;
  const bad = (why: string): Scan => ({ site, viewport, ok: false, why, seconds, pages: 0, controls: 0, findings: 0, loadMs: [], completed: false });
  const file = readdirSync(out).find(f => f.endsWith('.json'));
  if (!file) return bad(log.trim().split('\n')[0] || 'no report');
  const run = JSON.parse(readFileSync(join(out, file), 'utf8')) as Json;
  const pages = (run.pages as Json[]).filter(p => p.status !== 'skipped');
  if (!pages.length || pages.every(p => p.status === 'failed' && !p.httpStatus)) return bad('the site could not be opened');
  return {
    site, viewport, ok: true, seconds, completed: run.completed === true,
    pages: pages.length,
    controls: (run.elements as Json[]).filter(e => e.verdict !== 'skipped').length,
    findings: (run.issues as Json[]).length,
    loadMs: pages.map(p => p.loadMs).filter((n): n is number => typeof n === 'number'),
  };
}

console.log(`Scanning ${sites.length} websites on ${VIEWPORTS.length} screen sizes (safe mode, nothing is submitted)…`);
const scans: Scan[] = [];
for (const site of sites) {
  for (const viewport of VIEWPORTS) {
    process.stdout.write(`  ${site} [${viewport}] … `);
    const s = await scan(site, viewport);
    scans.push(s);
    console.log(s.ok ? `${s.pages} pages, ${s.controls} controls, ${s.findings} findings, ${s.seconds.toFixed(0)}s` : `SKIPPED (${s.why})`);
  }
}

const good = scans.filter(s => s.ok);
if (!good.length) { console.error('No site could be scanned, so there is nothing to average. Check your internet connection.'); process.exit(1); }
const mean = (a: number[]) => a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0;
const sorted = (a: number[]) => [...a].sort((x, y) => x - y);
const pct95 = (a: number[]) => sorted(a)[Math.min(a.length - 1, Math.floor(a.length * 0.95))] ?? 0;
const reached = new Set(good.map(s => s.site));
const loads = good.flatMap(s => s.loadMs);

const rows = VIEWPORTS.map(v => {
  const g = good.filter(s => s.viewport === v);
  return { screen: v, scans: g.length, seconds: mean(g.map(s => s.seconds)), pages: mean(g.map(s => s.pages)), controls: mean(g.map(s => s.controls)), loadMs: mean(g.flatMap(s => s.loadMs)), findings: mean(g.map(s => s.findings)) };
});

const out: string[] = [
  `Websites         ${reached.size} of ${sites.length} reached and scanned (${scans.length - good.length} scans skipped)`,
  `Scans            ${good.length} completed scans across 3 screen sizes, ${good.reduce((n, s) => n + s.pages, 0)} pages and ${good.reduce((n, s) => n + s.controls, 0)} controls tested`,
  `Finished         ${Math.round((good.filter(s => s.completed).length / good.length) * 100)}% of scans ran to the end without stopping`,
  `Per scan         avg ${mean(good.map(s => s.seconds)).toFixed(0)}s, ${mean(good.map(s => s.pages)).toFixed(1)} pages, ${mean(good.map(s => s.controls)).toFixed(1)} controls, ${mean(good.map(s => s.findings)).toFixed(1)} findings`,
  `Page load        avg ${Math.round(mean(loads))} ms, median ${Math.round(sorted(loads)[Math.floor(loads.length / 2)] ?? 0)} ms, 95th percentile ${Math.round(pct95(loads))} ms (measured on ${loads.length} page loads)`,
  '',
  'By screen size   scans | avg scan time | avg pages | avg controls | avg page load | avg findings',
  ...rows.map(r => `  ${r.screen.padEnd(14)} ${String(r.scans).padStart(5)} | ${(r.seconds.toFixed(0) + 's').padStart(13)} | ${r.pages.toFixed(1).padStart(9)} | ${r.controls.toFixed(1).padStart(12)} | ${(Math.round(r.loadMs) + ' ms').padStart(13)} | ${r.findings.toFixed(1).padStart(12)}`),
];
const skipped = scans.filter(s => !s.ok);
if (skipped.length) out.push('', 'Skipped          ' + skipped.map(s => `${new URL(s.site).host} [${s.viewport}]: ${s.why}`).join('; '));
console.log('\n==== Results across real websites ====');
for (const l of out) console.log(l);
mkdirSync('reports', { recursive: true });
writeFileSync('reports/stats-sites.json', JSON.stringify({ at: new Date().toISOString(), summary: out, scans }, null, 2));
console.log('\nSaved to reports/stats-sites.json. Paste the Results block into the chat.');
process.exit(0);
