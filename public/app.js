const $ = id => document.getElementById(id);
const pages = new Map(); // page id -> { item, head, group, list, record, controls }

// textContent everywhere: page titles and errors come from the site under test.
const el = (tag, text, cls) => {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (cls) node.className = cls;
  return node;
};

// Plain wording and a colour group for every result.
const RESULT = {
  pending: ['Waiting', ''], testing: ['Checking', 'active'], passed: ['Passed', 'ok'], warning: ['Warning', 'attention'],
  failed: ['Failed', 'problem'], skipped: ['Skipped', ''], working: ['Works', 'ok'], broken: ['Broken', 'problem'],
  'no-effect': ['No visible effect', 'attention'], 'not-verified': ['Not verified', 'attention'],
};
const badge = key => el('span', RESULT[key][0], 'badge ' + RESULT[key][1]);
const badge2 = ([text, tone]) => el('span', text, 'badge ' + tone);
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const pathOf = address => { const u = new URL(address); return u.pathname + u.search + u.hash; };

const fields = ['url', 'name', 'maxPages', 'maxDepth', 'maxElements', 'ignoreSelectors', 'ignorePaths', 'expectations', 'description', 'focusPages'];
let projects = [];
let current = { running: false, paused: false, login: null };
let filter = 'all';
let stopped = false;

function notify(text, success = false) {
  const target = $('settings').open ? $('settingsMessage') : $('message');
  $('message').textContent = $('settingsMessage').textContent = '';
  target.textContent = text;
  target.classList.toggle('success', success);
}

async function post(path, data) {
  notify('');
  try {
    const res = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) });
    const result = await res.json();
    if (!res.ok) { notify(result.error); return null; }
    return result;
  } catch {
    notify('SiteTester is not responding. Check that "npm start" is still running.');
    return null;
  }
}

function ask(title, text, action) {
  $('confirmTitle').textContent = title;
  $('confirmText').textContent = text;
  $('confirmYes').textContent = action;
  const box = $('confirm');
  box.returnValue = 'no';
  box.showModal();
  return new Promise(resolve => box.addEventListener('close', () => resolve(box.returnValue === 'yes'), { once: true }));
}

const values = () => Object.fromEntries(fields.map(f => [f, $(f).value]));
const mode = () => document.querySelector('input[name=mode]:checked').value;

async function loadProjects(selected = $('project').value) {
  projects = await (await fetch('/api/projects')).json();
  $('project').replaceChildren(new Option('None (one-off test)', ''), ...projects.map(p => new Option(p.name, p.id)));
  $('project').value = projects.some(p => p.id === selected) ? selected : '';
  buttons();
}

$('project').onchange = () => {
  const p = projects.find(x => x.id === $('project').value);
  for (const f of fields) {
    if (!p) { if (['name', 'expectations', 'description', 'focusPages'].includes(f) || f.startsWith('ignore')) $(f).value = ''; continue; }
    $(f).value = f === 'expectations' ? (p[f].length ? JSON.stringify(p[f], null, 2) : '') : Array.isArray(p[f]) ? p[f].join('\n') : p[f] ?? '';
  }
  buttons();
};

function modeHelp() {
  const full = mode() === 'full';
  $('modeHelp').textContent = full
    ? 'Full mode submits forms and can create, change or delete data. Use a test copy of your site.'
    : 'Safe mode does not submit forms and blocks requests that send data.';
  $('modeHelp').classList.toggle('full', full);
}
document.querySelectorAll('input[name=mode]').forEach(r => { r.onchange = modeHelp; });

async function run(all) {
  const chosen = mode();
  const viewports = [...document.querySelectorAll('.viewport:checked')].map(c => c.value);
  if (chosen === 'full' && !await ask('Run a full test?', 'Forms will really be submitted and data can be created, changed or deleted. Only continue on a test copy with test accounts.', 'Run full test')) return;
  await post('/api/start', {
    ...values(), all, mode: chosen, confirmFull: chosen === 'full', project: $('project').value, speed: $('speed').value,
    testElements: $('testElements').checked, viewports,
  });
}
$('form').onsubmit = e => { e.preventDefault(); run(false); };
$('all').onclick = () => run(true);
$('stop').onclick = () => { stopped = true; post('/api/control', { action: 'stop' }); };
$('pause').onclick = () => post('/api/control', { action: current.paused ? 'resume' : 'pause' });
$('step').onclick = () => post('/api/control', { action: 'step' });
$('speed').onchange = () => post('/api/control', { action: 'speed', speed: $('speed').value });

$('openSettings').onclick = () => { notify(''); $('settings').showModal(); };
$('closeSettings').onclick = () => $('settings').close();
$('save').onclick = async () => {
  if (!$('url').value) return notify('Close settings and enter the website address first.');
  const p = await post('/api/projects', values());
  if (p) { await loadProjects(p.id); notify('Project saved', true); }
};
$('remove').onclick = async () => {
  const id = $('project').value;
  if (id && await ask('Delete this project?', 'Its settings and saved sign-in will be removed.', 'Delete project')
    && await post('/api/projects/delete', { id })) { await loadProjects(''); $('project').onchange(); }
};
$('signin').onclick = () => post('/api/login/start', { project: $('project').value });
$('signinSave').onclick = async () => { if (await post('/api/login/save', {})) { await loadProjects(); notify('Sign-in saved', true); } };
$('signinCancel').onclick = () => post('/api/login/cancel', {});

function buttons() {
  const { running, paused, login } = current;
  $('pause').textContent = paused ? 'Resume' : 'Pause';
  document.body.classList.toggle('running', running);
  $('start').disabled = running;
  $('start').textContent = running ? 'Testing…' : 'Start test';
  $('all').hidden = !projects.length;
  $('all').disabled = running;
  document.querySelector('.transport').hidden = !running;
  $('step').disabled = !paused;
  const p = projects.find(x => x.id === $('project').value);
  $('remove').disabled = !p || running;
  $('signin').hidden = !!login;
  $('signin').disabled = !p;
  $('signinSave').hidden = $('signinCancel').hidden = !login;
  $('signinStatus').textContent = login ? 'Sign in inside the browser window that opened, then save.'
    : !p ? 'Save or choose a project first.' : p.signedIn ? 'Your saved sign-in will be used.' : 'Needed only for pages behind a login.';
}

const RATING = { fast: ['Fast', 'ok'], ok: ['Acceptable', 'ok'], slow: ['Slow', 'attention'], 'very-slow': ['Very slow', 'attention'], critical: ['Unusable', 'problem'] };
const duration = ms => ms === undefined ? 'not measured' : ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`;
const size = bytes => bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.round(bytes / 1024)} KB`;
const openSpeed = new Set();
let speedDrawn = '';

/** Pages slowest first, with advice. */
function drawSpeed(records) {
  const measured = records.filter(r => r.perf).sort((a, b) => b.perf.loadMs - a.perf.loadMs);
  const signature = measured.map(r => `${r.id}:${r.perf.loadMs}`).join();
  if (signature === speedDrawn) return measured;
  speedDrawn = signature;
  const longest = Math.max(measured[0]?.perf.loadMs ?? 1, 1);
  $('speedList').replaceChildren(...measured.map(r => {
    const perf = r.perf, item = el('li', '', 'page'), details = el('details'), summary = el('summary');
    const bar = el('progress');
    bar.max = longest;
    bar.value = perf.loadMs;
    bar.setAttribute('aria-hidden', 'true');
    summary.append(el('span', pathOf(r.url), 'path'), el('strong', ' ' + duration(perf.loadMs)), badge2(RATING[perf.rating]), bar);
    details.open = openSpeed.has(r.id);
    details.ontoggle = () => details.open ? openSpeed.add(r.id) : openSpeed.delete(r.id);
    details.append(summary,
      el('p', `Server answered in ${duration(perf.ttfbMs)}. First content ${duration(perf.fcpMs)}. Main content ${duration(perf.lcpMs)}.`),
      el('p', `${plural(perf.requestCount, 'request')}, ${size(perf.transferBytes)} downloaded.`),
      ...(perf.suggestions.length ? perf.suggestions.map(t => el('p', t, 'tip')) : [el('p', 'No speed problems found.')]),
      ...perf.slowestRequests.slice(0, 3).map(q => el('p', `${duration(q.durationMs)}: ${q.url}`, 'hint')));
    item.append(details);
    return item;
  }));
  return measured;
}

/** Progress, filter counts and which rows are visible. */
function refresh() {
  const entries = [...pages.values()];
  const records = entries.map(p => p.record).filter(Boolean);
  const queued = records.filter(r => r.status !== 'skipped');
  const done = queued.filter(r => !['pending', 'testing'].includes(r.status)).length;
  const all = [...records.map(r => r.status), ...entries.flatMap(p => p.controls.map(c => c.verdict))];

  const measured = drawSpeed(records);
  const speed = filter === 'speed';
  $('speedList').hidden = !speed;
  $('pages').hidden = speed;
  const worst = measured.filter(r => ['very-slow', 'critical'].includes(r.perf.rating));
  $('slowNotice').textContent = worst.length ? `${plural(worst.length, 'page')} very slow. ${pathOf(worst[0].url)} took ${duration(worst[0].perf.loadMs)}. Open Speed to see why.` : '';

  for (const button of $('filters').children) {
    const f = button.dataset.filter;
    if (f === 'speed') { button.querySelector('b').textContent = measured.filter(r => !['fast', 'ok'].includes(r.perf.rating)).length; continue; }
    button.querySelector('b').textContent = f === 'all' ? all.length : all.filter(k => RESULT[k][1] === f).length;
  }

  let shown = 0;
  for (const p of entries) {
    if (!p.record) continue;
    let matching = 0;
    for (const c of p.controls) {
      c.node.hidden = filter !== 'all' && RESULT[c.verdict][1] !== filter;
      if (!c.node.hidden) matching++;
    }
    p.item.hidden = filter !== 'all' && RESULT[p.record.status][1] !== filter && !matching;
    if (!p.item.hidden) shown++;
    p.group.hidden = !matching;
    const broken = p.controls.filter(c => c.verdict === 'broken').length;
    p.group.firstChild.textContent = plural(p.controls.length, 'control') + (broken ? `, ${broken} broken` : '');
    // Pages that were never reached must not look as if they are still queued.
    const mark = p.head.querySelector('.badge');
    if (p.record.status === 'pending') mark.textContent = current.running ? 'Waiting' : 'Not reached';
    if (p.record.status === 'testing' && !current.running) mark.textContent = 'Interrupted';
  }
  $('empty').textContent = speed ? (measured.length ? 'Slowest first. Measured on this computer, so compare pages with each other.' : 'Load times appear here as pages are tested.')
    : shown ? '' : filter === 'all' ? 'Results appear here as pages are checked.'
    : filter === 'problem' ? (current.running ? 'No problems found so far.' : 'No problems found in what was checked.')
    : 'Nothing in this group.';

  $('progress').max = Math.max(queued.length, 1);
  $('progress').value = done;
  const count = `${done} of ${plural(queued.length, 'page')} checked`;
  $('status').textContent = current.paused ? `Paused: ${count}`
    : current.running ? (queued.length ? `Testing: ${count}` : 'Starting the browser…')
    : stopped || done < queued.length ? `Stopped: ${count}` : `Finished: ${count}`;
}

$('filters').onclick = e => {
  const button = e.target.closest('button');
  if (!button) return;
  filter = button.dataset.filter;
  for (const b of $('filters').children) b.setAttribute('aria-pressed', String(b === button));
  // Open the control lists when someone is looking for something specific.
  for (const p of pages.values()) p.group.open = filter !== 'all';
  refresh();
};

function pageEntry(id) {
  let p = pages.get(id);
  if (!p) {
    const item = el('li', '', 'page'), head = el('div', '', 'head'), group = el('details', '', 'group'), list = el('ul');
    group.append(el('summary'), list);
    group.hidden = true;
    group.open = filter !== 'all';
    item.append(head, group);
    $('pages').append(item);
    p = { item, head, group, list, controls: [] };
    pages.set(id, p);
  }
  return p;
}

function render(r) {
  document.body.dataset.view = 'run';
  const p = pageEntry(r.id);
  p.record = r;
  // After a reload, show which site these results belong to.
  if (r.id === 0 && !$('url').value) $('url').value = r.url;
  const open = p.head.querySelector('details')?.open;
  const path = pathOf(r.url);
  p.head.replaceChildren(el('span', path === '/' ? '/ (home page)' : path, 'path'), badge(r.status));
  const seconds = r.loadMs === undefined ? '' : r.loadMs < 1000 ? `Loaded in ${r.loadMs} ms` : `Loaded in ${(r.loadMs / 1000).toFixed(1)} s`;
  const facts = [r.focus ? 'important page' : '', seconds, r.httpStatus >= 400 ? `error code ${r.httpStatus}` : ''].filter(Boolean).join(', ');
  if (facts) p.head.append(el('span', facts, 'meta'));
  const problems = [
    ...(r.note ? [r.note] : []),
    ...r.exceptions.map(t => 'Script error: ' + t),
    ...r.consoleErrors.map(t => 'Console error: ' + t),
    ...r.failedRequests.map(t => 'Failed request: ' + t),
  ];
  if (r.httpStatus >= 400) problems.unshift(`The server answered with error code ${r.httpStatus}.`);
  if (r.perf && !['fast', 'ok'].includes(r.perf.rating)) problems.push(`Slow to load (${duration(r.perf.loadMs)}). See Speed for advice.`);
  if (problems.length) {
    const details = el('details');
    details.open = open;
    if (r.parent) problems.push('Linked from: ' + r.parent);
    details.append(el('summary', 'What happened'), ...problems.map(t => el('p', t)));
    p.head.append(details);
  }
  if (r.status === 'testing') $('address').textContent = r.url;
  refresh();
}

function control(e) {
  const p = pageEntry(e.pageId);
  const node = el('li', '', 'control');
  const details = el('details');
  const where = el('p');
  where.append(el('code', e.selector));
  details.append(el('summary', `${e.kind[0].toUpperCase() + e.kind.slice(1)}: ${e.label}`), el('p', e.detail), where);
  node.append(details, badge(e.verdict));
  p.list.append(node);
  p.controls.push({ node, verdict: e.verdict });
  if (e.verdict === 'broken') p.group.open = true; // failures should not be hidden away
  $('address').textContent = e.url;
  refresh();
}

function report(r) {
  const c = r.comparison;
  const item = el('li', '', r.failures ? 'problem' : r.completed ? '' : 'attention');
  const screen = r.viewport[0].toUpperCase() + r.viewport.slice(1);
  item.append(el('strong', `${r.name}, ${screen}`),
    el('span', (r.failures ? `${plural(r.failures, 'problem')} found` : 'No problems detected') + (r.completed ? '' : ' (test did not finish)')));
  if (c) item.append(el('span', `Since last time: ${c.new} new, ${c.stillBroken} still broken, ${c.fixed} fixed`));
  item.append(el('span', '', 'spacer'));
  for (const [format, text] of [['html', 'Download report'], ['json', 'Download data']]) {
    const a = el('a', text);
    a.href = `/api/report?key=${encodeURIComponent(r.key)}&id=${encodeURIComponent(r.id)}&format=${format}`;
    item.append(a);
  }
  $('reports').append(item);
}

const events = new EventSource('/api/events');
const on = (type, fn) => events.addEventListener(type, e => fn(JSON.parse(e.data)));
on('reset', () => {
  stopped = false;
  pages.clear();
  openSpeed.clear();
  speedDrawn = '';
  $('speedList').replaceChildren();
  $('pages').replaceChildren();
  $('log').replaceChildren();
  $('latest').textContent = '';
  $('screen').removeAttribute('src');
  $('address').textContent = 'No page open';
  refresh();
});
on('page', render);
on('element', control);
on('report', report);
on('reports', list => { $('reports').replaceChildren(); list.forEach(report); });
on('frame', data => { $('screen').src = 'data:image/jpeg;base64,' + data; });
on('log', line => {
  $('log').append(el('li', line));
  $('log').scrollTop = $('log').scrollHeight;
  $('latest').textContent = line;
  if (line.startsWith('Run failed')) notify(line.replace('Run failed', 'The test could not run'));
  if (line === 'Run stopped') { stopped = true; refresh(); }
});
on('state', s => {
  current = s;
  if (s.running) document.body.dataset.view = 'run';
  buttons();
  refresh();
});
modeHelp();
loadProjects();
