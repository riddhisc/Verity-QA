import { useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { Layout } from '../components/Layout';
import { Badge } from '../components/Badge';
import { useConfirm } from '../components/Confirm';
import { useSession } from '../session';
import { RESULT, cap, getJson, pathOf, plural, post, useEvents, type Json } from '../lib';

const FIELDS = ['url', 'name', 'maxPages', 'maxDepth', 'maxElements', 'ignoreSelectors', 'ignorePaths', 'expectations', 'description', 'focusPages'] as const;
type Field = typeof FIELDS[number];
type Form = Record<Field, string>;
const EMPTY: Form = { url: '', name: '', maxPages: '50', maxDepth: '3', maxElements: '30', ignoreSelectors: '', ignorePaths: '', expectations: '', description: '', focusPages: '' };
const CLEARED: Field[] = ['name', 'expectations', 'description', 'focusPages', 'ignoreSelectors', 'ignorePaths'];
const LIMITED: Field[] = ['maxPages', 'maxDepth', 'maxElements'];

const RATING: Record<string, [string, string]> = { fast: ['Fast', 'ok'], ok: ['Acceptable', 'ok'], slow: ['Slow', 'attention'], 'very-slow': ['Very slow', 'attention'], critical: ['Unusable', 'problem'] };
const duration = (ms?: number) => ms === undefined ? 'not measured' : ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`;
const size = (bytes: number) => bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.round(bytes / 1024)} KB`;

// ---- Results: one entry per page, each with the controls found on it.
interface Entry { record?: Json; controls: Json[] }
interface Results { order: number[]; byId: Record<number, Entry> }
type Action = { type: 'reset' } | { type: 'page'; record: Json } | { type: 'control'; control: Json };
const NONE: Results = { order: [], byId: {} };
function results(state: Results, a: Action): Results {
  if (a.type === 'reset') return NONE;
  const id: number = a.type === 'page' ? a.record.id : a.control.pageId;
  const old = state.byId[id];
  const entry: Entry = a.type === 'page' ? { ...(old ?? { controls: [] }), record: a.record } : { ...(old ?? { controls: [] }), controls: [...(old?.controls ?? []), a.control] };
  return { order: old ? state.order : [...state.order, id], byId: { ...state.byId, [id]: entry } };
}

type Filter = 'all' | 'problem' | 'attention' | 'ok' | 'speed';
const FILTERS: [Filter, string][] = [['all', 'All'], ['problem', 'Problems'], ['attention', 'To review'], ['ok', 'Passed'], ['speed', 'Speed']];

function SpeedRow({ r }: { r: Json }) {
  const perf = r.perf;
  return (
    <li className="page">
      <details>
        <summary>
          <span className="path">{pathOf(r.url)}</span><strong> {duration(perf.loadMs)}</strong>
          <Badge tone={RATING[perf.rating][1]}>{RATING[perf.rating][0]}</Badge>
          <progress max={perf.longest} value={perf.loadMs} aria-hidden="true" />
        </summary>
        <p>Server answered in {duration(perf.ttfbMs)}. First content {duration(perf.fcpMs)}. Main content {duration(perf.lcpMs)}.</p>
        <p>{plural(perf.requestCount, 'request')}, {size(perf.transferBytes)} downloaded.</p>
        {perf.suggestions.length ? perf.suggestions.map((t: string) => <p key={t} className="tip">{t}</p>) : <p>No speed problems found.</p>}
        {perf.slowestRequests.slice(0, 3).map((q: Json, i: number) => <p key={i} className="hint">{duration(q.durationMs)}: {q.url}</p>)}
      </details>
    </li>
  );
}

function PageRow({ entry, filter, running, open, onOpen }: { entry: Entry; filter: Filter; running: boolean; open: boolean; onOpen: (v: boolean) => void }) {
  const r = entry.record!;
  const matching = entry.controls.filter(c => filter === 'all' || RESULT[c.verdict][1] === filter);
  if (filter !== 'all' && RESULT[r.status][1] !== filter && !matching.length) return null;
  const path = pathOf(r.url);
  const seconds = r.loadMs === undefined ? '' : r.loadMs < 1000 ? `Loaded in ${r.loadMs} ms` : `Loaded in ${(r.loadMs / 1000).toFixed(1)} s`;
  const facts = [r.focus ? 'important page' : '', seconds, r.httpStatus >= 400 ? `error code ${r.httpStatus}` : ''].filter(Boolean).join(', ');
  const problems: string[] = [
    ...(r.note ? [r.note] : []),
    ...r.exceptions.map((t: string) => 'Script error: ' + t),
    ...r.consoleErrors.map((t: string) => 'Console error: ' + t),
    ...r.failedRequests.map((t: string) => 'Failed request: ' + t),
  ];
  if (r.httpStatus >= 400) problems.unshift(`The server answered with error code ${r.httpStatus}.`);
  if (r.perf && !['fast', 'ok'].includes(r.perf.rating)) problems.push(`Slow to load (${duration(r.perf.loadMs)}). See Speed for advice.`);
  if (problems.length && r.parent) problems.push('Linked from: ' + r.parent);
  // Pages that were never reached must not look as if they are still queued.
  const label = r.status === 'pending' ? (running ? 'Waiting' : 'Not reached') : r.status === 'testing' && !running ? 'Interrupted' : RESULT[r.status][0];
  const broken = entry.controls.filter(c => c.verdict === 'broken').length;
  return (
    <li className="page">
      <div className="head">
        <span className="path">{path === '/' ? '/ (home page)' : path}</span>
        <Badge tone={RESULT[r.status][1]}>{label}</Badge>
        {facts && <span className="meta">{facts}</span>}
        {problems.length > 0 && <details><summary>What happened</summary>{problems.map((t, i) => <p key={i}>{t}</p>)}</details>}
      </div>
      <details className="group" hidden={!matching.length} open={open} onToggle={e => onOpen((e.currentTarget as HTMLDetailsElement).open)}>
        <summary>{plural(entry.controls.length, 'control') + (broken ? `, ${broken} broken` : '')}</summary>
        <ul>
          {entry.controls.map((c, i) => (
            <li key={i} className="control" hidden={filter !== 'all' && RESULT[c.verdict][1] !== filter}>
              <details>
                <summary>{cap(c.kind)}: {c.label}</summary>
                <p>{c.detail}</p>
                <p><code>{c.selector}</code></p>
              </details>
              <Badge tone={RESULT[c.verdict][1]}>{RESULT[c.verdict][0]}</Badge>
            </li>
          ))}
        </ul>
      </details>
    </li>
  );
}

export default function Home() {
  const session = useSession();
  const guest = session.role === 'guest';
  const limits = session.limits;
  const { ask, dialog } = useConfirm();

  const [form, setForm] = useState<Form>(EMPTY);
  const [mode, setMode] = useState<'dry' | 'full'>('dry');
  const [screens, setScreens] = useState<string[]>(['desktop']);
  const [testElements, setTestElements] = useState(true);
  const [speed, setSpeed] = useState('normal');
  const [projects, setProjects] = useState<Json[]>([]);
  const [projectId, setProjectId] = useState('');
  const [message, setMessage] = useState<{ text: string; success: boolean }>({ text: '', success: false });
  const [current, setCurrent] = useState({ running: false, paused: false });
  const [view, setView] = useState<'start' | 'run'>('start');
  const [optionsOpen, setOptionsOpen] = useState(true);

  const [data, dispatch] = useReducer(results, NONE);
  const [filter, setFilter] = useState<Filter>('all');
  const [open, setOpen] = useState<Record<number, boolean>>({});
  const [reports, setReports] = useState<Json[]>([]);
  const [log, setLog] = useState<string[]>([]);
  const [frame, setFrame] = useState('');
  const [address, setAddress] = useState('No page open');
  const [stopped, setStopped] = useState(false);
  const logEnd = useRef<HTMLOListElement>(null);

  const notify = (text: string, success = false) => setMessage({ text, success });
  const limited = (field: Field, value: string) => {
    const max = guest && limits ? { maxPages: limits.maxPages, maxDepth: limits.maxDepth, maxElements: limits.maxElements }[field as 'maxPages'] : undefined;
    return max !== undefined && value !== '' && Number(value) > max ? String(max) : value;
  };
  const set = (field: Field, value: string) => setForm(f => ({ ...f, [field]: LIMITED.includes(field) ? limited(field, value) : value }));

  // The body carries two attributes the home page's styles depend on.
  useEffect(() => { document.body.dataset.view = view; }, [view]);
  useEffect(() => { document.body.classList.toggle('running', current.running); }, [current.running]);
  useEffect(() => () => { delete document.body.dataset.view; document.body.classList.remove('running'); }, []);
  useEffect(() => { logEnd.current?.scrollTo({ top: logEnd.current.scrollHeight }); }, [log]);

  async function loadProjects(select = projectId) {
    const list: Json[] = await getJson('/api/projects').catch(() => []);
    setProjects(list);
    setProjectId(list.some(p => p.id === select) ? select : '');
    return list;
  }
  function fill(p: Json | undefined) {
    setForm(f => {
      const next = { ...f };
      for (const field of FIELDS) {
        if (!p) { if (CLEARED.includes(field)) next[field] = ''; continue; }
        next[field] = field === 'expectations' ? (p[field].length ? JSON.stringify(p[field], null, 2) : '') : Array.isArray(p[field]) ? p[field].join('\n') : String(p[field] ?? '');
        if (LIMITED.includes(field)) next[field] = limited(field, next[field]);
      }
      return next;
    });
  }
  useEffect(() => {
    loadProjects().then(list => {
      // Settings links here with ?project=...
      const wanted = new URLSearchParams(location.search).get('project');
      const p = list.find(x => x.id === wanted);
      if (wanted && p) { setProjectId(p.id); fill(p); history.replaceState(null, '', '/'); }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEvents('/api/events', {
    reset: () => { setStopped(false); dispatch({ type: 'reset' }); setLog([]); setFrame(''); setAddress('No page open'); setOpen({}); },
    page: (r: Json) => {
      setView('run');
      dispatch({ type: 'page', record: r });
      // After a reload, show which site these results belong to.
      if (r.id === 0) setForm(f => f.url ? f : { ...f, url: r.url });
      if (r.status === 'testing') setAddress(r.url);
    },
    element: (e: Json) => {
      dispatch({ type: 'control', control: e });
      if (e.verdict === 'broken') setOpen(o => ({ ...o, [e.pageId]: true })); // failures should not be hidden away
      setAddress(e.url);
    },
    report: (r: Json) => setReports(list => [...list, r]),
    reports: (list: Json[]) => setReports(list),
    frame: (d: string) => setFrame('data:image/jpeg;base64,' + d),
    log: (line: string) => {
      setLog(l => [...l, line]);
      if (line.startsWith('Run failed')) notify(line.replace('Run failed', 'The test could not run'));
      if (line === 'Run stopped') setStopped(true);
    },
    state: (s: Json) => { setCurrent(s); if (s.running) { setView('run'); setOptionsOpen(false); } },
  });

  async function run(all: boolean) {
    if (mode === 'full' && !await ask('Run a full test?', 'Forms will really be submitted and data can be created, changed or deleted. Only continue on a test copy with test accounts.', 'Run full test')) return;
    notify('');
    const res = await post('/api/start', { ...form, all, mode, confirmFull: mode === 'full', project: projectId, speed, testElements, viewports: screens });
    if (!res.ok) notify(res.data.error);
  }
  async function control(action: string, extra: object = {}) {
    notify('');
    const res = await post('/api/control', { action, ...extra });
    if (!res.ok) notify(res.data.error);
  }
  async function save() {
    if (!form.url) return notify('Enter the website address first.');
    if (!form.name.trim()) return notify('Give the project a name first.');
    const res = await post('/api/projects', form);
    if (!res.ok) return notify(res.data.error);
    await loadProjects(res.data.id);
    notify('Project saved. You can rename, delete or review it in Settings.', true);
  }
  // Picking a screen when the limit is reached swaps out the one chosen first, so a click always does something.
  function toggleScreen(value: string, on: boolean) {
    setScreens(list => {
      const next = on ? [...list.filter(v => v !== value), value] : list.filter(v => v !== value);
      return guest && limits ? next.slice(-limits.maxViewports) : next;
    });
  }

  // ---- Everything below is worked out from the events received so far.
  const entries = data.order.map(id => data.byId[id]);
  const records: Json[] = entries.map(e => e.record).filter(Boolean);
  const queued = records.filter(r => r.status !== 'skipped');
  const done = queued.filter(r => !['pending', 'testing'].includes(r.status)).length;
  const verdicts: string[] = [...records.map(r => r.status), ...entries.flatMap(e => e.controls.map(c => c.verdict))];
  const measured = useMemo(() => {
    const list = records.filter(r => r.perf).sort((a, b) => b.perf.loadMs - a.perf.loadMs);
    const longest = Math.max(list[0]?.perf.loadMs ?? 1, 1);
    return list.map(r => ({ ...r, perf: { ...r.perf, longest } }));
  }, [records]);
  const tone = (t: string) => verdicts.filter(k => RESULT[k][1] === t).length;
  const [good, review, bad] = [tone('ok'), tone('attention'), tone('problem')];
  const worst = measured.filter(r => ['very-slow', 'critical'].includes(r.perf.rating));
  const speedView = filter === 'speed';
  const visible = entries.filter(e => e.record && (filter === 'all' || RESULT[e.record.status][1] === filter || e.controls.some(c => RESULT[c.verdict][1] === filter)));
  const count = `${done} of ${plural(queued.length, 'page')} checked`;
  const status = current.paused ? `Paused: ${count}` : current.running ? (queued.length ? `Testing: ${count}` : 'Starting the browser…')
    : stopped || done < queued.length ? `Stopped: ${count}` : `Finished: ${count}`;
  const empty = speedView ? (measured.length ? 'Slowest first. Measured on this computer, so compare pages with each other.' : 'Load times appear here as pages are tested.')
    : visible.length ? '' : filter === 'all' ? 'Results appear here as pages are checked.'
    : filter === 'problem' ? (current.running ? 'No problems found so far.' : 'No problems found in what was checked.') : 'Nothing in this group.';
  const filterCount = (f: Filter) => f === 'all' ? verdicts.length : f === 'speed' ? measured.filter(r => !['fast', 'ok'].includes(r.perf.rating)).length : tone(f);

  const numeric = (id: 'maxPages' | 'maxDepth' | 'maxElements', label: string, min: number, max: number) => {
    const guestMax = guest && limits ? limits[id] : undefined;
    return (
      <label className="field" title={guestMax ? `Guest accounts can use up to ${guestMax}` : undefined}>{label}
        <input id={id} type="number" value={form[id]} min={min} max={guestMax ?? max} onChange={e => set(id, e.target.value)} />
      </label>
    );
  };

  return (
    <Layout>
      <main>
        <form id="form" className="launch" onSubmit={e => { e.preventDefault(); run(false); }}>
          <div className="hero">
            <div className="hero-main">
              <div className="intro">
                <h1>Find what’s broken before your visitors do</h1>
                <p>Enter a website address. Verity-QA opens every page, clicks the buttons, tries the forms and shows you what fails, live.</p>
              </div>
              <div className="address">
                <input id="url" type="url" required placeholder="https://your-site.com" aria-label="Website address" value={form.url} onChange={e => set('url', e.target.value)} />
                <button id="start" className="primary" disabled={current.running}>{current.running ? 'Testing…' : 'Start test'}</button>
              </div>
              <p className="assure">Safe mode never submits a form or sends data. Public websites only on guest accounts.</p>
            </div>
            <div className="sample" aria-hidden="true">
              <div className="chrome"><span>your-site.com</span></div>
              <div className="scan"><i></i></div>
              <ul>
                <li><span className="path">/pricing</span><span className="state"><span className="wait">Checking</span><span className="badge ok">Passed</span></span></li>
                <li><span className="path">/checkout</span><span className="state"><span className="wait">Checking</span><span className="badge problem">Problem</span></span><small>“Place order” button does nothing</small></li>
                <li><span className="path">/contact</span><span className="state"><span className="wait">Checking</span><span className="badge attention">To review</span></span><small>Form has no confirmation message</small></li>
                <li><span className="path">/about</span><span className="state"><span className="wait">Checking</span><span className="badge ok">Passed</span></span></li>
              </ul>
              <p>Example of a result</p>
            </div>
          </div>

          <section className="covers" aria-label="What a test covers">
            <ul>
              <li><b>Pages</b><span>Every page reachable from your start page: broken links, error pages and console errors.</span></li>
              <li><b>Buttons and forms</b><span>Clicked and filled in as a visitor would, then checked for what happened.</span></li>
              <li><b>Speed</b><span>Slow pages are flagged so you know where visitors wait.</span></li>
              <li><b>Screens</b><span>Desktop, tablet and mobile, one after the other.</span></li>
              <li><b>Report</b><span>A shareable report, plus what was fixed and what broke since the last run.</span></li>
            </ul>
          </section>

          <div className="launch-body">
            <details id="options" className="options" open={optionsOpen} onToggle={e => setOptionsOpen((e.currentTarget as HTMLDetailsElement).open)}>
              <summary>Test settings</summary>
              <div className="panels">
                <div className="col">
                  <section className="panel">
                    <h2><svg className="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7l2 2 3-3M3 17l2 2 3-3M12 8h9M12 18h9" /></svg>What to check</h2>
                    <div className="choices">
                      <fieldset className="segmented">
                        <legend>Mode</legend>
                        <label><input type="radio" name="mode" value="dry" checked={mode === 'dry'} onChange={() => setMode('dry')} /><span>Safe</span></label>
                        <label title={guest ? 'Not available for guest accounts' : undefined}><input type="radio" name="mode" value="full" checked={mode === 'full'} disabled={guest} onChange={() => setMode('full')} /><span>Full</span></label>
                      </fieldset>
                      <fieldset className="segmented">
                        <legend>Screens</legend>
                        {['desktop', 'tablet', 'mobile'].map(v => (
                          <label key={v}><input className="viewport" type="checkbox" value={v} checked={screens.includes(v)} onChange={e => toggleScreen(v, e.target.checked)} /><span>{cap(v)}</span></label>
                        ))}
                      </fieldset>
                    </div>
                    {guest && limits && <p className="hint guest-hint">Guest accounts use Safe mode and up to {limits.maxViewports} screens. Full mode is for admin accounts.</p>}
                    <label className="inline"><input id="testElements" type="checkbox" checked={testElements} onChange={e => setTestElements(e.target.checked)} /> Test buttons and forms</label>
                    <p id="modeHelp" className={'hint' + (mode === 'full' ? ' full' : '')}>
                      {mode === 'full' ? 'Full mode submits forms and can create, change or delete data. Use a test copy of your site.' : 'Safe mode does not submit forms and blocks requests that send data.'}
                    </p>
                  </section>

                  <section className="panel">
                    <h2><svg className="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /></svg>Project</h2>
                    <p className="hint">A project saves this site's settings. Run it again later and Verity-QA shows what was fixed and what broke since the last run.</p>
                    <label className="field">Open a saved project
                      <select id="project" value={projectId} onChange={e => { setProjectId(e.target.value); fill(projects.find(p => p.id === e.target.value)); }}>
                        <option value="">None (one-off test)</option>
                        {projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                      </select>
                    </label>
                    <label className="field">Project name <input id="name" placeholder="My shop" value={form.name} onChange={e => set('name', e.target.value)} /></label>
                    <div className="buttons">
                      <button id="save" type="button" className="primary" disabled={current.running} onClick={save}>Save project</button>
                      <button id="all" type="button" className="link" hidden={!projects.length} disabled={current.running} onClick={() => run(true)}>Test all saved projects</button>
                    </div>
                    <p className="hint">Rename, delete and review past results in <a href="/settings">Settings</a>.</p>
                  </section>
                </div>
                <div className="col">
                  <section className="panel">
                    <h2><svg className="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 3h8l4 4v14H7zM15 3v4h4M10 12h6M10 16h6" /></svg>About this site</h2>
                    <label className="field">Description <textarea id="description" rows={2} maxLength={1000} placeholder="Online shop. Visitors browse, add to the cart and check out." value={form.description} onChange={e => set('description', e.target.value)} /></label>
                    <label className="field">Important pages, one per line <textarea id="focusPages" rows={2} placeholder={'/checkout\n/pricing'} value={form.focusPages} onChange={e => set('focusPages', e.target.value)} /></label>
                    <p className="hint">Important pages are tested first and with up to three times as many controls, even when the page limit is reached. The description is printed in the report.</p>
                  </section>
                  <section className="panel">
                    <h2><svg className="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h10M18 7h2M4 17h2M10 17h10M14 5v4M8 15v4" /></svg>Limits</h2>
                    <div className="trio">
                      {numeric('maxPages', 'Pages', 1, 500)}
                      {numeric('maxDepth', 'Link depth', 0, 10)}
                      {numeric('maxElements', 'Controls per page', 1, 200)}
                    </div>
                    <p className="hint">{guest && limits
                      ? `Your guest account allows up to ${limits.maxPages} pages, ${limits.maxDepth} links deep, ${limits.maxElements} controls per page and ${limits.maxViewports} screen sizes per test.`
                      : 'Pages is how many pages to test, link depth is how many clicks away from the first page to go.'}</p>
                  </section>
                  <details className="panel">
                    <summary>Leave things out, and set expected results</summary>
                    <label className="field">Page paths to skip, one per line <textarea id="ignorePaths" rows={3} placeholder="/admin" value={form.ignorePaths} onChange={e => set('ignorePaths', e.target.value)} /></label>
                    <label className="field">Elements to skip (CSS selectors), one per line <textarea id="ignoreSelectors" rows={3} placeholder=".chat-widget" value={form.ignoreSelectors} onChange={e => set('ignoreSelectors', e.target.value)} /></label>
                    <label className="field">Expected results, in JSON format (see the README) <textarea id="expectations" rows={5} spellCheck={false} placeholder={'[{"path": "/shop", "click": "#add", "expect": {"selector": "#count", "increases": true}}]'} value={form.expectations} onChange={e => set('expectations', e.target.value)} /></label>
                  </details>
                </div>
              </div>
            </details>
          </div>
        </form>

        <p id="message" className={'notice' + (message.success ? ' success' : '')} role="alert">{message.text}</p>

        <div className="workspace">
          <div className="runbar">
            <div className="progress">
              <p id="status" role="status">{status}</p>
              <progress id="progress" max={Math.max(queued.length, 1)} value={done} aria-label="Pages checked" />
            </div>
            <div className="transport" hidden={!current.running}>
              <button id="pause" type="button" onClick={() => control(current.paused ? 'resume' : 'pause')}>{current.paused ? 'Resume' : 'Pause'}</button>
              <button id="step" type="button" disabled={!current.paused} onClick={() => control('step')}>Next step</button>
              <button id="stop" type="button" className="danger" onClick={() => { setStopped(true); control('stop'); }}>Stop</button>
              <label className="inline">Speed
                <select id="speed" value={speed} onChange={e => { setSpeed(e.target.value); control('speed', { speed: e.target.value }); }}>
                  <option value="slow">Slow</option><option value="normal">Normal</option><option value="fast">Fast</option>
                </select>
              </label>
            </div>
          </div>

          <ul id="reports">
            {reports.map((r, i) => (
              <li key={i} className={r.failures ? 'problem' : r.completed ? '' : 'attention'}>
                <strong>{r.name}, {cap(r.viewport)}</strong>
                <span>{(r.failures ? `${plural(r.failures, 'problem')} found` : 'No problems detected') + (r.completed ? '' : ' (test did not finish)')}</span>
                {r.comparison && <span>Since last time: {r.comparison.new} new, {r.comparison.stillBroken} still broken, {r.comparison.fixed} fixed</span>}
                <span className="spacer"></span>
                {([['html', 'Download report'], ['json', 'Download data']] as const).map(([format, text]) => (
                  <a key={format} href={`/api/report?key=${encodeURIComponent(r.key)}&id=${encodeURIComponent(r.id)}&format=${format}`}>{text}</a>
                ))}
              </li>
            ))}
          </ul>

          <p id="slowNotice" className="notice">{worst.length ? `${plural(worst.length, 'page')} very slow. ${pathOf(worst[0].url)} took ${duration(worst[0].perf.loadMs)}. Open Speed to see why.` : ''}</p>

          <div className="columns">
            <section className="results" aria-label="Results">
              <div id="health" className="health" hidden={good + review + bad === 0}>
                <div className="bar" aria-hidden="true"><i className="g" style={{ flexGrow: good }}></i><i className="a" style={{ flexGrow: review }}></i><i className="r" style={{ flexGrow: bad }}></i></div>
                <p id="healthText">{good} passed, {review} to review, {bad} {bad === 1 ? 'problem' : 'problems'}</p>
              </div>
              <div id="filters" className="filters" role="group" aria-label="Filter results">
                {FILTERS.map(([f, text]) => (
                  <button key={f} type="button" data-filter={f} aria-pressed={filter === f} onClick={() => { setFilter(f); setOpen({}); }}>{text} <b>{filterCount(f)}</b></button>
                ))}
              </div>
              <ul id="speedList" hidden={!speedView}>{measured.map(r => <SpeedRow key={r.id} r={r} />)}</ul>
              <p id="empty" className="empty">{empty}</p>
              <ul id="pages" hidden={speedView}>
                {entries.map((e, i) => e.record && (
                  <PageRow key={data.order[i]} entry={e} filter={filter} running={current.running}
                    open={open[data.order[i]] ?? filter !== 'all'} onOpen={v => setOpen(o => ({ ...o, [data.order[i]]: v }))} />
                ))}
              </ul>
            </section>

            <div className="viewer">
              <div className="stage">
                <div className="chrome"><span id="address">{address}</span></div>
                <div className="canvas">
                  <img id="screen" alt="Live view of the page being tested" src={frame || undefined} />
                  <p className="idle">The live view appears while a test is running.</p>
                </div>
              </div>
              <details className="activity">
                <summary>Activity <span id="latest">{log[log.length - 1] ?? ''}</span></summary>
                <ol id="log" ref={logEnd}>{log.map((line, i) => <li key={i}>{line}</li>)}</ol>
              </details>
            </div>
          </div>
        </div>
      </main>
      {dialog}
    </Layout>
  );
}
