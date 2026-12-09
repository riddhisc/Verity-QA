// Routes for the automation script section. The server has already checked host and origin.
import { existsSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { Recorder } from './recorder.ts';
import { generate, models, readSite } from './ai.ts';
import { scriptRunner } from './script-runner.ts';
import { validate, toScript, type Step } from './steps.ts';
import * as store from './store.ts';
import { canOpenWindows, NO_WINDOWS } from './display.ts';

/** Each signed-in person gets their own copy of this state. */
export function createScripts() {
const clients = new Set<ServerResponse>();
let recorder: Recorder | null = null;
let starting = false;
let runner: ReturnType<typeof scriptRunner>['browser'] | null = null;
let generating = false;

const send = (res: ServerResponse, type: string, data: unknown) => res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
function broadcast(type: string, data: unknown) {
  for (const res of clients) {
    if (type === 'frame' && res.writableLength > 1_000_000) continue;
    send(res, type, data);
  }
}
const state = () => ({ recording: !!recorder, running: !!runner });

const address = (v: unknown) => {
  const url = new URL(String(v));
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Only http and https addresses');
  return url.href;
};

/** A saved sign-in is used only for the website it was saved for. */
async function sessionFor(url: string, id: unknown) {
  const project = (await store.projects()).find(p => p.id === id);
  if (!project || new URL(project.url).origin !== new URL(url).origin) return undefined;
  return store.loadSession(project.id);
}

function scriptEvents(req: IncomingMessage, res: ServerResponse) {
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
  send(res, 'state', state());
  if (recorder) send(res, 'recorded', recorder.steps);
  clients.add(res);
  req.on('close', () => clients.delete(res));
}

const scriptModels = models;

async function scriptAction(action: string, input: any): Promise<unknown> {
  if (action === 'control') {
    if (input.action === 'stop') runner?.stop();
    return state();
  }
  if (action === 'record/stop') {
    const current = recorder;
    recorder = null;
    const steps = current ? await current.stop() : [];
    broadcast('state', state());
    return { steps };
  }
  const url = address(input.url);
  if (action === 'export') return { script: toScript(url, validate(input.steps, url)) };
  if (action === 'record/start') {
    if (!canOpenWindows()) throw new Error(NO_WINDOWS);
    if (recorder || starting || runner) throw new Error('Finish the current recording or run first');
    starting = true;
    try {
      const next: Recorder = new Recorder(
        steps => broadcast('recorded', steps),
        // The window was closed by hand: keep what was recorded.
        () => { if (recorder === next) { recorder = null; broadcast('state', state()); void next.stop(); } });
      await next.start(url, await sessionFor(url, input.project));
      recorder = next;
    } finally { starting = false; }
    broadcast('state', state());
    return state();
  }
  if (action === 'generate') {
    const description = String(input.description ?? '').trim().slice(0, 2000);
    if (!description) throw new Error('Describe the task first');
    if (!(await models()).includes(input.model)) throw new Error('Choose a local model. See "Set up local AI".');
    if (generating) throw new Error('Steps are already being written');
    const steps: Step[] = input.steps?.length ? validate(input.steps, url) : [];
    generating = true;
    try {
      const controls = await readSite(url, await sessionFor(url, input.project));
      return await generate({ url, description, model: input.model, steps, controls });
    } finally { generating = false; }
  }
  if (action === 'run') {
    // `starting` is set before the first wait, so a second click cannot slip in while the saved sign-in is loading.
    if (runner || recorder || starting) throw new Error('Finish the current recording or run first');
    if (input.mode === 'full' && input.confirmFull !== true) throw new Error('Full mode needs confirmation');
    starting = true;
    try {
      const steps = validate(input.steps, url);
      const storageState = await sessionFor(url, input.project);
      const { browser, execute } = scriptRunner({
        url, steps, storageState, password: String(input.password ?? '') || undefined,
        mode: input.mode === 'full' ? 'full' : 'dry', speed: 'normal',
      }, (type, data) => { if (['frame', 'log', 'step'].includes(type)) broadcast(type, data); });
      runner = browser;
      broadcast('state', state());
      execute()
        .then(result => broadcast('result', result))
        .finally(() => { runner = null; broadcast('state', state()); });
    } finally { starting = false; }
    return state();
  }
  throw new Error('Not found');
}

/** Closes any recording window or script browser that is still open (used when the server shuts down). */
async function shutdown() {
  runner?.stop();
  await recorder?.stop().catch(() => {});
}

return { scriptEvents, scriptModels, scriptAction, shutdown };
}
