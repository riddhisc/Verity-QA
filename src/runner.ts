// One complete test of one site at one screen size, saved with its comparison.
import { createHash } from 'node:crypto';
import { Crawler } from './crawler.ts';
import { summarise, compare, type Run } from './report.ts';
import { saveRun, runIds, loadRun, slug } from './store.ts';
import type { Options, Emit } from './types.ts';

export interface Job { name: string; project?: string; options: Options }

export function prepare(job: Job, emit: Emit) {
  const { options } = job;
  const crawler = new Crawler(options, emit);
  const execute = async (): Promise<Run> => {
    const startedAt = new Date().toISOString();
    let error: string | undefined;
    try { await crawler.run(); }
    catch (e) { error = (e as Error).message.split('\n')[0]; }
    // Without a project name, runs are grouped by address.
    const key = job.project ?? slug(`url-${createHash('sha1').update(options.url).digest('hex').slice(0, 12)}`);
    const pages = crawler.results, elements = crawler.elements;
    const run: Run = {
      key, id: `${startedAt.replace(/[:.]/g, '-')}-${options.viewport}`, name: job.name, url: options.url,
      description: options.description || undefined,
      viewport: options.viewport, mode: options.mode, startedAt, error,
      completed: !error && !crawler.wasStopped,
      ...summarise(pages, elements, options.consolePolicy), consolePolicy: options.consolePolicy ?? 'report', pages, elements, blocked: crawler.blocked,
    };
    for (const id of await runIds(key)) {
      const before = await loadRun<Run>(key, id);
      if (before?.completed && before.url === run.url && before.viewport === run.viewport && before.mode === run.mode) {
        run.comparison = compare(run, before);
        break;
      }
    }
    await saveRun(key, run.id, run);
    return run;
  };
  return { crawler, execute };
}
