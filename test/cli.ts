// Command line flags, exit codes and JUnit output.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BASE, demo } from './demo.ts';

const temp = mkdtempSync(join(tmpdir(), 'vqa-cli-'));
const cli = (...args: string[]) => {
  const r = spawnSync('npx', ['tsx', 'src/cli.ts', ...args, '--out', join(temp, 'out')], { encoding: 'utf8', env: { ...process.env, SITETESTER_DATA: join(temp, 'data') } });
  return { code: r.status, out: (r.stdout ?? '') + (r.stderr ?? '') };
};
try {
  // Bad input gives a clear message and exit code 2.
  for (const [args, text] of [[['--url', BASE, '--viewport', 'tv'], /Unknown viewport/], [['--url', BASE, '--fail-on', 'sometimes'], /--fail-on must be one of/],
    [['--url', BASE, '--max-pages', 'lots'], /--max-pages must be a whole number/], [['--url', BASE, '--speed', 'warp'], /--speed must be one of/],
    [['--url', BASE, '--expectations', join(temp, 'missing.json')], /was not found/]] as [string[], RegExp][]) {
    const r = cli(...args);
    assert.equal(r.code, 2, args.join(' ')); assert.match(r.out, text); if (!/not found/.test(r.out)) assert.match(r.out, /Usage:/);
  }
  assert.equal(cli('--help').code, 0);

  // Limits and ignore rules from the command line, spaces around viewport names are trimmed.
  const junitFile = join(temp, 'result.xml');
  const limited = cli('--url', `${BASE}/`, '--viewport', ' desktop , mobile ', '--max-pages', '2', '--max-depth', '1', '--ignore-path', '/c*', '--ignore-path', '/b', '--ignore-selector', '.skip-me', '--speed', 'fast', '--pages-only', '--junit', junitFile);
  assert.match(limited.out, /\[desktop\]/); assert.match(limited.out, /\[mobile\]/);
  const reports = readdirSync(join(temp, 'out')).filter(f => f.endsWith('.json')).map(f => JSON.parse(readFileSync(join(temp, 'out', f), 'utf8')));
  assert.equal(reports.length, 2, 'one report for each viewport');
  for (const run of reports) {
    const visited = run.pages.filter((p: any) => !['skipped', 'pending'].includes(p.status));
    assert.ok(visited.length <= 2, `--max-pages 2 was kept (${visited.length})`);
    assert.ok(visited.every((p: any) => !/^\/(b|c)/.test(new URL(p.url).pathname)), 'ignored paths were not visited');
  }
  const xml = readFileSync(junitFile, 'utf8');
  assert.equal((xml.match(/<testsuite /g) ?? []).length, 2, 'one JUnit suite for each viewport');
  assert.match(xml, /<testcase classname="[^"]*\.pages" name="\/"/);

  // --fail-on warnings: a slow page is a warning. It passes by default and fails when asked.
  const slow = ['--url', `${BASE}/to-slow`, '--pages-only', '--max-pages', '3', '--max-depth', '1'];
  assert.equal(cli(...slow).code, 0, 'a warning alone does not fail the run by default');
  assert.equal(cli(...slow, '--fail-on', 'warnings').code, 1, 'with --fail-on warnings it does');

  // An expectation file that cannot be met gives exit code 1 and a failure in the JUnit file.
  const rules = join(temp, 'rules.json');
  writeFileSync(rules, JSON.stringify([{ path: '/controls', click: '#add', expect: { selector: '#count', textContains: '999' } }]));
  const failing = join(temp, 'failing.xml');
  const r = cli('--url', `${BASE}/controls`, '--max-pages', '1', '--expectations', rules, '--junit', failing);
  assert.equal(r.code, 1, r.out);
  assert.match(readFileSync(failing, 'utf8'), /<failure message=/);

  // Console policy: flags, summary, exit codes and JUnit.
  const page = (name: string) => ['--url', `${BASE}/console/${name}`, '--pages-only', '--max-pages', '1', '--max-depth', '0'];
  const shown = cli(...page('error'));
  assert.equal(shown.code, 0, 'by default a console error only warns');
  assert.match(shown.out, /Console: 1 error/);
  assert.match(shown.out, /1x error: Load problem: price list is empty/, 'the top messages are printed');
  const written = shown.out.match(/-> (.+)\.html/)![1];
  assert.equal(JSON.parse(readFileSync(`${written}.json`, 'utf8')).consoleTotals.byLevel.error, 1, 'the JSON report has consoleTotals');

  const consoleXml = join(temp, 'console.xml');
  const failed = cli(...page('error'), '--fail-on-console', '--junit', consoleXml);
  assert.equal(failed.code, 1, failed.out);
  assert.match(failed.out, /FAILED because of console problems \(--console fail-errors\): 1 message on 1 page/);
  assert.match(readFileSync(consoleXml, 'utf8'), /<failure message="console error: Load problem: price list is empty/);

  assert.equal(cli(...page('error'), '--console', 'fail-errors', '--ignore-console', 'PRICE*empty').code, 0, 'an ignored message does not fail the run');
  assert.equal(cli(...page('error'), '--console', 'fail-errors', '--ignore-console', 'unrelated', '--ignore-console', 'price list').code, 0, 'the flag can be repeated');
  assert.equal(cli(...page('warn'), '--console', 'fail-errors').code, 0, 'a warning does not fail under fail-errors');
  assert.equal(cli(...page('warn'), '--console', 'fail-all').code, 1, 'but it does under fail-all');
  const off = cli(...page('exception'), '--console', 'off');
  assert.match(off.out, /Console: not recorded/);
  assert.equal(cli(...page('exception'), '--console', 'report').code, 1, 'a crash still fails the page under report, as before');
  assert.equal(off.code, 0, 'off: nothing is recorded, so nothing fails');
  const loud = cli(...page('error'), '--console', 'loud');
  assert.equal(loud.code, 2); assert.match(loud.out, /--console must be one of: off, report, fail-errors, fail-all/);
  const mixed = cli(...page('error'), '--console', 'report', '--fail-on-console');
  assert.equal(mixed.code, 2); assert.match(mixed.out, /cannot be combined/);
  console.log('Command line checks passed');
} finally { demo.kill(); }
