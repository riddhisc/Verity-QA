// Speed analysis, extra crawl rules and the GitHub verdicts. GitHub is imitated, so no network is needed.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { Crawler } from '../src/crawler.ts';
import { GithubScan, parseGithubTarget, analyseWorkflow, type RawRun } from '../src/github.ts';

const BASE = 'http://localhost:4100';
const demo = spawn(process.execPath, ['demo/site.mjs'], { stdio: ['ignore', 'pipe', 'inherit'] });
await new Promise(r => demo.stdout.once('data', r));
try {
  console.log('1. speed');
  const logs: string[] = [];
  const crawler = new Crawler({ url: `${BASE}/to-slow`, maxPages: 3, maxDepth: 1, maxElements: 5, speed: 'fast', mode: 'dry', testElements: false,
    viewport: 'desktop', ignorePaths: [], ignoreSelectors: [], expectations: [] }, (t, d) => { if (t === 'log') logs.push(d as string); });
  await crawler.run();
  const slow = crawler.results.find(r => r.url === `${BASE}/slow`)!;
  assert.equal(slow.status, 'warning');
  assert.equal(slow.perf!.rating, 'slow');
  assert.ok(slow.perf!.loadMs >= 3400 && slow.perf!.loadMs < 6000, String(slow.perf!.loadMs));
  assert.ok(slow.perf!.suggestions.length > 0);
  assert.ok(!logs.includes(`Opening ${BASE}/slow`), 'a slow page was loaded twice');
  assert.ok(crawler.results.some(r => r.url === `${BASE}/about`), 'data-href link not found');

  console.log('2. github');
  assert.deepEqual(parseGithubTarget('https://github.com/acme/api.git'), { owner: 'acme', repo: 'api' });
  assert.ok('error' in parseGithubTarget('https://evil.example/acme'));
  const at = (n: number, conclusion: string): RawRun => ({ id: n, workflow_id: 1, head_branch: 'main', event: 'push', status: 'completed',
    conclusion, created_at: new Date(Date.now() - n * 3_600_000).toISOString(), html_url: 'https://github.com/acme/api/actions/runs/' + n });
  assert.equal(analyseWorkflow([at(1, 'failure'), at(2, 'success')], [], true, 'main').verdict, 'rerun');
  assert.equal(analyseWorkflow([at(1, 'failure'), at(2, 'failure'), at(3, 'failure')], [], true, 'main').verdict, 'fix');
  assert.equal(analyseWorkflow([at(1, 'success')], [], true, 'main').verdict, 'ok');

  const real = globalThis.fetch;
  const asked: string[] = [];
  globalThis.fetch = (async (input: string) => {
    asked.push(String(input));
    const body = String(input).includes('/jobs') ? { jobs: [{ name: 'test', conclusion: 'failure', steps: [{ name: 'Run tests', conclusion: 'failure' }] }] }
      : String(input).includes('/actions/runs') ? { workflow_runs: [at(1, 'failure'), at(2, 'success')] }
      : [{ name: 'api', full_name: 'acme/api', html_url: 'https://github.com/acme/api', default_branch: 'main', fork: false, archived: false }];
    return new Response(JSON.stringify(body));
  }) as typeof fetch;
  const scan = new GithubScan({ owner: 'acme' }, { maxRepos: 5, includeForks: false }, { onRepo() {}, onRun() {} }, undefined);
  await scan.start();
  globalThis.fetch = real;
  assert.equal(scan.run.status, 'finished');
  assert.equal(scan.repos.get('acme/api')!.workflows[0].failedJobs[0].failedStep, 'Run tests');
  assert.ok(asked.every(u => u.startsWith('https://api.github.com/')));
  console.log('ALL FEATURE CHECKS PASSED');
} finally { demo.kill(); }
