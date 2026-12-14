import { useEffect, useMemo, useReducer, useRef, useState, type ReactElement } from 'react';
import { Layout } from '../components/Layout';
import { Link } from '../router';
import './setup.css';
import { Badge } from '../components/Badge';
import { useConfirm } from '../components/Confirm';
import { useSession } from '../session';
import { LEVEL_NAME, RESULT, SERIOUS, afterLoad, cap, consoleCounts, consoleGroups, consoleSentence, getJson, pathOf, plural, post, useEvents, when, type ConsoleGroup, type Json } from '../lib';

const FIELDS = ['url', 'name', 'maxPages', 'maxDepth', 'maxElements', 'ignoreSelectors', 'ignorePaths', 'expectations', 'description', 'focusPages', 'consolePolicy', 'consoleIgnore'] as const;
type Field = typeof FIELDS[number];
type Form = Record<Field, string>;
const EMPTY: Form = { url: '', name: '', maxPages: '50', maxDepth: '3', maxElements: '30', ignoreSelectors: '', ignorePaths: '', expectations: '', description: '', focusPages: '', consolePolicy: 'report', consoleIgnore: '' };
const CLEARED: Field[] = ['name', 'expectations', 'description', 'focusPages', 'ignoreSelectors', 'ignorePaths', 'consoleIgnore'];
const CONSOLE_CHOICES: [string, string][] = [
  ['report', 'Show console problems in the results (default)'],
  ['fail-errors', 'Fail a page when it has a console error or a script crash'],
  ['fail-all', 'Fail a page on any console message, including warnings'],
  ['off', 'Do not record the console'],
];
const LIMITED: Field[] = ['maxPages', 'maxDepth', 'maxElements'];

const SCREENS: [string, ReactElement][] = [
  ['desktop', <path key="d" d="M3 5h18v11H3zM9 20h6M12 16v4" />],
  ['tablet', <path key="t" d="M6 3h12a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM11 18h2" />],
  ['mobile', <path key="m" d="M8 3h8a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM11 18h2" />],
];
const SCREEN_NAME: Record<string, string> = { desktop: 'Computer', tablet: 'Tablet', mobile: 'Phone' };
const COVERS: [string, string, string, string, string][] = [
  ['M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1', 'Broken pages', 'Finds links that lead nowhere and pages that show errors.', 'A link to /old-offer shows “404 not found”', 'bad'],
  ['M5 3l14 7-6 2-2 6z', 'Buttons that do nothing', 'Clicks every button and fills in forms the way a visitor would.', '“Add to cart” is clicked and nothing happens', 'accent'],
  ['M4 5h16v14H4zM8 10l3 2-3 2M13 14h3', 'Hidden errors', 'Catches errors that happen behind the scenes, even when the page looks fine.', 'A script error stops the checkout from loading', 'review'],
  ['M4 16a8 8 0 1 1 16 0M12 16l4-5', 'Slow pages, any screen', 'Shows which pages make visitors wait, on computer, tablet and phone.', 'The home page takes 6 seconds on a phone', 'good'],
];
const RATING: Record<string, [string, string]> = { fast: ['Fast', 'ok'], ok: ['Acceptable', 'ok'], slow: ['Slow', 'attention'], 'very-slow': ['Very slow', 'attention'], critical: ['Unusable', 'problem'] };
const duration = (ms?: number) => ms === undefined ? 'not measured' : ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`;
const size = (bytes: number) => bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.round(bytes / 1024)} KB`;

// ---- Results: one entry per page, each with the controls found on it.
interface Entry { record?: Json; controls: Json[] }
interface Results { order: number[]; byId: Record<number, Entry> }
type Action = { type: 'reset' } | { type: 'page'; record: Json } | { type: 'control'; control: Json };
const NONE: Results = { order: [], byId: {} };
/** One sample file (a photo, a PDF) that upload buttons and file fields receive during a test. */
function SampleFile({ guest }: { guest: boolean }) {
  const [file, setFile] = useState<{ name?: string; size?: number; kinds?: string[] }>({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { getJson<typeof file>('/api/sample').then(setFile).catch(() => {}); }, []);
  const limit = guest ? 2 : 8;
  async function choose(picked: File | undefined) {
    if (!picked) return;
    setError('');
    if (picked.size > limit * 1_000_000) return setError(`That file is too big. The limit is ${limit} MB.`);
    setBusy(true);
    const data = await new Promise<string>((done, fail) => {
      const reader = new FileReader();
      reader.onload = () => done(String(reader.result).split(',')[1] ?? '');
      reader.onerror = () => fail(reader.error);
      reader.readAsDataURL(picked);
    }).catch(() => '');
    const res = await post('/api/sample', { name: picked.name, data });
    setBusy(false);
    if (!res.ok) return setError(res.data.error);
    setFile(f => ({ ...f, name: res.data.name, size: res.data.size }));
  }
  async function remove() {
    await post('/api/sample/delete');
    setFile(f => ({ kinds: f.kinds }));
  }
  return (
    <div>
      <h3>Sample file for uploads</h3>
      <p className="hint">Some sites need a photo or a document, such as a barcode scanner or a profile picture. Choose one and Verity-QA hands it to every upload button and file field it meets. It stays in your account and is never sent anywhere except the site you test.</p>
      {file.name
        ? <p id="sampleName"><b>{file.name}</b> ({Math.max(1, Math.round((file.size ?? 0) / 1000))} KB) <button type="button" className="link" onClick={remove}>Remove</button></p>
        : <p className="hint" id="sampleName">No file chosen. Upload buttons will be marked “not verified”.</p>}
      <label className="field">{file.name ? 'Replace it' : 'Choose a file'} (up to {limit} MB{file.kinds ? `, ${file.kinds.join(', ')}` : ''})
        <input id="sampleFile" type="file" disabled={busy} accept={file.kinds?.map(k => '.' + k).join(',')} onChange={e => { choose(e.target.files?.[0]); e.target.value = ''; }} />
      </label>
      <p id="sampleError" className="error" role="alert">{error}</p>
    </div>
  );
}

function results(state: Results, a: Action): Results {
  if (a.type === 'reset') return NONE;
  const id: number = a.type === 'page' ? a.record.id : a.control.pageId;
  const old = state.byId[id];
  const entry: Entry = a.type === 'page' ? { ...(old ?? { controls: [] }), record: a.record } : { ...(old ?? { controls: [] }), controls: [...(old?.controls ?? []), a.control] };
  return { order: old ? state.order : [...state.order, id], byId: { ...state.byId, [id]: entry } };
}

type Filter = 'all' | 'problem' | 'attention' | 'ok' | 'speed' | 'console';
const FILTERS: [Filter, string][] = [['all', 'All'], ['problem', 'Problems'], ['attention', 'To review'], ['ok', 'Passed'], ['speed', 'Speed'], ['console', 'Console']];

function ConsoleItem({ g }: { g: ConsoleGroup }) {
  const where = g.source ? `${g.source}${g.line ? ':' + g.line : ''}` : '';
  return (
    <li className={'con-item ' + (SERIOUS.includes(g.level) ? 'problem' : 'attention')}>
      <p className="con-text"><span className={'badge ' + (SERIOUS.includes(g.level) ? 'problem' : 'attention')}>{LEVEL_NAME[g.level] ?? g.level}</span> <span className="con-msg">{g.text}</span>{g.count > 1 && <strong className="con-count"> seen {g.count} times</strong>}</p>
      <p className="hint">{plural(g.pages.length, 'page')}: {g.pages.slice(0, 5).join(', ')}{g.pages.length > 5 ? ` and ${g.pages.length - 5} more` : ''}</p>
      {where && <p className="hint">Source: {where}</p>}
      {g.control && <p className="hint">While testing: {g.control}</p>}
      <p className="hint">First seen {afterLoad(g.atMs)}</p>
      {g.stack && <details><summary>Show the stack</summary><pre className="con-stack">{g.stack}</pre></details>}
    </li>
  );
}

function ConsoleView({ records }: { records: Json[] }) {
  const groups = consoleGroups(records);
  const live = groups.filter(g => !g.ignored), ignored = groups.filter(g => g.ignored);
  const dropped = records.reduce((n, r) => n + (r.consoleDropped ?? 0), 0);
  return (
    <div id="consoleView" className="con-view">
      {!groups.length && <p className="empty">The browser console is quiet so far. Errors, crashes and warnings from the pages appear here.</p>}
      <ul>{live.map(g => <ConsoleItem key={g.key} g={g} />)}</ul>
      {dropped > 0 && <p className="hint con-dropped">{plural(dropped, 'more message')} were not listed because a page had over 100 different ones.</p>}
      {ignored.length > 0 && (
        <details className="con-ignored"><summary>Ignored ({ignored.reduce((n, g) => n + g.count, 0)})</summary>
          <p className="hint">These match your ignore list. They never fail a test.</p>
          <ul>{ignored.map(g => <ConsoleItem key={g.key} g={g} />)}</ul>
        </details>
      )}
    </div>
  );
}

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
  const con = consoleCounts([r]);
  return (
    <li className="page">
      <div className="head">
        <span className="path">{path === '/' ? '/ (home page)' : path}</span>
        <Badge tone={RESULT[r.status][1]}>{label}</Badge>
        {con.total > 0 && <span className={'badge con-badge ' + (con.serious ? 'problem' : 'attention')} title="Console messages on this page">Console {con.total}</span>}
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

  const [saveNote, setSaveNote] = useState<{ text: string; ok: boolean }>({ text: '', ok: false });
  const [allRuns, setAllRuns] = useState<Json[]>([]);
  const notify = (text: string, success = false) => setMessage({ text, success });
  const limited = (field: Field, value: string) => {
    const max = guest && limits ? { maxPages: limits.maxPages, maxDepth: limits.maxDepth, maxElements: limits.maxElements }[field as 'maxPages'] : undefined;
    return max !== undefined && value !== '' && Number(value) > max ? String(max) : value;
  };
  const set = (field: Field, value: string) => setForm(f => ({ ...f, [field]: LIMITED.includes(field) ? limited(field, value) : value }));
  // Guests have lower limits than the defaults, so bring the numbers inside them.
  // Otherwise the hidden fields are invalid and the browser silently blocks Start test.
  useEffect(() => {
    if (!guest || !limits) return;
    setForm(f => ({ ...f, maxPages: limited('maxPages', f.maxPages), maxDepth: limited('maxDepth', f.maxDepth), maxElements: limited('maxElements', f.maxElements) }));
  }, [guest, limits, form.maxPages, form.maxDepth, form.maxElements]);

  // Past results of the open project, refreshed after every test.
  useEffect(() => {
    if (!projectId || current.running) return;
    getJson('/api/history').then(setAllRuns).catch(() => setAllRuns([]));
  }, [projectId, current.running]);
  const past = allRuns.filter(r => r.key === projectId).slice(0, 4);
  const openProject = projects.find(p => p.id === projectId);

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
        if (!p) { if (CLEARED.includes(field)) next[field] = ''; if (field === 'consolePolicy') next[field] = 'report'; continue; }
        if (field === 'consolePolicy') { next[field] = p[field] ?? 'report'; continue; }
        if (field === 'url' && !p.url) continue; // saved with only a name: keep what is typed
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
    const name = form.name.trim();
    if (!name) return setSaveNote({ text: 'Type a name for the project first.', ok: false });
    const res = await post('/api/projects', form);
    if (!res.ok) return setSaveNote({ text: res.data.error, ok: false });
    await loadProjects(res.data.id);
    setSaveNote({ text: form.url ? `Saved “${name}”. Open it any time from “Or open a saved one”.` : `Saved “${name}” without an address. Type the address at the top and press Start test to link it.`, ok: true });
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
  const consoleView = filter === 'console';
  const con = useMemo(() => consoleCounts(records), [records]);
  const sentence = useMemo(() => consoleSentence(records), [records]);
  const visible = entries.filter(e => e.record && (filter === 'all' || RESULT[e.record.status][1] === filter || e.controls.some(c => RESULT[c.verdict][1] === filter)));
  const count = `${done} of ${plural(queued.length, 'page')} checked`;
  const finished = !current.running && !stopped && queued.length > 0 && done === queued.length;
  const status = current.paused ? `Paused: ${count}` : current.running ? (queued.length ? `Testing: ${count}` : 'Starting the browser…')
    : stopped || done < queued.length ? `Stopped: ${count}` : `Finished: ${count}`;
  const empty = consoleView ? '' : speedView ? (measured.length ? 'Slowest first. Measured on this computer, so compare pages with each other.' : 'Load times appear here as pages are tested.')
    : visible.length ? '' : filter === 'all' ? 'Results appear here as pages are checked.'
    : filter === 'problem' ? (current.running ? 'No problems found so far.' : 'No problems found in what was checked.') : 'Nothing in this group.';
  const filterCount = (f: Filter) => f === 'all' ? verdicts.length : f === 'speed' ? measured.filter(r => !['fast', 'ok'].includes(r.perf.rating)).length : f === 'console' ? con.total : tone(f);

  const list = (names: string[]) => names.length < 2 ? names.join('') : names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1];
  const summary = `${testElements ? 'Tries buttons and forms' : 'Only checks that pages load'} on ${screens.length ? list(['desktop', 'tablet', 'mobile'].filter(v => screens.includes(v)).map(v => SCREEN_NAME[v].toLowerCase())) : 'no screen yet, pick one below'}, up to ${plural(Number(form.maxPages) || 0, 'page')}. ${mode === 'dry' ? 'Nothing gets submitted.' : 'Forms are really submitted.'}`;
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
              {projects.length > 0 && (
                <div className="saved-row" role="group" aria-label="Saved projects">
                  <span>Your saved projects:</span>
                  {projects.map(p => (
                    <button key={p.id} type="button" aria-pressed={projectId === p.id} disabled={current.running}
                      onClick={() => { setProjectId(p.id); fill(p); }}>{p.name}</button>
                  ))}
                </div>
              )}
              <p id="message" className={'notice' + (message.success ? ' success' : '')} role="alert">{message.text}</p>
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

          <section className="covers cards" aria-labelledby="coversTitle">
            <div className="covers-in">
              <h2 id="coversTitle">What every test looks for</h2>
              <p>Paste your address above. Verity-QA visits your site like a visitor, then gives you a report you can download and share, with what is broken, slow or confusing.</p>
              <ul>
                {COVERS.map(([icon, title, text, example, tone]) => (
                  <li key={title} className={'tone-' + tone}>
                    <i className="cover-ico"><svg viewBox="0 0 24 24" aria-hidden="true"><path d={icon} /></svg></i>
                    <b>{title}</b><span>{text}</span>
                    <em className="cover-eg"><small>Example</small>{example}</em>
                  </li>
                ))}
              </ul>
            </div>
          </section>

          <div className="launch-body">
            <details id="options" className="options setup" open={optionsOpen} onToggle={e => setOptionsOpen((e.currentTarget as HTMLDetailsElement).open)}>
              <summary>Test settings</summary>
              <p className="setup-summary" role="status">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
                <span><b>Ready.</b> {summary}</span>
              </p>

              <div className="setup-cols">
                <section className="setup-card">
                  <h2><i className="card-ico"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg></i>What should we check?</h2>
                  <fieldset className="tiles" aria-label="Mode">
                    <label className="tile">
                      <input type="radio" name="mode" value="dry" checked={mode === 'dry'} onChange={() => setMode('dry')} />
                      <span className="tile-body"><b>Look only</b><small>Safe. Nothing is submitted.</small></span>
                    </label>
                    <label className="tile" title={guest ? 'Not available for guest accounts' : undefined}>
                      <input type="radio" name="mode" value="full" checked={mode === 'full'} disabled={guest} onChange={() => setMode('full')} />
                      <span className="tile-body"><b>Use it for real</b><small>Forms are submitted.</small></span>
                    </label>
                  </fieldset>
                  <p id="modeHelp" className={'hint' + (mode === 'full' ? ' full' : '')}>
                    {mode === 'full' ? 'Full mode can create, change or delete data. Use a test copy of your site.' : 'Safe mode does not submit forms and blocks requests that send data.'}
                  </p>
                  {guest && limits && <p className="hint guest-hint">Guest accounts use safe mode. The other mode is for admin accounts.</p>}
                  <label className="switch"><input id="testElements" type="checkbox" role="switch" checked={testElements} onChange={e => setTestElements(e.target.checked)} />
                    <span>Also try buttons and forms<small>Turn off to only check that pages load.</small></span></label>
                </section>

                <section className="setup-card">
                  <h2><i className="card-ico"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 5h14v10H3zM7 19h6" /></svg></i>Which screens?</h2>
                  <p className="lead">Pick one or more. Each screen is tested one after the other.</p>
                  <fieldset className="tiles three tall" aria-label="Screens">
                    {SCREENS.map(([v, icon]) => (
                      <label key={v} className="tile">
                        <input className="viewport" type="checkbox" value={v} checked={screens.includes(v)} onChange={e => toggleScreen(v, e.target.checked)} />
                        <span className="tile-body"><svg viewBox="0 0 24 24" aria-hidden="true">{icon}</svg><b>{SCREEN_NAME[v]}</b></span>
                      </label>
                    ))}
                  </fieldset>
                  <p className="hint">{guest && limits ? `Guest accounts can test up to ${limits.maxViewports} screens.` : 'More screens means a longer test.'}</p>
                </section>

                <section className="setup-card">
                  <h2><i className="card-ico"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /></svg></i>Save this site for later</h2>
                  <p className="lead">Optional. Save a name now and add the address later. Every test of the project is kept together, so you can compare runs.</p>
                  <label className="field">Project name <input id="name" placeholder="My shop" value={form.name} onChange={e => { set('name', e.target.value); setSaveNote({ text: '', ok: false }); }} /></label>
                  <div className="buttons">
                    <button id="save" type="button" className="primary" disabled={current.running} onClick={save}>Save project</button>
                    <button id="all" type="button" className="link" hidden={!projects.length} disabled={current.running} onClick={() => run(true)}>Test all saved projects</button>
                  </div>
                  <p className={'save-note' + (saveNote.ok ? ' ok' : '')} role="status" hidden={!saveNote.text}>{saveNote.text}</p>
                  <label className="field">Or open a saved one
                    <select id="project" value={projectId} onChange={e => { setProjectId(e.target.value); fill(projects.find(p => p.id === e.target.value)); }}>
                      <option value="">None (one-off test)</option>
                      {projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                    </select>
                  </label>
                  {openProject && (
                    <div className="past">
                      <h3>Past tests of {openProject.name}</h3>
                      {past.length === 0
                        ? <p className="hint">Not tested yet. {openProject.url ? 'Press Start test.' : 'Type the address at the top and press Start test.'}</p>
                        : <ul>
                            {past.map(r => {
                              const c = r.comparison;
                              const result = !r.completed ? 'Incomplete' : r.problems ? plural(r.problems, 'problem') : 'No problems';
                              return (
                                <li key={r.key + r.id}>
                                  <span>{when(r.startedAt)} · {cap(r.viewport)}</span>
                                  <b>{result}</b>
                                  <small>{c ? `${c.new} new, ${c.stillBroken} still broken, ${c.fixed} fixed` : 'First test'}</small>
                                  <a href={`/api/report?key=${encodeURIComponent(r.key)}&id=${encodeURIComponent(r.id)}&format=html`}>Report</a>
                                </li>
                              );
                            })}
                          </ul>}
                      <Link to={'/settings?project=' + encodeURIComponent(openProject.id) + '#history'}>See all results</Link>
                    </div>
                  )}
                  <p className="hint">Rename, delete and review past results in <Link to="/settings">Settings</Link>.</p>
                </section>
              </div>

              <details className="setup-more">
                <summary><b>More options</b><span>How many pages to check, important pages, a sample file for uploads, things to skip, console problems</span></summary>
                <div className="more-grid">
                  <div>
                    <h3>How much to check</h3>
                    <div className="trio">
                      {numeric('maxPages', 'Pages', 1, 500)}
                      {numeric('maxDepth', 'Clicks from the first page', 0, 10)}
                      {numeric('maxElements', 'Buttons per page', 1, 200)}
                    </div>
                    <p className="hint">{guest && limits
                      ? `Your guest account allows up to ${limits.maxPages} pages, ${limits.maxDepth} clicks deep and ${limits.maxElements} buttons per page.`
                      : 'A smaller number makes the test finish sooner.'}</p>
                  </div>
                  <div>
                    <h3>About this site</h3>
                    <label className="field">What is it? <textarea id="description" rows={2} maxLength={1000} placeholder="Online shop. Visitors browse, add to the cart and check out." value={form.description} onChange={e => set('description', e.target.value)} /></label>
                    <label className="field">Pages that matter most, one per line <textarea id="focusPages" rows={2} placeholder={'/checkout\n/pricing'} value={form.focusPages} onChange={e => set('focusPages', e.target.value)} /></label>
                    <p className="hint">These are tested first and in more depth.</p>
                  </div>
                  <SampleFile guest={guest} />
                  <div>
                    <h3>Leave things out</h3>
                    <label className="field">Page paths to skip, one per line <textarea id="ignorePaths" rows={2} placeholder="/admin" value={form.ignorePaths} onChange={e => set('ignorePaths', e.target.value)} /></label>
                    <label className="field">Elements to skip (CSS selectors), one per line <textarea id="ignoreSelectors" rows={2} placeholder=".chat-widget" value={form.ignoreSelectors} onChange={e => set('ignoreSelectors', e.target.value)} /></label>
                  </div>
                  <div>
                    <h3>Console problems</h3>
                    <label className="field">When the browser console shows a problem
                      <select id="consolePolicy" value={form.consolePolicy} onChange={e => set('consolePolicy', e.target.value)}>
                        {CONSOLE_CHOICES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                      </select>
                    </label>
                    <label className="field">Console messages to ignore, one per line <textarea id="consoleIgnore" rows={2} placeholder={'thirdparty-widget*\nResizeObserver loop'} value={form.consoleIgnore} onChange={e => set('consoleIgnore', e.target.value)} /></label>
                    <p className="hint">Ignored messages are still listed under "Ignored", but they never fail a test. Use * for any text.</p>
                  </div>
                  <div>
                    <h3>Expected results</h3>
                    <label className="field">In JSON format (see the README) <textarea id="expectations" rows={5} spellCheck={false} placeholder={'[{"path": "/shop", "click": "#add", "expect": {"selector": "#count", "increases": true}}]'} value={form.expectations} onChange={e => set('expectations', e.target.value)} /></label>
                  </div>
                </div>
              </details>
            </details>
          </div>
        </form>

        <div className="workspace">
          <div className="runbar">
            <div className="progress">
              <p id="status" role="status">{status}</p>
              <p id="consoleSummary" className={'console-summary' + (con.serious ? ' problem' : '')} aria-live="polite">{finished && records.length ? (sentence ? `Finished: ${sentence}` : form.consolePolicy === 'off' ? '' : 'Finished: no console problems found') : ''}</p>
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
                <p id="healthText">{good} passed, {review} to review, {bad} {bad === 1 ? 'problem' : 'problems'}{sentence ? `. Console: ${sentence}` : ''}</p>
              </div>
              <div id="filters" className="filters" role="group" aria-label="Filter results">
                {FILTERS.map(([f, text]) => (
                  <button key={f} type="button" data-filter={f} aria-pressed={filter === f} onClick={() => { setFilter(f); setOpen({}); }}>{text} <b className={f === 'console' && con.serious ? 'red' : undefined}>{filterCount(f)}</b></button>
                ))}
              </div>
              {consoleView && <ConsoleView records={records} />}
              <ul id="speedList" hidden={!speedView}>{measured.map(r => <SpeedRow key={r.id} r={r} />)}</ul>
              <p id="empty" className="empty">{empty}</p>
              <ul id="pages" hidden={speedView || consoleView}>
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
