// Writes a run as JUnit XML, which most CI systems can show as a list of passed and failed tests.
import type { Run } from './report.ts';
import { consoleOf, describeConsole, failingConsole } from './console.ts';

const esc = (v: unknown) => String(v ?? '').replace(/[<>&"']/g, c => `&#${c.charCodeAt(0)};`).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '');
const path = (url: string) => { try { const u = new URL(url); return u.pathname + u.search + u.hash; } catch { return url; } };

export function suiteOf(run: Run, viewport: string): string {
  const cases: string[] = [];
  let failures = 0, skipped = 0;
  const add = (cls: string, name: string, state: 'pass' | 'fail' | 'skip', text = '', more: { failures?: string[]; stderr?: string } = {}) => {
    const failed = state === 'fail' || !!more.failures?.length;
    if (failed) failures++;
    if (state === 'skip') skipped++;
    const body = [
      state === 'fail' && (text || !more.failures?.length) ? `<failure message="${esc(text)}"/>` : '',
      ...(more.failures ?? []).map(f => `<failure message="${esc(f)}"/>`),
      state === 'skip' ? `<skipped message="${esc(text)}"/>` : '',
      state === 'pass' && text && !failed ? `<system-out>${esc(text)}</system-out>` : '',
      more.stderr ? `<system-err>${esc(more.stderr)}</system-err>` : '',
    ].join('');
    cases.push(`    <testcase classname="${esc(cls)}" name="${esc(name)}">${body}</testcase>`);
  };
  const policy = run.consolePolicy ?? 'report';
  for (const p of run.pages) {
    const note = [p.httpStatus && p.httpStatus >= 400 ? `HTTP ${p.httpStatus}` : '', p.note, ...p.exceptions, ...p.consoleErrors, ...p.failedRequests].filter(Boolean).join('; ');
    // With a 'fail-' policy every failing console entry is its own failure. Otherwise console text is only extra output.
    const failing = failingConsole(policy, consoleOf(p));
    const state = p.status === 'failed' ? 'fail' : p.status === 'skipped' || p.status === 'pending' ? 'skip' : 'pass';
    add(`${run.name}.pages`, path(p.url), state, p.status === 'warning' ? `Warning: ${note || p.perf?.rating || 'needs a look'}` : note, {
      failures: failing.map(describeConsole),
      stderr: policy === 'off' ? undefined : consoleOf(p).filter(e => !failing.includes(e)).map(describeConsole).join('\n') || undefined,
    });
  }
  for (const e of run.elements) {
    add(`${run.name}.controls`, `${path(e.url)} ${e.kind}: ${e.label}`,
      e.verdict === 'broken' ? 'fail' : e.verdict === 'skipped' || e.verdict === 'not-verified' ? 'skip' : 'pass', e.verdict === 'no-effect' ? `No effect: ${e.detail}` : e.detail);
  }
  return `  <testsuite name="${esc(`${run.name} [${viewport}]`)}" tests="${cases.length}" failures="${failures}" skipped="${skipped}">\n${cases.join('\n')}\n  </testsuite>`;
}

export const junit = (suites: string[]) => `<?xml version="1.0" encoding="UTF-8"?>\n<testsuites>\n${suites.join('\n')}\n</testsuites>\n`;
