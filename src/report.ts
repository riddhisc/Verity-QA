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


/** The numbers at the top: every page and every control counts as one check. */
export function scoreboard(run: Pick<Run, 'pages' | 'elements'>) {
  const pages = run.pages ?? [], elements = run.elements ?? [];
  const n = (p: PageResult[], e: ElementResult[], statuses: string[], verdicts: string[]) =>
    p.filter(x => statuses.includes(x.status)).length + e.filter(x => verdicts.includes(x.verdict)).length;
  const passed = n(pages, elements, ['passed'], ['working']);
  const failed = n(pages, elements, ['failed'], ['broken']);
  const review = n(pages, elements, ['warning'], ['no-effect', 'not-verified']);
  const skipped = n(pages, elements, ['skipped'], ['skipped']);
  const total = passed + failed + review + skipped;
  return { total, passed, failed, review, skipped, pages: pages.length, controls: elements.length };
}

/** A plain-words next step for the most common kinds of failure. */
function advice(error: string): string {
  if (/HTTP 404/.test(error)) return 'The address does not exist. Fix the link that leads here, or add the missing page.';
  if (/HTTP 5\d\d/.test(error)) return 'The server failed while building this page. Look at the server logs for this address.';
  if (/HTTP 40[13]/.test(error)) return 'The page needs a sign-in or is not allowed. Check whether visitors should be able to reach it.';
  if (/covering it/.test(error)) return 'Something sits on top of the control, for example a banner, pop-up or invisible layer. Move it or make sure the control is not blocked.';
  if (/Uncaught|TypeError|ReferenceError|is not defined|is not a function/.test(error)) return 'A script on the page crashed. Open the browser console on this page to see the line.';
  if (/Failed to load resource|net::|HTTP \d{3}/.test(error)) return 'The page asked for something that did not load, such as an image, a script or an API call. Check that address.';
  return '';
}

/** Failures grouped by page, so each page lists what is wrong with it once, in plain words. Repeats are merged. */
function findingsByPage(run: Run): string {
  if (!run.issues.length) return '<p>No failures detected.</p>';
  const byPage = new Map<string, Issue[]>();
  for (const i of run.issues) byPage.set(i.page, [...(byPage.get(i.page) ?? []), i]);
  return [...byPage].map(([url, issues]) => {
    const groups = new Map<string, Issue[]>();
    for (const i of issues) groups.set(i.error, [...(groups.get(i.error) ?? []), i]);
    const items = [...groups].map(([error, list]) => {
      const first = list[0];
      const tip = advice(error);
      const names = list.map(i => i.element);
      const title = list.length === 1 ? names[0] : `${names[0]} and ${list.length - 1} more like it`;
      return `<article class="finding"><h4><span class="tag bad">Failed</span> ${esc(title)}</h4>
<p><b>What happened:</b> ${esc(error)}</p>${tip ? `<p><b>What to do:</b> ${esc(tip)}</p>` : ''}
${list.length > 1 ? `<details><summary>All ${list.length} affected</summary><ul>${names.map(x => `<li>${esc(x)}</li>`).join('')}</ul></details>` : ''}
<p><b>How to see it yourself:</b></p><ol>${first.steps.map(st => `<li>${esc(st)}</li>`).join('')}</ol>
${first.shot ? `<img alt="Screenshot of the failure" src="data:image/jpeg;base64,${esc(first.shot)}">` : ''}</article>`;
    }).join('');
    const safe = /^https?:\/\//.test(url) ? url : '';
    return `<section class="page"><h3>Page: ${safe ? `<a href="${esc(safe)}" target="_blank" rel="noopener noreferrer">${esc(path(url))}</a>` : esc(url)}</h3><p class="where">${esc(url)}</p>${items}</section>`;
  }).join('');
}

function summaryBlock(run: Run): string {
  const t = scoreboard(run);
  const incomplete = !run.completed;
  const tone = t.failed ? 'bad' : t.review || incomplete ? 'warn' : 'good';
  const headline = t.failed ? `${t.failed} ${t.failed === 1 ? 'check' : 'checks'} failed`
    : t.review ? 'No failures, but some checks need a look'
    : incomplete ? 'No failures so far, but the run did not finish' : 'Everything that was checked passed';
  const card = (n: number, label: string, cls: string) => `<div class="card ${cls}"><b>${n}</b><span>${label}</span></div>`;
  return `<section class="summary ${tone}"><h2>Result: ${esc(headline)}</h2>
<p>${incomplete ? '<b>This run was stopped or did not finish</b>, so the numbers cover only what was reached. ' : 'The run finished. '}${t.pages} ${t.pages === 1 ? 'page' : 'pages'} and ${t.controls} ${t.controls === 1 ? 'control' : 'controls'} were checked, ${t.total} checks in all.</p>
<div class="cards">${card(t.total, 'Total checks', '')}${card(t.passed, 'Passed', 'good')}${card(t.failed, 'Failed', 'bad')}${card(t.review, 'Need a look', 'warn')}${card(t.skipped, 'Skipped', '')}</div>
<p class="note">Every page and every button, link or form counts as one check. “Need a look” means a page loaded slowly or with warnings, a control seemed to do nothing, or a safe-mode test could not check it automatically. “Skipped” means it matched an ignore rule or looked risky.</p></section>`;
}

export function toHtml(run: Run): string {
  const c = run.comparison;
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Verity-QA report: ${esc(run.name)}</title>
<style>body{font:15px system-ui,sans-serif;max-width:900px;margin:24px auto;padding:0 16px;overflow-wrap:anywhere}article{border:1px solid #ccc;border-radius:8px;padding:0 16px;margin:12px 0}img{max-width:100%;max-height:480px;border:1px solid #ddd}details{margin:8px 0}table{border-collapse:collapse;width:100%}td,th{border:1px solid #ddd;padding:4px 8px;text-align:left}.summary{border:1px solid #ccc;border-radius:10px;padding:4px 18px 14px;margin:16px 0}.summary.bad{background:#fdecea;border-color:#e8a7a1}.summary.warn{background:#fff6e0;border-color:#e6c670}.summary.good{background:#e7f4ea;border-color:#9ccaa6}.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(110px,1fr));gap:10px;margin:12px 0}.card{background:#fff;border:1px solid #ccc;border-radius:8px;padding:10px 12px;display:grid}.card b{font-size:28px}.card.good b{color:#1b6b34}.card.bad b{color:#b3261e}.card.warn b{color:#8a5a00}.note{font-size:13px;color:#555}.page{margin:20px 0}.where{font-size:13px;color:#555;margin:0 0 8px}.finding{border:1px solid #ccc;border-radius:8px;padding:0 16px 8px;margin:10px 0}.tag{font-size:12px;font-weight:700;padding:2px 8px;border-radius:4px}.tag.bad{background:#fdecea;color:#b3261e}</style>
<h1>${esc(run.name)}</h1>
<p><b>Website:</b> ${/^https?:\/\//.test(run.url) ? `<a href="${esc(run.url)}" target="_blank" rel="noopener noreferrer">${esc(run.url)}</a>` : esc(run.url)}<br><b>Tested:</b> ${esc(new Date(run.startedAt).toString() === 'Invalid Date' ? run.startedAt : new Date(run.startedAt).toUTCString())}, ${esc(run.viewport)} screen, ${run.mode === 'dry' ? 'dry run' : 'full mode'}${run.completed ? '' : ', <b>incomplete run</b>'}</p>
${run.description ? `<p><b>About this site:</b> ${esc(run.description)}</p>` : ''}
${run.pages.some(p => p.focus) ? `<p><b>Important pages checked first:</b> ${run.pages.filter(p => p.focus).map(p => esc(path(p.url))).join(', ')}</p>` : ''}
${run.error ? `<p><b>Run error:</b> ${esc(run.error)}</p>` : ''}
${summaryBlock(run)}
<p><b>Pages:</b> ${esc(totals(run.totals.pages))}<br><b>Controls:</b> ${esc(totals(run.totals.elements))}<br><b>Write requests blocked:</b> ${run.blocked.length}</p>
<h2>Failures (${run.issues.length})</h2>
${findingsByPage(run)}
${consoleSection(run)}
${c ? `<h2>Compared with ${esc(c.previous)}</h2><h3>New</h3>${list(c.new)}<h3>Still broken</h3>${list(c.stillBroken)}<h3>Fixed</h3>${list(c.fixed)}<h3>Not retested</h3>${list(c.notRetested)}${c.consoleNew ? `<h3>New console problems</h3>${list(c.consoleNew)}<h3>Fixed console problems</h3>${list(c.consoleFixed ?? [])}` : ''}` : '<p>No earlier complete run to compare with.</p>'}
<h2>Speed, slowest first</h2>
${run.pages.filter(x => x.perf).sort((a, b) => b.perf!.loadMs - a.perf!.loadMs).map(x => `<p><b>${esc((x.perf!.loadMs / 1000).toFixed(1))} s</b> (${esc(x.perf!.rating)}) ${esc(x.url)}</p>${x.perf!.suggestions.length ? list(x.perf!.suggestions) : ''}`).join('') || '<p>No full page loads were measured.</p>'}
${extraSections(run)}
</html>`;
}
