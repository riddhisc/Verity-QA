// Command line use, for example in CI. Exit code: 0 no failures, 1 failures found, 2 could not run.
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { prepare, type Job } from './runner.ts';
import { projects, settings, loadSession } from './store.ts';
import { toHtml } from './report.ts';
import { junit, suiteOf } from './junit.ts';
import { VIEWPORTS, type ViewportName } from './types.ts';

const usage = `Usage: npm run cli -- (--url <address> | --project <name> | --all) [options]
  --viewport desktop,tablet,mobile   default desktop
  --out <folder>                     where to write HTML and JSON reports (default reports)
  --pages-only                       do not try buttons and forms
  --max-pages <n>                    most pages to visit (1 to 500)
  --max-depth <n>                    how many clicks away from the start page (0 to 10)
  --max-elements <n>                 most controls to try per page (1 to 200)
  --ignore-path <rule>               skip pages whose address starts like this (* is a wildcard). Can be repeated
  --ignore-selector <css>            skip controls that match this CSS selector. Can be repeated
  --expectations <file.json>         a JSON list of "click this, expect that" rules
  --fail-on failures|warnings        what gives exit code 1 (default failures)
  --junit <file.xml>                 also write the results as JUnit XML
  --speed slow|normal|fast           how fast to click (default fast)
  --full --yes                       really submit forms and allow write requests
Exit code: 0 no failures, 1 failures (or warnings with --fail-on warnings), 2 could not run.`;

const choice = <T extends string>(name: string, value: string | undefined, allowed: readonly T[], fallback: T): T => {
  const v = (value ?? fallback).trim();
  if (!(allowed as readonly string[]).includes(v)) throw new Error(`${name} must be one of: ${allowed.join(', ')}.\n\n${usage}`);
  return v as T;
};

async function main() {
  const { values: a } = parseArgs({ options: {
    url: { type: 'string' }, project: { type: 'string' }, all: { type: 'boolean' },
    viewport: { type: 'string', default: 'desktop' }, out: { type: 'string', default: 'reports' },
    'pages-only': { type: 'boolean' }, full: { type: 'boolean' }, yes: { type: 'boolean' }, help: { type: 'boolean' },
    'max-pages': { type: 'string' }, 'max-depth': { type: 'string' }, 'max-elements': { type: 'string' },
    'ignore-path': { type: 'string', multiple: true }, 'ignore-selector': { type: 'string', multiple: true },
    expectations: { type: 'string' }, 'fail-on': { type: 'string' }, junit: { type: 'string' }, speed: { type: 'string' },
  } });
  if (a.help) { console.log(usage); return; }
  if (a.full && !a.yes) throw new Error('Full mode changes real data. Add --yes to confirm.');
  const viewports = a.viewport!.split(',').map(v => v.trim()).filter(Boolean) as ViewportName[];
  if (!viewports.length || viewports.some(v => !Object.hasOwn(VIEWPORTS, v))) throw new Error(`Unknown viewport. Use desktop, tablet or mobile.\n\n${usage}`);
  const failOn = choice('--fail-on', a['fail-on'], ['failures', 'warnings'] as const, 'failures');
  const speed = choice('--speed', a.speed, ['slow', 'normal', 'fast'] as const, 'fast');
  const number = (name: string, v: string | undefined) => {
    if (v === undefined) return undefined;
    if (!/^\d+$/.test(v.trim())) throw new Error(`${name} must be a whole number.\n\n${usage}`);
    return Number(v);
  };
  // Settings given on the command line replace the saved ones for this run only.
  const overrides: Record<string, unknown> = {};
  for (const [flag, key] of [['max-pages', 'maxPages'], ['max-depth', 'maxDepth'], ['max-elements', 'maxElements']] as const) {
    const n = number(`--${flag}`, a[flag]);
    if (n !== undefined) overrides[key] = n;
  }
  if (a['ignore-path']) overrides.ignorePaths = a['ignore-path'];
  if (a['ignore-selector']) overrides.ignoreSelectors = a['ignore-selector'];
  if (a.expectations) {
    if (!existsSync(a.expectations)) throw new Error(`The expectations file was not found: ${a.expectations}`);
    try { overrides.expectations = JSON.parse(await readFile(a.expectations, 'utf8')); }
    catch { throw new Error(`The expectations file is not valid JSON: ${a.expectations}`); }
  }

  const saved = await projects();
  const chosen = a.url ? [{ name: a.url, id: undefined, ...settings({ url: a.url }) }]
    : a.all ? saved
    : saved.filter(p => p.name === a.project || p.id === a.project);
  if (!chosen.length) throw new Error(a.project ? `No project called ${a.project}` : usage);
  const targets = chosen.map(t => ({ ...t, ...settings({ ...t, ...overrides }) }));
  const suites: string[] = [];

  await mkdir(a.out!, { recursive: true });
  let exit = 0;
  for (const target of targets) {
    for (const viewport of viewports) {
      const job: Job = { name: target.name, project: target.id, options: {
        ...target, viewport, speed, mode: a.full ? 'full' : 'dry', testElements: !a['pages-only'],
        storageState: await loadSession(target.id),
      } };
      const run = await prepare(job, () => {}).execute();
      const file = join(a.out!, `${run.key}-${viewport}`);
      await writeFile(`${file}.json`, JSON.stringify(run, null, 2));
      await writeFile(`${file}.html`, toHtml(run));
      console.log(`${target.name} [${viewport}]: ${run.error ?? `${run.issues.length} failure(s)`} -> ${file}.html`);
      for (const i of run.issues) console.log(`  FAIL ${i.page} ${i.element}`);
      // A run that could not start is not a pass. An unreachable page counts as a failure.
      suites.push(suiteOf(run, viewport));
      const warned = failOn === 'warnings' && run.pages.some(p => p.status === 'warning');
      if (run.error || !run.pages.length) exit = 2;
      else if ((run.issues.length || warned) && exit === 0) exit = 1;
    }
  }
  if (a.junit) { await mkdir(dirname(a.junit), { recursive: true }); await writeFile(a.junit, junit(suites)); }
  process.exitCode = exit;
}

main().catch(e => { console.error(e.message); process.exitCode = 2; });
