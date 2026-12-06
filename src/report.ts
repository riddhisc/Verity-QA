import type { PageResult, ElementResult, ViewportName, Mode } from './types.ts';

export interface Issue { key: string; page: string; element: string; error: string; steps: string[]; shot?: string }
export interface Run {
  key: string; id: string; name: string; url: string; viewport: ViewportName; mode: Mode;
  startedAt: string; completed: boolean; error?: string; description?: string;
  totals: { pages: Record<string, number>; elements: Record<string, number> };
  issues: Issue[];
  /** Keys of everything that was checked successfully, used to tell "fixed" from "not retested". */
  okKeys: string[];
  comparison?: { previous: string; new: string[]; stillBroken: string[]; fixed: string[]; notRetested: string[] };
  pages: PageResult[]; elements: ElementResult[]; blocked: string[];
}

const path = (url: string) => { const u = new URL(url); return u.pathname + u.search + u.hash; };
const pageKey = (p: PageResult) => `page ${path(p.url)}`;
const elementKey = (e: ElementResult) => `${e.kind} ${path(e.url)} ${e.selector} ${e.label}`;
const count = (list: string[]) => list.reduce<Record<string, number>>((all, s) => ({ ...all, [s]: (all[s] ?? 0) + 1 }), {});

export function summarise(pages: PageResult[], elements: ElementResult[]) {
  const issues: Issue[] = [
    ...pages.filter(p => p.status === 'failed').map(p => ({
      key: pageKey(p), page: p.url, element: '(page load)', shot: p.shot,
      error: [p.httpStatus && p.httpStatus >= 400 ? `HTTP ${p.httpStatus}` : '', p.note, ...p.exceptions, ...p.consoleErrors, ...p.failedRequests].filter(Boolean).join('; '),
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
  };
}

export function compare(now: Run, before: Run): Run['comparison'] {
  const broken = new Set(now.issues.map(i => i.key));
  const old = before.issues.map(i => i.key);
  const ok = new Set(now.okKeys);
  return {
    previous: before.id,
    new: [...broken].filter(k => !old.includes(k)),
    stillBroken: [...broken].filter(k => old.includes(k)),
    fixed: old.filter(k => !broken.has(k) && ok.has(k)),
    notRetested: old.filter(k => !broken.has(k) && !ok.has(k)),
  };
}

const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const list = (items: string[]) => items.length ? `<ul>${items.map(i => `<li>${esc(i)}</li>`).join('')}</ul>` : '<p>None</p>';
const totals = (t: Record<string, number>) => Object.entries(t).map(([k, v]) => `${v} ${k}`).join(', ') || 'none';

export function toHtml(run: Run): string {
  const c = run.comparison;
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>SiteTester report: ${esc(run.name)}</title>
<style>body{font:15px system-ui,sans-serif;max-width:900px;margin:24px auto;padding:0 16px;overflow-wrap:anywhere}article{border:1px solid #ccc;border-radius:8px;padding:0 16px;margin:12px 0}img{max-width:100%;max-height:480px;border:1px solid #ddd}</style>
<h1>${esc(run.name)}</h1>
<p>${esc(run.url)}<br>${esc(run.startedAt)}, ${esc(run.viewport)}, ${run.mode === 'dry' ? 'dry run' : 'full mode'}${run.completed ? '' : ', <b>incomplete run</b>'}</p>
${run.description ? `<p><b>About this site:</b> ${esc(run.description)}</p>` : ''}
${run.pages.some(p => p.focus) ? `<p><b>Important pages checked first:</b> ${run.pages.filter(p => p.focus).map(p => esc(path(p.url))).join(', ')}</p>` : ''}
${run.error ? `<p><b>Run error:</b> ${esc(run.error)}</p>` : ''}
<p><b>Pages:</b> ${esc(totals(run.totals.pages))}<br><b>Controls:</b> ${esc(totals(run.totals.elements))}<br><b>Write requests blocked:</b> ${run.blocked.length}</p>
${c ? `<h2>Compared with ${esc(c.previous)}</h2><h3>New</h3>${list(c.new)}<h3>Still broken</h3>${list(c.stillBroken)}<h3>Fixed</h3>${list(c.fixed)}<h3>Not retested</h3>${list(c.notRetested)}` : '<p>No earlier complete run to compare with.</p>'}
<h2>Speed, slowest first</h2>
${run.pages.filter(x => x.perf).sort((a, b) => b.perf!.loadMs - a.perf!.loadMs).map(x => `<p><b>${esc((x.perf!.loadMs / 1000).toFixed(1))} s</b> (${esc(x.perf!.rating)}) ${esc(x.url)}</p>${x.perf!.suggestions.length ? list(x.perf!.suggestions) : ''}`).join('') || '<p>No full page loads were measured.</p>'}
<h2>Failures (${run.issues.length})</h2>
${run.issues.map(i => `<article><h3>${esc(i.element)}</h3><p><b>Page:</b> ${esc(i.page)}<br><b>Error:</b> ${esc(i.error)}</p><ol>${i.steps.map(s => `<li>${esc(s)}</li>`).join('')}</ol>${i.shot ? `<img alt="Screenshot of the failure" src="data:image/jpeg;base64,${esc(i.shot)}">` : ''}</article>`).join('') || '<p>No failures detected.</p>'}
</html>`;
}
