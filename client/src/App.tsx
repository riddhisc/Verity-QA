import { useMemo, useState } from 'react';
import type { PageStatus } from '../../shared/types';
import { PageList } from './PageList';
import { GithubPanel } from './GithubPanel';
import { PerformancePanel } from './PerformancePanel';
import { shortUrl } from './format';
import { useSiteTester } from './useSiteTester';

const STATUSES: PageStatus[] = ['pending', 'testing', 'passed', 'warning', 'failed'];
const LABEL: Record<PageStatus, string> = {
  pending: 'Pending', testing: 'Testing', passed: 'Passed', warning: 'Warnings', failed: 'Failed',
};

const load = (key: string, fallback: string) => {
  try { return localStorage.getItem(key) ?? fallback; } catch { return fallback; }
};
const save = (key: string, value: string) => {
  try { localStorage.setItem(key, value); } catch { /* storage unavailable */ }
};

function WebsiteTester() {
  const { connected, run, pages, error, start, stop } = useSiteTester();
  const [url, setUrl] = useState(() => load('st.url', 'http://localhost:4000'));
  const [maxPages, setMaxPages] = useState(() => load('st.maxPages', '50'));
  const [maxDepth, setMaxDepth] = useState(() => load('st.maxDepth', '3'));
  const [filter, setFilter] = useState<PageStatus | null>(null);
  const [view, setView] = useState<'pages' | 'performance'>('pages');

  const active = run.status === 'running' || run.status === 'stopping';
  const counts = useMemo(() => {
    const c: Record<PageStatus, number> = { pending: 0, testing: 0, passed: 0, warning: 0, failed: 0 };
    for (const p of pages) c[p.status]++;
    return c;
  }, [pages]);
  const done = counts.passed + counts.warning + counts.failed;
  const slowCount = pages.filter((p) => p.perf && ['slow', 'very-slow', 'critical'].includes(p.perf.rating)).length;
  const severe = pages.filter((p) => p.perf && ['very-slow', 'critical'].includes(p.perf.rating));
  const visible = filter ? pages.filter((p) => p.status === filter) : pages;

  const onSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (active || !connected) return;
    save('st.url', url); save('st.maxPages', maxPages); save('st.maxDepth', maxDepth);
    setFilter(null);
    start(url, Number(maxPages), Number(maxDepth));
  };

  const statusLine = (() => {
    if (!connected) return 'Connecting to the SiteTester server…';
    switch (run.status) {
      case 'idle': return 'Enter the address of a site you own and start a test.';
      case 'running': return `Testing ${run.startUrl} — ${done} of ${pages.length} pages done`;
      case 'stopping': return 'Stopping after closing the current page…';
      case 'stopped': return `Stopped. ${done} of ${pages.length} pages were tested.`;
      case 'finished': return `Finished. ${done} pages tested in ${(((run.finishedAt ?? 0) - (run.startedAt ?? 0)) / 1000).toFixed(1)} s.`;
      case 'error': return `The test could not run: ${run.error}`;
    }
  })();

  const skipped = run.skipped;
  const skipItems = [
    [skipped.duplicate, 'duplicate links'],
    [skipped.external, 'external URLs'],
    [skipped.download, 'file downloads'],
    [skipped.depth, 'beyond max depth'],
    [skipped.limit, 'beyond max pages'],
  ] as const;

  return (
    <>

      <form className="panel form" onSubmit={onSubmit}>
        <label className="field grow">
          <span>Website address</span>
          <input
            type="text" value={url} onChange={(e) => setUrl(e.target.value)} disabled={active}
            placeholder="http://localhost:3000" spellCheck={false} autoFocus
          />
        </label>
        <label className="field num">
          <span>Max pages</span>
          <input type="number" min={1} max={1000} value={maxPages} disabled={active} onChange={(e) => setMaxPages(e.target.value)} />
        </label>
        <label className="field num">
          <span>Max depth</span>
          <input type="number" min={0} max={20} value={maxDepth} disabled={active} onChange={(e) => setMaxDepth(e.target.value)} />
        </label>
        <div className="actions">
          <button type="submit" className="primary" disabled={active || !connected || !url.trim()}>Start test</button>
          <button type="button" onClick={stop} disabled={run.status !== 'running'}>Stop</button>
        </div>
      </form>

      {error && <div className="alert" role="alert">{error}</div>}

      <section className="panel summary" aria-live="polite">
        <p className="status-line">{statusLine}</p>
        <div className="strip" role="img" aria-label={`${done} of ${pages.length} pages tested`}>
          {pages.map((p) => <i key={p.id} className={`cell ${p.status}`} title={`${p.url} — ${p.status}`} />)}
        </div>
        <div className="chips">
          {STATUSES.map((s) => (
            <button
              key={s} type="button" className={`chip ${s} ${filter === s ? 'on' : ''}`}
              aria-pressed={filter === s} onClick={() => { setFilter(filter === s ? null : s); setView('pages'); }}
            >
              <b>{counts[s]}</b> {LABEL[s]}
            </button>
          ))}
        </div>
        {run.status !== 'idle' && (
          <p className="skips">
            Skipped: {skipItems.map(([n, label]) => `${n} ${label}`).join(', ')}
          </p>
        )}
      </section>

      {severe.length > 0 && (
        <div className="alert speed" role="alert">
          <b>{severe.length === 1 ? '1 page is' : `${severe.length} pages are`} very slow.</b>{' '}
          {shortUrl(severe[0].url).path} took {severe[0].perf && (severe[0].perf.loadMs / 1000).toFixed(0)} s to load
          {severe.length > 1 ? `, and ${severe.length - 1} more` : ''}.{' '}
          <button type="button" className="link" onClick={() => setView('performance')}>See how to fix it</button>
        </div>
      )}

      <div className="tabs" role="tablist">
        <button type="button" role="tab" aria-selected={view === 'pages'} onClick={() => setView('pages')}>Pages</button>
        <button type="button" role="tab" aria-selected={view === 'performance'} onClick={() => setView('performance')}>
          Performance{slowCount > 0 && <span className="tab-count">{slowCount} slow</span>}
        </button>
      </div>
      {view === 'pages' ? <PageList pages={visible} total={pages.length} /> : <PerformancePanel pages={pages} />}
    </>
  );
}

export function App() {
  const [mode, setMode] = useState<'website' | 'github'>(() => (load('st.mode', 'website') === 'github' ? 'github' : 'website'));
  const choose = (m: 'website' | 'github') => { setMode(m); save('st.mode', m); };
  return (
    <div className="app">
      <header className="top">
        <h1>SiteTester</h1>
        <div className="modes" role="tablist" aria-label="What to test">
          <button type="button" role="tab" aria-selected={mode === 'website'} onClick={() => choose('website')}>Website</button>
          <button type="button" role="tab" aria-selected={mode === 'github'} onClick={() => choose('github')}>GitHub workflows</button>
        </div>
      </header>
      {mode === 'website' ? <WebsiteTester /> : <GithubPanel />}
    </div>
  );
}
