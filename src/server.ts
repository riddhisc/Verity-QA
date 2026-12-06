import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { chromium, type Browser, type BrowserContext } from 'playwright';
import type { Crawler } from './crawler.ts';
import { prepare, type Job } from './runner.ts';
import * as store from './store.ts';
import { githubAction, githubEvents } from './github-api.ts';
import { scriptAction, scriptEvents, scriptModels } from './scripts-api.ts';
import { toHtml, type Run } from './report.ts';
import { VIEWPORTS, type Speed, type ViewportName } from './types.ts';

const PORT = Number(process.env.PORT ?? 3000);
const onRender = process.env.RENDER === 'true' || !!process.env.RENDER_EXTERNAL_HOSTNAME; // set automatically by Render
const renderHost = process.env.RENDER_EXTERNAL_HOSTNAME || (process.env.RENDER_EXTERNAL_URL ? new URL(process.env.RENDER_EXTERNAL_URL).host : '');
const HOST = process.env.HOST || (onRender ? '0.0.0.0' : '127.0.0.1');
// Set both to put the tool on a server behind HTTPS. See DEPLOY.md.
const PUBLIC_HOST = (process.env.PUBLIC_HOST || renderHost).trim().toLowerCase();
const PASSWORD = process.env.APP_PASSWORD ?? '';
// Sign in with GitHub: each person uses their own GitHub account; only listed users get in.
const GH_ID = process.env.GITHUB_CLIENT_ID ?? '';
const GH_SECRET = process.env.GITHUB_CLIENT_SECRET ?? '';
const ALLOWED = (process.env.ALLOWED_GITHUB_USERS ?? '').split(',').map(u => u.trim().toLowerCase()).filter(Boolean);
const GITHUB_LOGIN = GH_ID !== '' && GH_SECRET !== '' && ALLOWED.length > 0;
const OAUTH_BASE = process.env.SITETESTER_GITHUB_OAUTH_BASE || 'https://github.com'; // changed only by tests
const API_BASE = process.env.SITETESTER_GITHUB_API_BASE || 'https://api.github.com';
const AUTH_ON = PASSWORD !== '' || GITHUB_LOGIN;
const exposed = PUBLIC_HOST !== '' || HOST !== '127.0.0.1';
if ((GH_ID || GH_SECRET || process.env.ALLOWED_GITHUB_USERS) && !GITHUB_LOGIN) {
  console.error('GitHub sign-in needs GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET and ALLOWED_GITHUB_USERS (at least one user name).');
  process.exit(1);
}
if (PASSWORD !== '' && PASSWORD.length < 12) {
  console.error('APP_PASSWORD must have at least 12 characters.');
  process.exit(1);
}
if (exposed && !AUTH_ON) {
  console.error('Set up sign-in (GitHub sign-in, or APP_PASSWORD with 12+ characters) before making SiteTester reachable from other computers.');
  process.exit(1);
}
const digest = (v: string) => createHash('sha256').update(v).digest();
/** Browser password prompt. Any user name is accepted; only the password is checked. */
const SESSION_DAYS = 7;
const sessionKey = createHash('sha256').update(`verity-qa-session:${PASSWORD}:${GH_SECRET}`).digest();
const sign = (text: string) => createHmac('sha256', sessionKey).update(text).digest('hex');
/** A session says who signed in and until when; it cannot be forged without the server's secrets. */
const makeSession = (user: string) => { const expires = String(Date.now() + SESSION_DAYS * 864e5); return `${expires}.${user}.${sign(`${expires}.${user}`)}`; };
function sessionUser(value: string): string | null {
  const [expires = '', user = '', mac = ''] = value.split('.');
  const good = Buffer.from(sign(`${expires}.${user}`));
  const given = Buffer.from(mac);
  const ok = Number(expires) > Date.now() && user !== '' && good.length === given.length && timingSafeEqual(good, given);
  return ok ? user : null;
}
const cookie = (req: IncomingMessage, name: string) =>
  (req.headers.cookie ?? '').split(';').map(c => c.trim().split('=')).find(([k]) => k === name)?.[1] ?? '';
// Stops guessing: at most 10 wrong passwords in 10 minutes, for everyone.
let failures: number[] = [];
function allowed(req: IncomingMessage): boolean {
  if (!AUTH_ON) return true;
  if (sessionUser(cookie(req, 'vqa_session'))) return true;
  if (PASSWORD === '') return false;
  const [scheme, encoded = ''] = (req.headers.authorization ?? '').split(' ');
  const given = Buffer.from(encoded, 'base64').toString('utf8');
  const colon = given.indexOf(':');
  return scheme === 'Basic' && colon >= 0 && timingSafeEqual(digest(given.slice(colon + 1)), digest(PASSWORD));
}
const clients = new Set<ServerResponse>();
let crawler: Crawler | null = null;
let running = false;
let cancelled = false;
let logs: string[] = [];
let reports: object[] = [];
let login: { project: string; browser: Browser; context: BrowserContext } | null = null;

const send = (res: ServerResponse, type: string, data: unknown) =>
  res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
const state = () => ({ running, paused: crawler?.paused ?? false, login: login?.project ?? null });
function broadcast(type: string, data: unknown) {
  if (type === 'log') logs = [...logs, data as string].slice(-300);
  for (const res of clients) {
    if (type === 'frame' && res.writableLength > 1_000_000) continue; // drop frames for slow viewers
    send(res, type, data);
  }
}
const speedOf = (v: unknown): Speed => (v === 'slow' || v === 'fast' ? v : 'normal');

async function body(req: IncomingMessage): Promise<any> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 200_000) throw new Error('Request too large');
    chunks.push(chunk);
  }
  return size ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
}

async function buildJobs(input: any): Promise<Job[]> {
  if (input.mode === 'full' && input.confirmFull !== true) throw new Error('Full mode needs confirmation');
  const viewports = (input.viewports as ViewportName[] | undefined)?.filter(v => Object.hasOwn(VIEWPORTS, v));
  if (!viewports?.length) throw new Error('Choose at least one screen size');
  const saved = await store.projects();
  let targets: { name: string; project?: string; settings: store.Project | ReturnType<typeof store.settings> }[];
  if (input.all) targets = saved.map(p => ({ name: p.name, project: p.id, settings: p }));
  else {
    // Use what is on screen; the project only adds its name, history and login.
    const project = saved.find(p => p.id === input.project);
    const settings = store.settings(input);
    const sameSite = project && new URL(project.url).origin === new URL(settings.url).origin;
    targets = [{ name: sameSite ? project.name : settings.url, project: sameSite ? project.id : undefined, settings }];
  }
  if (!targets.length) throw new Error('No saved projects yet');
  return targets.flatMap(t => viewports.map(viewport => ({
    name: t.name, project: t.project,
    options: {
      ...t.settings, viewport, speed: speedOf(input.speed), mode: input.mode === 'full' ? 'full' as const : 'dry' as const,
      testElements: input.testElements !== false,
      storageState: t.project && existsSync(store.sessionFile(t.project)) ? store.sessionFile(t.project) : undefined,
    },
  })));
}

async function runAll(jobs: Job[]) {
  let speed = jobs[0].options.speed;
  for (const job of jobs) {
    if (cancelled) break;
    logs = [];
    broadcast('reset', null);
    const { crawler: current, execute } = prepare(job, broadcast);
    if (crawler) speed = crawler.speed;
    current.speed = speed;
    crawler = current;
    broadcast('log', `Testing ${job.name} (${job.options.viewport}, ${job.options.mode === 'dry' ? 'dry run' : 'full mode'})`);
    const run = await execute();
    const report = { key: run.key, id: run.id, name: run.name, viewport: run.viewport, failures: run.issues.length,
      completed: run.completed, comparison: run.comparison && {
        new: run.comparison.new.length, stillBroken: run.comparison.stillBroken.length, fixed: run.comparison.fixed.length } };
    reports.push(report);
    broadcast('report', report);
    broadcast('log', run.error ? `Run failed: ${run.error}` : run.completed ? 'Run finished' : 'Run stopped');
  }
}

async function startLogin(id: string) {
  const project = (await store.projects()).find(p => p.id === id);
  if (!project) throw new Error('Save the project first');
  if (login) throw new Error('A sign-in window is already open');
  const browser = await chromium.launch({ headless: process.env.SITETESTER_HEADLESS_LOGIN === '1' });
  try {
    const context = await browser.newContext();
    login = { project: id, browser, context };
    browser.on('disconnected', () => { if (login?.browser === browser) { login = null; broadcast('state', state()); } });
    await (await context.newPage()).goto(project.url);
  } catch (e) {
    await browser.close();
    login = null;
    throw e;
  }
}

async function finishLogin(save: boolean) {
  if (!login) throw new Error('No sign-in window is open. If you closed it, start sign-in again.');
  const { project, browser, context } = login;
  if (save) await store.saveSession(project, await context.storageState({ indexedDB: true }));
  login = null;
  await browser.close();
}

const files: Record<string, [string, string]> = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
  '/scripts': ['scripts.html', 'text/html; charset=utf-8'],
  '/scripts.js': ['scripts.js', 'text/javascript; charset=utf-8'],
  '/github': ['github.html', 'text/html; charset=utf-8'],
  '/github.js': ['github.js', 'text/javascript; charset=utf-8'],
  '/auth.js': ['auth.js', 'text/javascript; charset=utf-8'],
};

createServer(async (req, res) => {
  const json = (code: number, data: unknown) => {
    res.writeHead(code, { 'content-type': 'application/json' });
    res.end(JSON.stringify(data));
  };
  try {
    // Only this computer's own dashboard, or the configured public address, may use the tool.
    const hosts = [`localhost:${PORT}`, `127.0.0.1:${PORT}`];
    const host = req.headers.host ?? '';
    const isPublic = PUBLIC_HOST !== '' && host === PUBLIC_HOST;
    if (!isPublic && !hosts.includes(host)) return json(403, { error: 'Forbidden' });
    const { pathname: path, searchParams } = new URL(req.url ?? '/', 'http://localhost');
    const origin = isPublic ? `https://${host}` : `http://${host}`;
    const secure = isPublic ? '; Secure' : '';

    if (PASSWORD !== '' && req.method === 'POST' && path === '/api/login') {
      if (req.headers.origin && req.headers.origin !== origin) return json(403, { error: 'Forbidden' });
      failures = failures.filter(t => Date.now() - t < 600_000);
      if (failures.length >= 10) return json(429, { error: 'Too many wrong passwords. Try again in 10 minutes.' });
      const input = await body(req);
      if (typeof input.password !== 'string' || !timingSafeEqual(digest(input.password), digest(PASSWORD))) {
        failures.push(Date.now());
        return json(401, { error: 'Wrong password' });
      }
      res.setHeader('set-cookie', `vqa_session=${makeSession('password')}; Max-Age=${SESSION_DAYS * 86400}; Path=/; HttpOnly; SameSite=Lax${secure}`);
      return json(200, {});
    }
    if (AUTH_ON && path === '/auth/options') return json(200, { github: GITHUB_LOGIN, password: PASSWORD !== '' });
    if (GITHUB_LOGIN && path === '/auth/github') {
      const state = randomBytes(16).toString('hex');
      const redirect = `${origin}/auth/github/callback`;
      res.writeHead(302, {
        'set-cookie': `vqa_state=${state}; Max-Age=600; Path=/; HttpOnly; SameSite=Lax${secure}`,
        location: `${OAUTH_BASE}/login/oauth/authorize?${new URLSearchParams({ client_id: GH_ID, redirect_uri: redirect, state })}`,
      });
      return res.end();
    }
    if (GITHUB_LOGIN && path === '/auth/github/callback') {
      const page = (code: number, message: string) => {
        res.writeHead(code, { 'content-type': 'text/html; charset=utf-8' });
        res.end(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Sign in · Verity-QA</title><link rel="stylesheet" href="/style.css"><body style="display:grid;place-items:center;min-height:100vh;padding:24px"><div style="max-width:420px;background:#fff;border:1px solid var(--line);border-radius:12px;padding:32px"><h1 style="font-size:22px">Could not sign you in</h1><p class="hint" style="margin:10px 0 20px">${message}</p><a href="/login">Back to sign in</a></div>`);
      };
      const state = searchParams.get('state') ?? '';
      const expected = cookie(req, 'vqa_state');
      const code = searchParams.get('code');
      if (!code || !expected || state.length !== expected.length || !timingSafeEqual(Buffer.from(state), Buffer.from(expected))) {
        return page(400, 'The sign-in link expired or was opened in a different browser. Please start again.');
      }
      let user = '';
      try {
        const token = await (await fetch(`${OAUTH_BASE}/login/oauth/access_token`, {
          method: 'POST', signal: AbortSignal.timeout(15_000),
          headers: { accept: 'application/json', 'content-type': 'application/json' },
          body: JSON.stringify({ client_id: GH_ID, client_secret: GH_SECRET, code, redirect_uri: `${origin}/auth/github/callback` }),
        })).json() as { access_token?: string };
        if (!token.access_token) return page(400, 'GitHub did not accept the sign-in. Please start again.');
        const me = await (await fetch(`${API_BASE}/user`, {
          signal: AbortSignal.timeout(15_000),
          headers: { authorization: `Bearer ${token.access_token}`, accept: 'application/vnd.github+json', 'user-agent': 'verity-qa' },
        })).json() as { login?: string };
        user = String(me.login ?? '').toLowerCase();
      } catch { return page(502, 'Could not reach GitHub. Try again in a moment.'); }
      if (!/^[a-z0-9-]{1,39}$/.test(user)) return page(400, 'GitHub did not return a user name.');
      if (!ALLOWED.includes(user)) return page(403, `The GitHub account <b>${user}</b> does not have access. Ask the owner to add it.`);
      res.writeHead(302, {
        'set-cookie': [`vqa_session=${makeSession(user)}; Max-Age=${SESSION_DAYS * 86400}; Path=/; HttpOnly; SameSite=Lax${secure}`,
          `vqa_state=; Max-Age=0; Path=/; HttpOnly; SameSite=Lax${secure}`],
        location: '/',
      });
      return res.end();
    }
    if (AUTH_ON && (path === '/login' || path === '/login.js' || path === '/style.css')) {
      const page = path === '/login' ? ['login.html', 'text/html; charset=utf-8'] : files[path] ?? ['login.js', 'text/javascript; charset=utf-8'];
      res.writeHead(200, { 'content-type': page[1] });
      return res.end(await readFile(new URL(`../public/${page[0]}`, import.meta.url)));
    }
    if (!allowed(req)) {
      if (req.method === 'GET' && !path.startsWith('/api/')) { res.writeHead(302, { location: '/login' }); return res.end(); }
      return json(401, { error: 'Sign in required' });
    }
    if (path === '/api/session') return json(200, { passwordProtected: AUTH_ON, user: sessionUser(cookie(req, 'vqa_session')) });

    if (req.method === 'POST') {
      if (req.headers.origin && req.headers.origin !== origin) return json(403, { error: 'Forbidden' });
      if (!req.headers['content-type']?.startsWith('application/json')) return json(415, { error: 'Send JSON' });
      if (path === '/api/logout') {
        res.setHeader('set-cookie', `vqa_session=; Max-Age=0; Path=/; HttpOnly; SameSite=Lax${secure}`);
        return json(200, {});
      }
      const input = await body(req);
      if (path.startsWith('/api/github/')) return json(200, githubAction(path.slice('/api/github/'.length), input));
      if (path.startsWith('/api/script/')) return json(200, await scriptAction(path.slice('/api/script/'.length), input));
      if (path === '/api/start') {
        if (running) return json(409, { error: 'A test is already running' });
        running = true; cancelled = false; crawler = null; reports = [];
        let jobs: Job[];
        try { jobs = await buildJobs(input); } catch (e) { running = false; throw e; }
        broadcast('reports', []);
        broadcast('state', state());
        runAll(jobs)
          .catch(e => broadcast('log', `Run failed: ${e.message.split('\n')[0]}`))
          .finally(() => { running = false; if (crawler) crawler.paused = false; broadcast('state', state()); });
      } else if (path === '/api/control') {
        if (input.action === 'stop') { cancelled = true; crawler?.stop(); }
        if (input.action === 'pause' && crawler && running) crawler.paused = true;
        if (input.action === 'resume') crawler?.resume();
        if (input.action === 'step') crawler?.step();
        if (input.action === 'speed' && crawler) crawler.speed = speedOf(input.speed);
      } else if (path === '/api/projects') return json(200, await store.saveProject(input));
      else if (path === '/api/projects/delete') { await store.deleteProject(String(input.id)); return json(200, {}); }
      else if (path === '/api/login/start') await startLogin(String(input.project));
      else if (path === '/api/login/save') await finishLogin(true);
      else if (path === '/api/login/cancel') await finishLogin(false);
      else return json(404, { error: 'Not found' });
      broadcast('state', state());
      return json(200, state());
    }

    if (path === '/api/github/events') return githubEvents(req, res);
    if (path === '/api/script/events') return scriptEvents(req, res);
    if (path === '/api/script/models') return json(200, await scriptModels());
    if (path === '/api/projects') {
      return json(200, (await store.projects()).map(p => ({ ...p, signedIn: existsSync(store.sessionFile(p.id)) })));
    }
    if (path === '/api/report') {
      const run = await store.loadRun<Run>(searchParams.get('key') ?? '', searchParams.get('id') ?? '');
      if (!run) return json(404, { error: 'No such report' });
      const html = searchParams.get('format') === 'html';
      res.writeHead(200, {
        'content-type': html ? 'text/html; charset=utf-8' : 'application/json',
        'content-disposition': `attachment; filename="report-${run.key}-${run.viewport}.${html ? 'html' : 'json'}"`,
      });
      return res.end(html ? toHtml(run) : JSON.stringify(run, null, 2));
    }
    if (path === '/api/events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
      send(res, 'reset', null);
      for (const r of crawler?.results ?? []) send(res, 'page', { ...r, shot: undefined });
      for (const e of crawler?.elements ?? []) send(res, 'element', { ...e, shot: undefined });
      for (const line of logs) send(res, 'log', line);
      send(res, 'reports', reports);
      send(res, 'state', state());
      clients.add(res);
      req.on('close', () => clients.delete(res));
      return;
    }

    const file = files[path];
    if (!file) return json(404, { error: 'Not found' });
    const content = await readFile(new URL(`../public/${file[0]}`, import.meta.url));
    res.writeHead(200, { 'content-type': file[1] });
    res.end(content);
  } catch (e) {
    json(400, { error: (e as Error).message.split('\n')[0] });
  }
}).listen(PORT, HOST, () => console.log(`SiteTester running at http://localhost:${PORT}`));
