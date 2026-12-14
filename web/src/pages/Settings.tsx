import { useCallback, useEffect, useState } from 'react';
import { Badge } from '../components/Badge';
import { useConfirm } from '../components/Confirm';
import { Link } from '../router';
import { useSession } from '../session';
import { cap, getJson, plural, post, when, type Json } from '../lib';

const CONSOLE_FACT: Record<string, string> = { off: 'Console not recorded', 'fail-errors': 'Fails on console errors', 'fail-all': 'Fails on any console message' };

const TABS = [['projects', 'Projects'], ['history', 'History'], ['account', 'Account']] as const;
type Tab = typeof TABS[number][0];
const tabFromHash = (): Tab => (TABS.find(([t]) => t === location.hash.slice(1))?.[0] ?? 'projects');

export default function Settings() {
  const session = useSession();
  const { ask, dialog } = useConfirm();
  const [tab, setTab] = useState<Tab>(tabFromHash);
  const [projects, setProjects] = useState<Json[]>([]);
  const [runs, setRuns] = useState<Json[]>([]);
  const [login, setLogin] = useState<string | null>(null); // the project whose sign-in window is open
  const [filter, setFilter] = useState(() => new URLSearchParams(location.search).get('project') ?? '');
  const [message, setMessage] = useState({ text: '', success: false });
  const notify = (text: string, success = false) => setMessage({ text, success });
  const owner = session.role === 'owner';

  const load = useCallback(async () => {
    try {
      const [p, r, s] = await Promise.all([getJson('/api/projects'), getJson('/api/history'), getJson('/api/state')]);
      setProjects(p); setRuns(r); setLogin(s.login ?? null);
    } catch { notify('Could not load your settings. Reload the page.'); }
  }, []);
  useEffect(() => { load(); }, [load]);

  // The tab lives in the address (#history), so it can be linked to and survives a reload.
  useEffect(() => {
    const update = () => setTab(tabFromHash());
    window.addEventListener('hashchange', update);
    return () => window.removeEventListener('hashchange', update);
  }, []);
  const show = (t: Tab) => { setTab(t); history.replaceState(null, '', '#' + t); };

  // The sign-in window can be closed by hand, so check now and then while one is open.
  useEffect(() => {
    if (!login) return;
    const timer = setInterval(async () => {
      const s = await getJson('/api/state').catch(() => null);
      if (s && s.login !== login) load();
    }, 3000);
    return () => clearInterval(timer);
  }, [login, load]);

  async function call(path: string, data: unknown): Promise<Json | null> {
    notify('');
    const res = await post(path, data);
    if (!res.ok) { notify(res.data.error ?? 'Something went wrong.'); return null; }
    return res.data;
  }

  const lastRun = (id: string) => runs.find(r => r.key === id);
  const names = new Map<string, string>(runs.map(r => [r.key, r.name] as [string, string]));
  const shown = runs.filter(r => !filter || r.key === filter);
  const noWindows = session.windows === false;

  async function removeProject(p: Json) {
    if (!await ask('Delete this project?', `"${p.name}" and its saved sign-in will be removed. Past results stay in History.`, 'Delete project')) return;
    if (await call('/api/projects/delete', { id: p.id })) { await load(); notify('Project deleted.', true); }
  }
  async function removeRun(r: Json) {
    if (!await ask('Delete this result?', `The ${when(r.startedAt)} result for ${r.name} will be removed.`, 'Delete result')) return;
    if (await call('/api/runs/delete', { key: r.key, id: r.id })) { await load(); notify('Result deleted.', true); }
  }

  const signIn = (p: Json) => {
    const active = login === p.id;
    return (
      <div className="st-signin">
        <h4>Saved sign-in</h4>
        <p className="hint">{active ? 'Sign in inside the browser window that opened, then press Save my sign-in.'
          : p.signedIn ? 'A sign-in is saved and is used when this project is tested.'
          : 'Only needed for pages behind a login. This opens a browser window on the computer running Verity-QA, so it does not work on a hosted server.'}</p>
        <div className="buttons">
          {active ? <>
            <button type="button" className="primary" onClick={async () => { if (await call('/api/login/save', {})) { await load(); notify('Sign-in saved.', true); } }}>Save my sign-in</button>
            <button type="button" onClick={async () => { if (await call('/api/login/cancel', {})) await load(); }}>Cancel</button>
          </> : <>
            <button type="button" disabled={!!login || noWindows} onClick={async () => { const s = await call('/api/login/start', { project: p.id }); if (s) { setLogin(s.login ?? p.id); } }}>
              {p.signedIn ? 'Sign in again' : 'Open sign-in window'}
            </button>
            {noWindows && <span className="hint">Sign-in windows need a screen. They work on your own computer only.</span>}
          </>}
        </div>
      </div>
    );
  };

  const l = session.limits;
  return (
    <>
      <main className="settings">
        <h1>Settings</h1>
        <p className="hint">Manage your saved projects, past results and account. To test a site, go to <Link to="/">Home</Link>.</p>
        <div className="tabs" role="tablist" aria-label="Settings sections">
          {TABS.map(([t, label]) => (
            <button key={t} type="button" role="tab" id={'tab-' + t} aria-controls={t} aria-selected={tab === t} tabIndex={tab === t ? 0 : -1} onClick={() => show(t)}>{label}</button>
          ))}
        </div>
        <p id="message" className={'notice' + (message.success ? ' success' : '')} role="alert">{message.text}</p>

        <section id="projects" role="tabpanel" aria-labelledby="tab-projects" hidden={tab !== 'projects'}>
          <p className="hint">A project remembers a site's settings. Open it to test the site again and see what changed since the last run.</p>
          <ul id="projectList" className="st-list">
            {projects.map(p => {
              const last = lastRun(p.id);
              const important = (p.focusPages ?? []).length;
              const facts = [important ? plural(important, 'important page') : 'No important pages set', ...(CONSOLE_FACT[p.consolePolicy] ? [CONSOLE_FACT[p.consolePolicy]] : []),
                last ? `Last test ${when(last.startedAt)}: ${last.completed ? (last.problems ? plural(last.problems, 'problem') : 'no problems') : 'incomplete'}` : 'Not tested yet'];
              return (
                <li key={p.id} className="st-card">
                  <div className="st-head"><h3>{p.name}</h3><span className="hint st-url">{p.url || 'No address yet. Test it from Home to add one.'}</span></div>
                  {p.description && <p className="st-desc">{p.description}</p>}
                  <p className="hint">{facts.join(' · ')}</p>
                  {runs.filter(r => r.key === p.id).length > 0 && (
                    <ul className="st-past">
                      {runs.filter(r => r.key === p.id).slice(0, 3).map(r => (
                        <li key={r.id}>{when(r.startedAt)} · {cap(r.viewport)} · {!r.completed ? 'Incomplete' : r.problems ? plural(r.problems, 'problem') : 'No problems'} · <a href={`/api/report?key=${encodeURIComponent(r.key)}&id=${encodeURIComponent(r.id)}&format=html`}>Report</a></li>
                      ))}
                      <li><a href={`/settings?project=${encodeURIComponent(p.id)}#history`}>See all results</a></li>
                    </ul>
                  )}
                  <div className="buttons">
                    <Link className="st-open" to={'/?project=' + encodeURIComponent(p.id)}>Open and test</Link>
                    <button type="button" className="danger" onClick={() => removeProject(p)}>Delete</button>
                  </div>
                  {owner && signIn(p)}
                </li>
              );
            })}
          </ul>
          <p id="noProjects" className="empty" hidden={projects.length > 0}>No projects yet. On <Link to="/">Home</Link>, type a project name and press Save project. The address can come later.</p>
        </section>

        <section id="history" role="tabpanel" aria-labelledby="tab-history" hidden={tab !== 'history'}>
          <div className="st-bar">
            <label className="inline">Show
              <select id="filter" value={names.has(filter) ? filter : ''} onChange={e => setFilter(e.target.value)}>
                <option value="">All projects and sites</option>
                {[...names].map(([k, n]) => <option key={k} value={k}>{n}</option>)}
              </select>
            </label>
            <span className="hint" id="historyCount">{runs.length ? plural(shown.length, 'saved result') : ''}</span>
          </div>
          <div className="st-scroll">
            <table className="st-table" id="historyTable" hidden={shown.length === 0}>
              <thead><tr><th>When</th><th>Project or site</th><th>Screen</th><th>Mode</th><th>Result</th><th>Since last time</th><th><span className="sr">Actions</span></th></tr></thead>
              <tbody id="historyRows">
                {shown.map(r => {
                  const result: [string, string] = !r.completed ? ['Incomplete', 'attention'] : r.problems ? [plural(r.problems, 'problem'), 'problem'] : ['No problems', 'ok'];
                  const c = r.comparison;
                  return (
                    <tr key={r.key + r.id}>
                      <td data-label="When">{when(r.startedAt)}</td>
                      <td data-label="Project or site"><div><strong>{r.name}</strong><div className="hint st-url">{r.url}</div></div></td>
                      <td data-label="Screen">{cap(r.viewport)}</td>
                      <td data-label="Mode">{r.mode === 'dry' ? 'Safe' : 'Full'}</td>
                      <td data-label="Result"><Badge tone={result[1]}>{result[0]}</Badge></td>
                      <td data-label="Since last time">{c ? `${c.new} new, ${c.stillBroken} still broken, ${c.fixed} fixed` : 'First test'}</td>
                      <td data-label="Actions">
                        <div className="st-actions">
                          {([['html', 'Report'], ['json', 'Data']] as const).map(([format, text]) => (
                            <a key={format} href={`/api/report?key=${encodeURIComponent(r.key)}&id=${encodeURIComponent(r.id)}&format=${format}`}>{text}</a>
                          ))}
                          <button type="button" className="link danger" onClick={() => removeRun(r)}>Delete</button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p id="noHistory" className="empty" hidden={runs.length > 0}>No past results yet. Run a test and it will appear here.</p>
        </section>

        <section id="account" role="tabpanel" aria-labelledby="tab-account" hidden={tab !== 'account'}>
          <div className="panel">
            <h2>Your account</h2>
            <p id="who">{session.passwordProtected ? `Signed in as ${session.user}` : 'Running on your own computer. No sign-in is needed.'}</p>
            <p id="kind" className="hint">{owner ? 'Admin account: every feature is available.' : 'Guest account. These limits keep the shared server fair for everyone:'}</p>
            <ul id="limits" className="st-limits" hidden={owner || !l}>
              {l && <>
                <li>Safe mode only, and only public websites</li>
                <li>Up to {l.maxPages} pages per test and {l.maxViewports} screen sizes</li>
                <li>{l.dailyRuns} tests a day, {l.maxMinutes} minutes per test</li>
                <li>Up to {l.maxProjects} saved projects</li>
              </>}
            </ul>
            <div className="buttons">
              <button id="signout" type="button" hidden={!session.passwordProtected} onClick={async () => { await post('/api/logout'); location.href = '/login'; }}>Sign out</button>
            </div>
          </div>
        </section>
      </main>
      {dialog}
    </>
  );
}
