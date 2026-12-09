const $ = id => document.getElementById(id);
const ACTIONS = {
  goto: 'Open address', click: 'Click', fill: 'Type text', select: 'Choose option', check: 'Tick box', uncheck: 'Untick box',
  press: 'Press key', expectText: 'Check text appears', expectVisible: 'Check element is visible', expectUrl: 'Check address contains',
};
const NO_ELEMENT = ['goto', 'expectUrl'];
const NO_VALUE = ['click', 'check', 'uncheck', 'expectVisible'];
let steps = [];
let current = { recording: false, running: false };
let busy = false;
let noWindows = false; // the server has no screen, so it cannot show a recording window
fetch('/api/session').then(r => r.json()).then(x => { noWindows = x.windows === false; buttons(); }).catch(() => {});

const el = (tag, text, cls) => {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (cls) node.className = cls;
  return node;
};
const notice = (id, text, cls = '') => { $(id).textContent = text; $(id).className = 'notice ' + cls; };

// A draft survives a page reload. Passwords are never part of it.
function save() {
  try { localStorage.setItem('script-draft', JSON.stringify({ url: $('url').value, description: $('description').value, steps })); } catch {}
}
function restore() {
  try {
    const draft = JSON.parse(localStorage.getItem('script-draft'));
    $('url').value = draft.url; $('description').value = draft.description; steps = draft.steps;
  } catch {}
}

function input(step, key, placeholder, label) {
  const box = el('input', '', 'wide');
  box.value = step[key] ?? '';
  box.placeholder = placeholder;
  box.setAttribute('aria-label', label);
  box.oninput = () => { step[key] = box.value; save(); buttons(); };
  return box;
}

function draw() {
  $('steps').replaceChildren(...steps.map((step, i) => {
    const row = el('li', '', step.unsure ? 'unsure' : '');
    const action = el('select');
    action.setAttribute('aria-label', `Action for step ${i + 1}`);
    action.append(...Object.entries(ACTIONS).map(([value, text]) => new Option(text, value)));
    action.value = step.action;
    action.onchange = () => { step.action = action.value; save(); draw(); };
    const remove = el('button', 'Remove');
    remove.type = 'button';
    remove.onclick = () => { steps.splice(i, 1); save(); draw(); };
    row.append(el('b', String(i + 1)), action, remove);
    if (!NO_ELEMENT.includes(step.action)) {
      if (step.label) row.append(el('small', `On “${step.label}”`));
      row.append(input(step, 'selector', 'CSS selector of the element', `Element for step ${i + 1}`));
    }
    if (!NO_VALUE.includes(step.action)) row.append(input(step, 'value', 'Value', `Value for step ${i + 1}`));
    if (step.unsure) row.append(el('small', 'The model chose an element that was not seen on the site. Check it.'));
    return row;
  }));
  buttons();
}

function buttons() {
  const locked = current.running || current.recording || busy;
  $('record').textContent = current.recording ? 'Stop recording' : 'Record my actions';
  $('record').disabled = current.running || busy || noWindows;
  $('record').title = noWindows ? 'Recording needs a screen. It works on your own computer only.' : '';
  $('generate').disabled = locked || !$('model').value;
  $('generate').textContent = busy ? 'Reading the site and writing…' : 'Write steps from description';
  $('run').disabled = $('download').disabled = locked || !steps.length;
  $('add').disabled = $('clear').disabled = locked;
  $('stop').hidden = !current.running;
  $('passwordBox').hidden = !steps.some(s => s.value === '{{PASSWORD}}');
}

async function post(action, data = {}) {
  notice('message', '');
  try {
    const res = await fetch('/api/script/' + action, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ url: $('url').value, project: $('project').value, ...data }),
    });
    const result = await res.json();
    if (!res.ok) { notice('message', result.error.includes('Invalid URL') ? 'Enter the full website address, starting with http' : result.error); return null; }
    return result;
  } catch {
    notice('message', 'Verity-QA is not responding. Check that "npm start" is still running.');
    return null;
  }
}
const plain = () => steps.map(({ unsure, ...step }) => step);

$('record').onclick = async () => {
  if (!current.recording) {
    if (steps.length && !window.confirm('Recording replaces the current steps. Continue?')) return;
    if (await post('record/start')) { steps = []; save(); draw(); }
  } else {
    const done = await post('record/stop');
    if (done?.steps.length) { steps = done.steps; save(); draw(); }
  }
};
$('generate').onclick = async () => {
  busy = true; buttons();
  const done = await post('generate', { description: $('description').value, model: $('model').value, steps: plain() });
  busy = false;
  if (done) {
    steps = done.steps.map((s, i) => ({ ...s, unsure: done.unknown.includes(i + 1) }));
    save();
    notice('message', 'Steps written. A model can misunderstand a task, so read each one before running.', 'success');
  }
  draw();
};
$('run').onclick = async () => {
  const mode = document.querySelector('input[name=mode]:checked').value;
  if (mode === 'full') {
    const box = $('confirm');
    box.returnValue = 'no';
    box.showModal();
    await new Promise(resolve => box.addEventListener('close', resolve, { once: true }));
    if (box.returnValue !== 'yes') return;
  }
  notice('result', '');
  draw();
  await post('run', { steps: plain(), mode, confirmFull: mode === 'full', password: $('password').value });
};
$('stop').onclick = () => post('control', { action: 'stop' });
$('add').onclick = () => { steps.push({ action: 'expectText', selector: 'body', value: '' }); save(); draw(); };
$('clear').onclick = () => { if (window.confirm('Remove all steps?')) { steps = []; save(); draw(); } };
$('download').onclick = async () => {
  const done = await post('export', { steps: plain() });
  if (!done) return;
  const link = el('a');
  link.href = URL.createObjectURL(new Blob([done.script], { type: 'text/javascript' }));
  link.download = 'automation-script.mjs';
  link.click();
  URL.revokeObjectURL(link.href);
};
$('url').oninput = $('description').oninput = save;

const events = new EventSource('/api/script/events');
const on = (type, fn) => events.addEventListener(type, e => fn(JSON.parse(e.data)));
on('state', s => {
  current = s;
  $('status').textContent = s.running ? 'Running…' : s.recording ? 'Recording in the other window' : 'Not running';
  buttons();
});
on('recorded', list => { steps = list; save(); draw(); });
on('frame', data => { $('screen').src = 'data:image/jpeg;base64,' + data; });
on('log', line => { $('status').textContent = line; });
on('step', ({ index, status }) => { const row = $('steps').children[index]; if (row) row.className = status; });
on('result', r => notice('result', r.message, r.result === 'passed' ? 'success' : r.result === 'failed' ? '' : 'review'));

async function load() {
  restore();
  draw();
  const projects = await (await fetch('/api/projects')).json();
  $('project').append(...projects.map(p => new Option(p.name, p.id)));
  $('project').onchange = () => { const p = projects.find(x => x.id === $('project').value); if (p) { $('url').value = p.url; save(); } };
  const models = await (await fetch('/api/script/models')).json();
  $('model').append(...(models.length ? models.map(m => new Option(m, m)) : [new Option('No local model found', '')]));
  $('setup').open = !models.length;
  buttons();
}
load();
