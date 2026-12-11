import type { PageResult, ElementResult, ViewportName, Mode, ConsolePolicy } from './types.ts';
import { consoleOf, failingConsole, describeConsole, consoleKey, consoleTotals, groupConsole, type ConsoleGroup } from './console.ts';

export interface Issue { key: string; page: string; element: string; error: string; steps: string[]; shot?: string }
export interface Run {
  key: string; id: string; name: string; url: string; viewport: ViewportName; mode: Mode;
  startedAt: string; completed: boolean; error?: string; description?: string;
  /** What the run did with console problems. Runs saved before this existed used 'report'. */
  consolePolicy?: ConsolePolicy;
  totals: { pages: Record<string, number>; elements: Record<string, number> };
  issues: Issue[];
  /** Keys of everything that was checked successfully, used to tell "fixed" from "not retested". */
  okKeys: string[];
  /** Console messages by level for the whole run. Missing in runs saved before console capture. */
  consoleTotals?: ReturnType<typeof consoleTotals>;
  comparison?: { previous: string; new: string[]; stillBroken: string[]; fixed: string[]; notRetested: string[]; consoleNew?: string[]; consoleFixed?: string[] };
  pages: PageResult[]; elements: ElementResult[]; blocked: string[];
}

const path = (url: string) => { const u = new URL(url); return u.pathname + u.search + u.hash; };
const pageKey = (p: PageResult) => `page ${path(p.url)}`;
/** Uses the stable key when there is one. Runs saved before it existed fall back to the selector, as before. */
const elementKey = (e: ElementResult) => e.stableKey ? `${e.kind} ${path(e.url)} ${e.stableKey}` : `${e.kind} ${path(e.url)} ${e.selector} ${e.label}`;
const count = (list: string[]) => list.reduce<Record<string, number>>((all, s) => ({ ...all, [s]: (all[s] ?? 0) + 1 }), {});

export function summarise(pages: PageResult[], elements: ElementResult[], policy: ConsolePolicy = 'report') {
  const issues: Issue[] = [
    ...pages.filter(p => p.status === 'failed').map(p => ({
      key: pageKey(p), page: p.url, element: '(page load)', shot: p.shot,
      error: [p.httpStatus && p.httpStatus >= 400 ? `HTTP ${p.httpStatus}` : '', p.note, ...p.exceptions, ...p.consoleErrors, ...p.failedRequests, ...failingConsole(policy, consoleOf(p)).map(describeConsole)].filter(Boolean).join('; '),
      steps: p.parent ? [`Open ${p.parent}`, `Click '${p.label || p.url}'`] : [`Open ${p.url}`],
    })),
    ...elements.filter(e => e.verdict === 'broken').map(e => ({
      key: elementKey(e), page: e.url, element: `${e.kind}: ${e.label}`, error: e.detail, steps: e.steps, shot: e.shot,
    })),
  ];
  return {
    issues,
    okKeys: [
      ...pages.filter(p => p.status === 'passed' || p.status === 'warning').map(pageKey),
      ...elements.filter(e => e.verdict === 'working').map(elementKey),
    ],
    totals: { pages: count(pages.map(p => p.status)), elements: count(elements.map(e => e.verdict)) },
    consoleTotals: consoleTotals(pages),
  };
}

/** Every console problem that counts (ignored ones do not), as "level text (source:line)", keyed by level, text, source and line. */
function consoleLabels(pages: PageResult[]) {
  const map = new Map<string, string>();
  for (const p of pages) for (const e of consoleOf(p)) {
    if (e.ignored) continue;
    map.set(consoleKey(e), `${e.level}: ${e.text}${e.source ? ` (${e.source}${e.line ? ':' + e.line : ''})` : ''}`);
  }
  return map;
}

export function compare(now: Run, before: Run): Run['comparison'] {
  // Runs saved before console capture have nothing to compare, so they must not make every message look new.
  const hadConsole = (before.pages ?? []).some(p => p.console !== undefined);
  const nowConsole = consoleLabels(now.pages), beforeConsole = consoleLabels(before.pages ?? []);
  const broken = new Set(now.issues.map(i => i.key));
  const old = before.issues.map(i => i.key);
  const ok = new Set(now.okKeys);
  return {
    previous: before.id,
    new: [...broken].filter(k => !old.includes(k)),
    stillBroken: [...broken].filter(k => old.includes(k)),
    fixed: old.filter(k => !broken.has(k) && ok.has(k)),
    notRetested: old.filter(k => !broken.has(k) && !ok.has(k)),
    ...(hadConsole ? {
      consoleNew: [...nowConsole].filter(([k]) => !beforeConsole.has(k)).map(([, v]) => v),
      consoleFixed: [...beforeConsole].filter(([k]) => !nowConsole.has(k)).map(([, v]) => v),
    } : {}),
  };
}

const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const list = (items: string[]) => items.length ? `<ul>${items.map(i => `<li>${esc(i)}</li>`).join('')}</ul>` : '<p>None</p>';
const totals = (t: Record<string, number>) => Object.entries(t).map(([k, v]) => `${v} ${k}`).join(', ') || 'none';

/** A collapsed block with a count, so long lists do not push the failures out of sight. */
const fold = (title: string, items: string[], note = '') =>
  `<details><summary><b>${esc(title)} (${items.length})</b></summary>${note ? `<p>${esc(note)}</p>` : ''}${items.length ? `<ul>${items.join('')}</ul>` : '<p>None</p>'}</details>`;

/** Everything that is not a failure but still deserves a look: warnings, no effect, not verified, and every page. */
function extraSections(run: Run): string {
  const pages = run.pages ?? [], elements = run.elements ?? [];
  const control = (e: ElementResult) => `<li><b>${esc(e.kind)}: ${esc(e.label)}</b> on ${esc(path(e.url))}<br>${esc(e.detail)}</li>`;
  const rows = pages.map(p => `<tr><td>${esc(path(p.url))}</td><td>${esc(p.status)}</td><td>${esc(p.httpStatus ?? '')}</td><td>${p.loadMs == null ? '' : esc((p.loadMs / 1000).toFixed(1)) + ' s'}</td></tr>`).join('');
  return [
    fold('Warnings', pages.filter(p => p.status === 'warning').map(p => `<li><b>${esc(path(p.url))}</b><br>${esc([p.note, p.perf ? `${p.perf.rating} to load` : ''].filter(Boolean).join('; ') || 'Needs a look')}</li>`)),
    fold('No effect', elements.filter(e => e.verdict === 'no-effect').map(control), 'These controls were used but nothing visibly happened. Check them by hand.'),
    fold('Not verified', elements.filter(e => e.verdict === 'not-verified').map(control), 'These could not be checked automatically, for example because a dry run stopped a form from sending.'),
    `<details><summary><b>Pages (${pages.length})</b></summary><table><tr><th>Page</th><th>Result</th><th>HTTP</th><th>Load time</th></tr>${rows}</table></details>`,
  ].join('\n');
}

const LEVEL_TEXT: Record<string, string> = { error: 'Console errors', warning: 'Console warnings', exception: 'Script crashes', rejection: 'Unhandled promise errors', violation: 'Browser warnings', issue: 'Browser issues' };

/** One message, grouped across pages. All text comes from the tested site, so it is escaped. */
function consoleItem(g: ConsoleGroup): string {
  const where = g.source ? `${g.source}${g.line ? ':' + g.line : ''}` : '';
  return `<li><b>${esc(LEVEL_TEXT[g.level] ?? g.level)}${g.count > 1 ? `, seen ${g.count} times` : ''}</b><br>${esc(g.text)}
<br><small>${g.pages.length} page${g.pages.length === 1 ? '' : 's'}: ${esc(g.pages.slice(0, 5).map(path).join(', '))}${g.pages.length > 5 ? ` and ${g.pages.length - 5} more` : ''}${where ? `<br>Source: ${esc(where)}` : ''}${g.control ? `<br>First seen while testing: ${esc(g.control)}` : ''}</small>${g.stack ? `<details><summary>Stack</summary><pre>${esc(g.stack)}</pre></details>` : ''}</li>`;
}

/** "Console and script problems": totals by level, then the messages. Empty for runs saved before console capture. */
function consoleSection(run: Run): string {
  const pages = run.pages ?? [];
  if (!pages.some(p => p.console !== undefined)) return '';
  const t = run.consoleTotals ?? consoleTotals(pages);
  const groups = groupConsole(pages);
  const live = groups.filter(g => !g.ignored), ignored = groups.filter(g => g.ignored);
  const levels = Object.entries(t.byLevel).filter(([, n]) => n).map(([k, n]) => `${n} ${LEVEL_TEXT[k].toLowerCase()}`).join(', ') || 'none';
  const policy = run.consolePolicy ?? 'report';
  return `<h2>Console and script problems</h2>
<p><b>Found:</b> ${esc(levels)}${t.ignored ? `. ${t.ignored} more ignored` : ''}${t.dropped ? `. ${t.dropped} not listed because a page had over 100 different messages` : ''}<br><b>Setting:</b> ${esc({ off: 'console not recorded', report: 'shown in the report, errors only warn', 'fail-errors': 'errors and crashes fail the page', 'fail-all': 'any console message fails the page' }[policy])}</p>
${live.length ? `<ul>${live.map(consoleItem).join('')}</ul>` : '<p>No console problems.</p>'}
${ignored.length ? `<details><summary><b>Ignored (${ignored.reduce((n, g) => n + g.count, 0)})</b></summary><p>These match the ignore list and never fail a test.</p><ul>${ignored.map(consoleItem).join('')}</ul></details>` : ''}`;
}

export function toHtml(run: Run): string {
  const c = run.comparison;
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Verity-QA report: ${esc(run.name)}</title>
<style>body{font:15px system-ui,sans-serif;max-width:900px;margin:24px auto;padding:0 16px;overflow-wrap:anywhere}article{border:1px solid #ccc;border-radius:8px;padding:0 16px;margin:12px 0}img{max-width:100%;max-height:480px;border:1px solid #ddd}details{margin:8px 0}table{border-collapse:collapse;width:100%}td,th{border:1px solid #ddd;padding:4px 8px;text-align:left}</style>
<h1>${esc(run.name)}</h1>
<p>${esc(run.url)}<br>${esc(run.startedAt)}, ${esc(run.viewport)}, ${run.mode === 'dry' ? 'dry run' : 'full mode'}${run.completed ? '' : ', <b>incomplete run</b>'}</p>
${run.description ? `<p><b>About this site:</b> ${esc(run.description)}</p>` : ''}
${run.pages.some(p => p.focus) ? `<p><b>Important pages checked first:</b> ${run.pages.filter(p => p.focus).map(p => esc(path(p.url))).join(', ')}</p>` : ''}
${run.error ? `<p><b>Run error:</b> ${esc(run.error)}</p>` : ''}
<p><b>Pages:</b> ${esc(totals(run.totals.pages))}<br><b>Controls:</b> ${esc(totals(run.totals.elements))}<br><b>Write requests blocked:</b> ${run.blocked.length}</p>
${consoleSection(run)}
${c ? `<h2>Compared with ${esc(c.previous)}</h2><h3>New</h3>${list(c.new)}<h3>Still broken</h3>${list(c.stillBroken)}<h3>Fixed</h3>${list(c.fixed)}<h3>Not retested</h3>${list(c.notRetested)}${c.consoleNew ? `<h3>New console problems</h3>${list(c.consoleNew)}<h3>Fixed console problems</h3>${list(c.consoleFixed ?? [])}` : ''}` : '<p>No earlier complete run to compare with.</p>'}
<h2>Speed, slowest first</h2>
${run.pages.filter(x => x.perf).sort((a, b) => b.perf!.loadMs - a.perf!.loadMs).map(x => `<p><b>${esc((x.perf!.loadMs / 1000).toFixed(1))} s</b> (${esc(x.perf!.rating)}) ${esc(x.url)}</p>${x.perf!.suggestions.length ? list(x.perf!.suggestions) : ''}`).join('') || '<p>No full page loads were measured.</p>'}
${extraSections(run)}
<h2>Failures (${run.issues.length})</h2>
${run.issues.map(i => `<article><h3>${esc(i.element)}</h3><p><b>Page:</b> ${esc(i.page)}<br><b>Error:</b> ${esc(i.error)}</p><ol>${i.steps.map(s => `<li>${esc(s)}</li>`).join('')}</ol>${i.shot ? `<img alt="Screenshot of the failure" src="data:image/jpeg;base64,${esc(i.shot)}">` : ''}</article>`).join('') || '<p>No failures detected.</p>'}
</html>`;
}
