const $ = id => document.getElementById(id);
const repos = new Map();
let run = { status: 'idle' };
let prevStatus = 'idle';
let doneAt = '';

// textContent everywhere: names and commit titles come from outside.
const el = (tag, text, cls) => {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (cls) node.className = cls;
  return node;
};
const link = (text, href) => {
  const a = el('a', text);
  if (href.startsWith('https://github.com')) a.href = href;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  return a;
};
const STATE = { failing: ['Failing', 'problem'], warning: ['Needs a look', 'attention'], running: ['Running', 'active'], passing: ['Healthy', 'ok'], unknown: ['No workflows', ''] };
const VERDICT = { fix: ['Fix first', 'problem'], investigate: ['Look into it', 'attention'], rerun: ['Re-run it', 'attention'], ok: ['Healthy', 'ok'], wait: ['Running now', 'active'], none: ['No runs', ''] };
const badge = ([text, tone]) => el('span', text, 'badge ' + tone);
const ago = iso => {
  const minutes = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
  return minutes < 60 ? `${minutes} min ago` : minutes < 2880 ? `${Math.round(minutes / 60)} h ago` : `${Math.round(minutes / 1440)} days ago`;
};

function history(runs) {
  const box = el('span', '', 'history');
  box.setAttribute('role', 'img');
  box.setAttribute('aria-label', 'Recent runs, oldest first: ' + [...runs].reverse().map(r => r.conclusion ?? r.status).join(', '));
  for (const r of [...runs].reverse()) {
    const bad = ['failure', 'timed_out', 'startup_failure'].includes(r.conclusion);
    const good = ['success', 'skipped', 'neutral'].includes(r.conclusion);
    const cell = el('i', '', r.status !== 'completed' ? 'active' : bad ? 'problem' : good ? 'ok' : 'attention');
    cell.title = `${r.conclusion ?? r.status}, ${ago(r.createdAt)}, ${r.branch}`;
    box.append(cell);
  }
  return box;
}

const open = new Set();
function draw() {
  const list = [...repos.values()];
  const needs = list.flatMap(repo => repo.workflows.map(wf => ({ repo, wf })))
    .filter(x => ['fix', 'investigate', 'rerun'].includes(x.wf.verdict))
    .sort((a, b) => ['fix', 'investigate', 'rerun'].indexOf(a.wf.verdict) - ['fix', 'investigate', 'rerun'].indexOf(b.wf.verdict));

  $('needs').replaceChildren(...needs.map(({ repo, wf }) => {
    const item = el('li', '', 'row');
    const title = el('p', '', 'row-title');
    title.append(badge(VERDICT[wf.verdict]), link(repo.name, repo.url), el('span', wf.name));
    const failed = wf.failedJobs.map(j => j.failedStep ? `${j.name}, step ${j.failedStep}` : j.name).join('; ');
    const foot = el('p', '', 'row-title hint');
    foot.append(history(wf.recent), el('span', `Last finished run ${ago(wf.latest.createdAt)} on ${wf.latest.branch}`), link('Open the run on GitHub', wf.latest.url));
    item.append(title, el('p', wf.advice));
    if (failed) item.append(el('p', 'Failed at: ' + failed, 'hint'));
    item.append(foot);
    return item;
  }));

  const rank = r => r.status === 'error' ? 0.5 : r.status === 'done' ? Object.keys(STATE).indexOf(r.state) : 10;
  $('repos').replaceChildren(...list.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name)).map(repo => {
    const item = el('li', '', 'row');
    const details = el('details');
    details.open = open.has(repo.fullName);
    details.ontoggle = () => details.open ? open.add(repo.fullName) : open.delete(repo.fullName);
    const summary = el('summary');
    const state = repo.status === 'done' ? STATE[repo.state] : repo.status === 'error' ? ['Could not scan', 'problem'] : repo.status === 'scanning' ? ['Scanning', 'active'] : ['Waiting', ''];
    summary.append(badge(state), el('strong', ' ' + repo.name), el('span', ` ${repo.workflows.length} workflow${repo.workflows.length === 1 ? '' : 's'}`, 'hint'));
    details.append(summary);
    if (repo.error || repo.note) details.append(el('p', repo.error || repo.note));
    for (const wf of repo.workflows) {
      const line = el('p', '', 'row-title');
      line.append(badge(STATE[wf.state]), el('span', wf.name), history(wf.recent), el('span', ago(wf.latest.createdAt), 'hint'), link('Latest run', wf.latest.url));
      details.append(line);
    }
    item.append(details);
    return item;
  }));

  const active = ['running', 'stopping'].includes(run.status);
  const done = list.filter(r => r.status === 'done' || r.status === 'error').length;
  const failedScans = list.filter(r => r.status === 'error').length;
  const total = list.reduce((n, r) => n + r.workflows.length, 0);
  const limited = run.status === 'error' && /rate limit/i.test(run.error || '');
  const wfs = list.flatMap(r => r.workflows);
  const count = state => wfs.filter(w => w.state === state).length;
  const failing = count('failing'), warning = count('warning'), running = count('running'), passing = count('passing');
  const name = list[0] ? list[0].fullName : run.target;
  const n = (k, word) => `${k} ${word}${k === 1 ? '' : 's'}`;
  let result = null;
  if (run.status === 'finished') {
    result = failedScans ? ['problem', 'Finished: the repository could not be read', (list[0] && list[0].error) || 'GitHub did not let us read it. Check that the link is right and the repository is public.']
      : !wfs.length ? ['attention', 'Finished: no workflow runs found', `${name} has no GitHub Actions runs yet, so there is nothing to check. Workflows live in a .github/workflows folder and run when code is pushed.`]
      : failing ? ['problem', `Finished: ${n(failing, 'workflow')} failing`, `The latest run of ${failing === 1 ? 'one workflow' : failing + ' workflows'} in ${name} failed. Read “Needs action” below for what to fix.`]
      : warning ? ['attention', `Finished: ${n(warning, 'workflow')} worth a look`, `Nothing is failing right now, but ${warning === 1 ? 'one workflow has' : warning + ' workflows have'} had problems recently. Details are below.`]
      : ['ok', 'Finished: everything is healthy', `The latest run of ${wfs.length === 1 ? 'the workflow' : 'all ' + wfs.length + ' workflows'} in ${name} passed.` + (running ? ` ${n(running, 'run')} still in progress.` : '')];
  } else if (run.status === 'stopped') result = ['attention', 'Stopped', 'The scan was stopped before it finished. Press Scan workflows to start again.'];
  else if (run.status === 'error' && !limited) result = ['problem', 'The scan stopped early', run.error];
  if (['running', 'stopping'].includes(prevStatus) && ['finished', 'stopped', 'error'].includes(run.status)) {
    doneAt = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    setTimeout(() => $('result').scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 200);
  }
  prevStatus = run.status;
  $('result').hidden = !result;
  if (result) {
    $('result').className = 'gh-result ' + result[0];
    $('resultIcon').textContent = result[0] === 'ok' ? '✓' : result[0] === 'problem' ? '!' : 'i';
    $('status').textContent = result[1];
    $('resultText').textContent = result[2];
    $('counts').replaceChildren(...(run.status === 'finished' && !failedScans ? [[failing, 'problem', 'failing'], [warning, 'attention', 'need a look'], [running, 'active', 'running'], [passing, 'ok', 'healthy']].filter(c => c[0] > 0).map(c => badge([`${c[0]} ${c[2]}`, c[1]])) : []));
    $('doneAt').textContent = doneAt ? `Scanned at ${doneAt}` : '';
  }
  const notice = $('rateNotice');
  notice.hidden = !limited;
  if (limited) {
    const at = run.rateLimit && run.rateLimit.resetAt ? new Date(run.rateLimit.resetAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '';
    notice.textContent = 'GitHub’s free limit is used up for now. Without a token GitHub allows 60 requests an hour, shared by everyone using this site. ' + (at ? `It resets at ${at}. ` : '') + 'The site owner can raise it to 5,000 an hour by setting GITHUB_TOKEN on the server.';
  }
  const scanning = list.find(r => r.status === 'scanning');
  $('progress').hidden = !active;
  $('step').textContent = scanning && scanning.step ? scanning.step : `Reading ${run.target || ''} from GitHub…`;
  if (scanning && scanning.stepTotal) $('bar').value = (scanning.stepDone || 0) / scanning.stepTotal; else $('bar').removeAttribute('value');
  $('needsBox').hidden = $('allBox').hidden = !list.length;
  // Say "nothing needs action" only about what was really read.
  $('none').textContent = needs.length ? '' : active || run.status !== 'finished' || failedScans ? 'Nothing found in what was read so far.' : 'No workflow needs a re-run or a fix.';
  $('start').disabled = active;
  $('stop').hidden = !active;
  const left = run.rateLimit ? ` Requests left this hour: ${run.rateLimit.remaining} of ${run.rateLimit.limit}.` : '';
  $('access').textContent = (run.authenticated ? 'Using the GITHUB_TOKEN set on this computer.' : 'Public repositories only. Without a GITHUB_TOKEN, GitHub allows 60 requests an hour.') + left + ' This only reads from GitHub.';
}

async function post(action, data = {}) {
  $('message').textContent = '';
  try {
    const res = await fetch('/api/github/' + action, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) });
    if (!res.ok) $('message').textContent = (await res.json()).error;
  } catch { $('message').textContent = 'Verity-QA is not responding. Check that "npm start" is still running.'; }
}
$('form').onsubmit = e => {
  e.preventDefault();
  const text = $('input').value.trim().replace(/^(https?:\/\/)?(www\.)?github\.com\//i, '').replace(/^\/+/, '');
  if (text.split('/').filter(Boolean).length < 2) {
    $('message').textContent = text ? 'That is a profile link. Paste a link to one repository, like https://github.com/owner/repository.' : 'Paste a link to one repository, like https://github.com/owner/repository.';
    return;
  }
  try { localStorage.setItem('github-input', $('input').value); } catch {}
  post('start', { input: $('input').value, maxRepos: 1, includeForks: false });
};
$('stop').onclick = () => post('stop');
try { $('input').value = localStorage.getItem('github-input') ?? ''; } catch {}

// Redraw at most a few times a second: a scan sends many updates.
let waiting = false;
const later = () => { if (!waiting) { waiting = true; setTimeout(() => { waiting = false; draw(); }, 150); } };
const events = new EventSource('/api/github/events');
const on = (type, fn) => events.addEventListener(type, e => { fn(JSON.parse(e.data)); later(); });
on('snapshot', s => { run = s.run; repos.clear(); for (const r of s.repos) repos.set(r.fullName, r); });
on('run', r => { run = r; });
on('repo', r => repos.set(r.fullName, r));

document.querySelectorAll('[data-fill]').forEach(b => b.addEventListener('click', () => { $('input').value = b.dataset.fill; $('input').focus(); }));
