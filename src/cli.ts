// Command line use, for example in CI. Exit code: 0 no failures, 1 failures found, 2 could not run.
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { prepare, type Job } from './runner.ts';
import { projects, settings, sessionFile } from './store.ts';
import { toHtml } from './report.ts';
import { VIEWPORTS, type ViewportName } from './types.ts';

const usage = `Usage: npm run cli -- (--url <address> | --project <name> | --all) [options]
  --viewport desktop,tablet,mobile   default desktop
  --out <folder>                     where to write HTML and JSON reports (default reports)
  --pages-only                       do not try buttons and forms
  --full --yes                       really submit forms and allow write requests`;

async function main() {
  const { values: a } = parseArgs({ options: {
    url: { type: 'string' }, project: { type: 'string' }, all: { type: 'boolean' },
    viewport: { type: 'string', default: 'desktop' }, out: { type: 'string', default: 'reports' },
    'pages-only': { type: 'boolean' }, full: { type: 'boolean' }, yes: { type: 'boolean' },
  } });
  if (a.full && !a.yes) throw new Error('Full mode changes real data. Add --yes to confirm.');
  const viewports = a.viewport!.split(',') as ViewportName[];
  if (viewports.some(v => !Object.hasOwn(VIEWPORTS, v))) throw new Error(usage);

  const saved = await projects();
  const targets = a.url ? [{ name: a.url, id: undefined, ...settings({ url: a.url }) }]
    : a.all ? saved
    : saved.filter(p => p.name === a.project || p.id === a.project);
  if (!targets.length) throw new Error(a.project ? `No project called ${a.project}` : usage);

  await mkdir(a.out!, { recursive: true });
  let exit = 0;
  for (const target of targets) {
    for (const viewport of viewports) {
      const job: Job = { name: target.name, project: target.id, options: {
        ...target, viewport, speed: 'fast', mode: a.full ? 'full' : 'dry', testElements: !a['pages-only'],
        storageState: target.id && existsSync(sessionFile(target.id)) ? sessionFile(target.id) : undefined,
      } };
      const run = await prepare(job, () => {}).execute();
      const file = join(a.out!, `${run.key}-${viewport}`);
      await writeFile(`${file}.json`, JSON.stringify(run, null, 2));
      await writeFile(`${file}.html`, toHtml(run));
      console.log(`${target.name} [${viewport}]: ${run.error ?? `${run.issues.length} failure(s)`} -> ${file}.html`);
      for (const i of run.issues) console.log(`  FAIL ${i.page} ${i.element}`);
      // A run that could not start is not a pass. An unreachable page counts as a failure.
      if (run.error || !run.pages.length) exit = 2;
      else if (run.issues.length && exit === 0) exit = 1;
    }
  }
  process.exitCode = exit;
}

main().catch(e => { console.error(e.message); process.exitCode = 2; });
