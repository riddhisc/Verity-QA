import { useEffect, useState } from 'react';
import { Layout } from '../components/Layout';
import { useConfirm } from '../components/Confirm';
import { useSession } from '../session';
import { getJson, post, remember, useEvents, type Json } from '../lib';

const ACTIONS: Record<string, string> = {
  goto: 'Open address', click: 'Click', fill: 'Type text', select: 'Choose option', check: 'Tick box', uncheck: 'Untick box',
  press: 'Press key', expectText: 'Check text appears', expectVisible: 'Check element is visible', expectUrl: 'Check address contains',
};
const NO_ELEMENT = ['goto', 'expectUrl'];
const NO_VALUE = ['click', 'check', 'uncheck', 'expectVisible'];

interface Step { action: string; selector?: string; value?: string; label?: string; unsure?: boolean }

/** A draft survives a page reload. Passwords are never part of it. */
function restore(): { url: string; description: string; steps: Step[] } {
  try {
    const d = JSON.parse(remember.get('script-draft') ?? '');
    if (typeof d.url === 'string' && typeof d.description === 'string' && Array.isArray(d.steps)) return d;
  } catch { /* no draft */ }
  return { url: '', description: '', steps: [] };
}

export default function Scripts() {
  const session = useSession();
  const noWindows = session.windows === false; // the server has no screen, so it cannot show a recording window
  const { ask, dialog } = useConfirm();
  const [draft] = useState(restore);
  const [url, setUrl] = useState(draft.url);
  const [description, setDescription] = useState(draft.description);
  const [steps, setSteps] = useState<Step[]>(draft.steps);
  const [projects, setProjects] = useState<Json[]>([]);
  const [project, setProject] = useState('');
  const [models, setModels] = useState<string[]>([]);
  const [model, setModel] = useState('');
  const [mode, setMode] = useState<'dry' | 'full'>('dry');
  const [password, setPassword] = useState('');
  const [current, setCurrent] = useState({ running: false, recording: false });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState({ text: '', cls: '' });
  const [result, setResult] = useState({ text: '', cls: '' });
  const [status, setStatus] = useState('Not running');
  const [frame, setFrame] = useState('');
  const [stepStatus, setStepStatus] = useState<Record<number, string>>({});

  useEffect(() => { remember.set('script-draft', JSON.stringify({ url, description, steps })); }, [url, description, steps]);
  useEffect(() => {
    getJson('/api/projects').then(setProjects).catch(() => {});
    getJson<string[]>('/api/script/models').then(m => { setModels(m); setModel(m[0] ?? ''); }).catch(() => {});
  }, []);

  useEvents('/api/script/events', {
    state: (s: Json) => { setCurrent(s); setStatus(s.running ? 'Running…' : s.recording ? 'Recording in the other window' : 'Not running'); },
    recorded: (list: Step[]) => setSteps(list),
    frame: (d: string) => setFrame('data:image/jpeg;base64,' + d),
    log: (line: string) => setStatus(line),
    step: ({ index, status }: { index: number; status: string }) => setStepStatus(s => ({ ...s, [index]: status })),
    result: (r: Json) => setResult({ text: r.message, cls: r.result === 'passed' ? 'success' : r.result === 'failed' ? '' : 'review' }),
  });

  const locked = current.running || current.recording || busy;
  const plain = () => steps.map(({ unsure, ...step }) => step);
  const edit = (i: number, change: Partial<Step>) => setSteps(list => list.map((s, j) => j === i ? { ...s, ...change } : s));

  async function call(action: string, data: object = {}): Promise<Json | null> {
    setMessage({ text: '', cls: '' });
    const res = await post('/api/script/' + action, { url, project, ...data });
    if (!res.ok) {
      const error: string = res.data.error ?? 'Something went wrong.';
      setMessage({ text: error.includes('Invalid URL') ? 'Enter the full website address, starting with http' : error, cls: '' });
      return null;
    }
    return res.data;
  }

  async function record() {
    if (!current.recording) {
      if (steps.length && !window.confirm('Recording replaces the current steps. Continue?')) return;
      if (await call('record/start')) setSteps([]);
    } else {
      const done = await call('record/stop');
      if (done?.steps.length) setSteps(done.steps);
    }
  }
  async function generate() {
    setBusy(true);
    const done = await call('generate', { description, model, steps: plain() });
    setBusy(false);
    if (done) {
      setSteps(done.steps.map((s: Step, i: number) => ({ ...s, unsure: done.unknown.includes(i + 1) })));
      setMessage({ text: 'Steps written. A model can misunderstand a task, so read each one before running.', cls: 'success' });
    }
  }
  async function runScript() {
    if (mode === 'full' && !await ask('Run in Full mode?', 'The script will really send data, and can create or change things. Use a test copy with test accounts.', 'Run script')) return;
    setResult({ text: '', cls: '' });
    setStepStatus({});
    await call('run', { steps: plain(), mode, confirmFull: mode === 'full', password });
  }
  async function download() {
    const done = await call('export', { steps: plain() });
    if (!done) return;
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([done.script], { type: 'text/javascript' }));
    link.download = 'automation-script.mjs';
    link.click();
    URL.revokeObjectURL(link.href);
  }

  const picker = (
    <label className="inline">Sign-in from
      <select id="project" value={project} onChange={e => { setProject(e.target.value); const p = projects.find(x => x.id === e.target.value); if (p) setUrl(p.url); }}>
        <option value="">No project</option>
        {projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select>
    </label>
  );

  return (
    <Layout actions={picker}>
      <main>
        <div className="columns">
          <div className="builder">
            <section className="card">
              <label className="field">Website address <input id="url" type="url" placeholder="https://your-site.com" value={url} onChange={e => setUrl(e.target.value)} /></label>
              <label className="field">What should the script do?
                <textarea id="description" rows={3} placeholder="Sign up with an email address and check that a welcome message appears." value={description} onChange={e => setDescription(e.target.value)} /></label>
              <label className="field">Local AI model
                <select id="model" value={model} onChange={e => setModel(e.target.value)}>
                  {models.length ? models.map(m => <option key={m} value={m}>{m}</option>) : <option value="">No local model found</option>}
                </select>
              </label>
              <details id="setup" open={!models.length}>
                <summary>Set up local AI</summary>
                <p>Install the free app Ollama from ollama.com, then download a model, for example with <code>ollama pull qwen2.5-coder:7b</code>. Reload this page. Check the model’s license, and pick a smaller one if your computer is slow.</p>
              </details>
              <div className="buttons">
                <button id="generate" type="button" className="primary" disabled={locked || !model} onClick={generate}>{busy ? 'Reading the site and writing…' : 'Write steps from description'}</button>
                <button id="record" type="button" disabled={current.running || busy || noWindows} title={noWindows ? 'Recording needs a screen. It works on your own computer only.' : ''} onClick={record}>{current.recording ? 'Stop recording' : 'Record my actions'}</button>
              </div>
              <p className="hint">You can use both: record first, then let the model add checks. Recording opens a real browser where your actions really happen, so use a test account.</p>
            </section>

            <p id="message" className={'notice ' + message.cls} role="alert">{message.text}</p>

            <section className="card">
              <h2>Steps</h2>
              <p className="hint">Check each step. Edit anything that is wrong.</p>
              <ol id="steps">
                {steps.map((step, i) => (
                  <li key={i} className={stepStatus[i] ?? (step.unsure ? 'unsure' : '')}>
                    <b>{i + 1}</b>
                    <select aria-label={`Action for step ${i + 1}`} value={step.action} onChange={e => edit(i, { action: e.target.value })}>
                      {Object.entries(ACTIONS).map(([value, text]) => <option key={value} value={value}>{text}</option>)}
                    </select>
                    <button type="button" onClick={() => setSteps(list => list.filter((_, j) => j !== i))}>Remove</button>
                    {!NO_ELEMENT.includes(step.action) && <>
                      {step.label && <small>On “{step.label}”</small>}
                      <input className="wide" placeholder="CSS selector of the element" aria-label={`Element for step ${i + 1}`} value={step.selector ?? ''} onChange={e => edit(i, { selector: e.target.value })} />
                    </>}
                    {!NO_VALUE.includes(step.action) && <input className="wide" placeholder="Value" aria-label={`Value for step ${i + 1}`} value={step.value ?? ''} onChange={e => edit(i, { value: e.target.value })} />}
                    {step.unsure && <small>The model chose an element that was not seen on the site. Check it.</small>}
                  </li>
                ))}
              </ol>
              <div className="buttons">
                <button id="add" type="button" disabled={locked} onClick={() => setSteps(list => [...list, { action: 'expectText', selector: 'body', value: '' }])}>Add step</button>
                <button id="clear" type="button" disabled={locked} onClick={() => { if (window.confirm('Remove all steps?')) setSteps([]); }}>Clear all</button>
              </div>
            </section>
          </div>

          <div className="viewer">
            <div className="card runner">
              <fieldset className="segmented">
                <legend>Mode</legend>
                <label><input type="radio" name="mode" value="dry" checked={mode === 'dry'} onChange={() => setMode('dry')} /><span>Safe</span></label>
                <label><input type="radio" name="mode" value="full" checked={mode === 'full'} onChange={() => setMode('full')} /><span>Full</span></label>
              </fieldset>
              <label className="inline" id="passwordBox" hidden={!steps.some(s => s.value === '{{PASSWORD}}')}>Password <input id="password" type="password" autoComplete="off" value={password} onChange={e => setPassword(e.target.value)} /></label>
              <button id="run" type="button" className="primary" disabled={locked || !steps.length} onClick={runScript}>Run script</button>
              <button id="stop" type="button" className="danger" hidden={!current.running} onClick={() => call('control', { action: 'stop' })}>Stop</button>
              <button id="download" type="button" disabled={locked || !steps.length} onClick={download}>Download script</button>
            </div>
            <p id="result" className={'notice ' + result.cls} role="status">{result.text}</p>
            <div className="stage">
              <div className="chrome"><span id="status">{status}</span></div>
              <div className="canvas">
                <img id="screen" alt="Live view of the script running" src={frame || undefined} />
                <p className="idle">The live view appears when you run the script.</p>
              </div>
            </div>
          </div>
        </div>
      </main>
      {dialog}
    </Layout>
  );
}
