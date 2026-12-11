const $ = id => document.getElementById(id);
// textContent everywhere: names and addresses come from the sites under test.
const el = (tag, text, cls) => {
  const node = document.createElement(tag);
  if (text !== undefined && text !== '') node.textContent = text;
  if (cls) node.className = cls;
  return node;
};
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const when = iso => new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });

let session = { role: 'owner', user: '', passwordProtected: false };
let projects = [];
let runs = [];
let busy = { login: null };
let poll = 0;

function notify(text, success = false) {
  $('message').textContent = text;
  $('message').classList.toggle('success', success);
}
async function call(path, data) {
  notify('');
  try {
    const res = await fetch(path, data === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) });
    const body = await res.json();
    if (!res.ok) { notify(body.error ?? 'Something went wrong.'); return null; }
    return body;
  } catch { notify('Could not reach the server. Check your connection and try again.'); return null; }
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

// Tabs
const tabs = ['projects', 'history', 'account'];
function show(name) {
  if (!tabs.includes(name)) name = 'projects';
  for (const t of tabs) {
    $(t).hidden = t !== name;
    $('tab-' + t).setAttribute('aria-selected', String(t === name));
    $('tab-' + t).tabIndex = t === name ? 0 : -1;
  }
  if (location.hash !== '#' + name) history.replaceState(null, '', '#' + name);
}
for (const t of tabs) $('tab-' + t).onclick = () => show(t);
$('tabs-hint')?.remove();

// Projects
const lastRun = id => runs.find(r => r.key === id);
function drawProjects() {
  $('noProjects').hidden = projects.length > 0;
  $('projectList').replaceChildren(...projects.map(p => {
    const item = el('li', '', 'st-card');
    const head = el('div', '', 'st-head');
    head.append(el('h3', p.name), el('span', p.url, 'hint st-url'));
    const facts = [];
    const important = (p.focusPages ?? []).length;
    facts.push(important ? plural(important, 'important page') : 'No important pages set');
    const consoleFact = { off: 'Console not recorded', 'fail-errors': 'Fails on console errors', 'fail-all': 'Fails on any console message' }[p.consolePolicy];
    if (consoleFact) facts.push(consoleFact);
    const last = lastRun(p.id);
    facts.push(last ? `Last test ${when(last.startedAt)}: ${last.completed ? (last.problems ? plural(last.problems, 'problem') : 'no problems') : 'incomplete'}` : 'Not tested yet');
    item.append(head);
    if (p.description) item.append(el('p', p.description, 'st-desc'));
    item.append(el('p', facts.join(' · '), 'hint'));
    const buttons = el('div', '', 'buttons');
    const open = el('a', 'Open and test', 'st-open');
    open.href = '/?project=' + encodeURIComponent(p.id);
    const remove = el('button', 'Delete', 'danger');
    remove.type = 'button';
    remove.onclick = async () => {
      if (!await ask('Delete this project?', `"${p.name}" and its saved sign-in will be removed. Past results stay in History.`, 'Delete project')) return;
      if (await call('/api/projects/delete', { id: p.id })) { await load(); notify('Project deleted.', true); }
    };
    buttons.append(open, remove);
    item.append(buttons);
    if (session.role === 'owner') item.append(signIn(p));
    return item;
  }));
}

function signIn(p) {
  const box = el('div', '', 'st-signin');
  box.append(el('h4', 'Saved sign-in'));
  const active = busy.login === p.id;
  box.append(el('p', active ? 'Sign in inside the browser window that opened, then press Save my sign-in.'
    : p.signedIn ? 'A sign-in is saved and is used when this project is tested.'
    : 'Only needed for pages behind a login. This opens a browser window on the computer running Verity-QA, so it does not work on a hosted server.', 'hint'));
  const buttons = el('div', '', 'buttons');
  const mk = (text, cls, fn, disabled = false) => { const b = el('button', text, cls); b.type = 'button'; b.disabled = disabled; b.onclick = fn; return b; };
  if (active) {
    buttons.append(
      mk('Save my sign-in', 'primary', async () => { if (await call('/api/login/save', {})) { await load(); notify('Sign-in saved.', true); } }),
      mk('Cancel', '', async () => { if (await call('/api/login/cancel', {})) await load(); }));
  } else {
    buttons.append(mk(p.signedIn ? 'Sign in again' : 'Open sign-in window', '', async () => { const s = await call('/api/login/start', { project: p.id }); if (s) { busy = s; drawProjects(); watch(); } }, !!busy.login || session.windows === false));
    if (session.windows === false) buttons.append(el('span', 'Sign-in windows need a screen. They work on your own computer only.', 'hint'));
  }
  box.append(buttons);
  return box;
}

// The sign-in window can be closed by hand, so check now and then while one is open.
function watch() {
  clearInterval(poll);
  if (!busy.login) return;
  poll = setInterval(async () => {
    const s = await fetch('/api/state').then(r => r.json()).catch(() => null);
    if (s && s.login !== busy.login) { clearInterval(poll); await load(); }
  }, 3000);
}

// History
function drawHistory() {
  const keep = $('filter').value;
  const names = new Map(runs.map(r => [r.key, r.name]));
  $('filter').replaceChildren(new Option('All projects and sites', ''), ...[...names].map(([k, n]) => new Option(n, k)));
  $('filter').value = names.has(keep) ? keep : '';
  const shown = runs.filter(r => !$('filter').value || r.key === $('filter').value);
  $('noHistory').hidden = runs.length > 0;
  $('historyTable').hidden = shown.length === 0;
  $('historyCount').textContent = runs.length ? `${plural(shown.length, 'saved result')}` : '';
  $('historyRows').replaceChildren(...shown.map(r => {
    const row = el('tr');
    const cell = (child, label) => { const td = el('td'); td.dataset.label = label; td.append(child); row.append(td); return td; };
    cell(document.createTextNode(when(r.startedAt)), 'When');
    const site = el('div');
    site.append(el('strong', r.name), el('div', r.url, 'hint st-url'));
    cell(site, 'Project or site');
    cell(document.createTextNode(r.viewport[0].toUpperCase() + r.viewport.slice(1)), 'Screen');
    cell(document.createTextNode(r.mode === 'dry' ? 'Safe' : 'Full'), 'Mode');
    const result = !r.completed ? ['Incomplete', 'attention'] : r.problems ? [plural(r.problems, 'problem'), 'problem'] : ['No problems', 'ok'];
    cell(el('span', result[0], 'badge ' + result[1]), 'Result');
    const c = r.comparison;
    cell(document.createTextNode(c ? `${c.new} new, ${c.stillBroken} still broken, ${c.fixed} fixed` : 'First test'), 'Since last time');
    const actions = el('div', '', 'st-actions');
    for (const [format, text] of [['html', 'Report'], ['json', 'Data']]) {
      const a = el('a', text);
      a.href = `/api/report?key=${encodeURIComponent(r.key)}&id=${encodeURIComponent(r.id)}&format=${format}`;
      actions.append(a);
    }
    const remove = el('button', 'Delete', 'link danger');
    remove.type = 'button';
    remove.onclick = async () => {
      if (!await ask('Delete this result?', `The ${when(r.startedAt)} result for ${r.name} will be removed.`, 'Delete result')) return;
      if (await call('/api/runs/delete', { key: r.key, id: r.id })) { await load(); notify('Result deleted.', true); }
    };
    actions.append(remove);
    cell(actions, 'Actions');
    return row;
  }));
}
$('filter').onchange = drawHistory;

// Account
function drawAccount() {
  const owner = session.role === 'owner';
  $('who').textContent = session.passwordProtected ? `Signed in as ${session.user}` : 'Running on your own computer. No sign-in is needed.';
  $('kind').textContent = owner ? 'Admin account: every feature is available.' : 'Guest account. These limits keep the shared server fair for everyone:';
  $('limits').hidden = owner || !session.limits;
  if (!owner && session.limits) {
    const l = session.limits;
    $('limits').replaceChildren(...[
      'Safe mode only, and only public websites',
      `Up to ${l.maxPages} pages per test and ${l.maxViewports} screen sizes`,
      `${l.dailyRuns} tests a day, ${l.maxMinutes} minutes per test`,
      `Up to ${l.maxProjects} saved projects`,
    ].map(t => el('li', t)));
  }
  $('signout').hidden = !session.passwordProtected;
}
$('signout').onclick = async () => { await fetch('/api/logout', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }); location.href = '/login'; };

async function load() {
  [session, projects, runs, busy] = await Promise.all([
    fetch('/api/session').then(r => r.json()), fetch('/api/projects').then(r => r.json()),
    fetch('/api/history').then(r => r.json()), fetch('/api/state').then(r => r.json()),
  ]).catch(() => { notify('Could not load your settings. Reload the page.'); return [session, projects, runs, busy]; });
  drawProjects(); drawHistory(); drawAccount(); watch();
}
show(location.hash.slice(1));
window.addEventListener('hashchange', () => show(location.hash.slice(1)));
load();
