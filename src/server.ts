import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { readFile } from 'node:fs/promises';
import { chromium, type Browser, type BrowserContext } from 'playwright';
import type { Crawler } from './crawler.ts';
import { prepare, type Job } from './runner.ts';
import * as store from './store.ts';
import { createGithub } from './github-api.ts';
import { createScripts } from './scripts-api.ts';
import * as limits from './limits.ts';
import { assertPublicUrl } from './netguard.ts';
import { toHtml, type Run } from './report.ts';
import { VIEWPORTS, type Speed, type ViewportName } from './types.ts';

const PORT = Number(process.env.PORT ?? 3000);
const onRender = process.env.RENDER === 'true' || !!process.env.RENDER_EXTERNAL_HOSTNAME; // set automatically by Render
const renderHost = process.env.RENDER_EXTERNAL_HOSTNAME || (process.env.RENDER_EXTERNAL_URL ? new URL(process.env.RENDER_EXTERNAL_URL).host : '');
const HOST = process.env.HOST || (onRender ? '0.0.0.0' : '127.0.0.1');
// Set both to put the tool on a server behind HTTPS. See DEPLOY.md.
const PUBLIC_HOST = (process.env.PUBLIC_HOST || renderHost).trim().toLowerCase();
const PASSWORD = process.env.APP_PASSWORD ?? '';
const list = (v?: string) => (v ?? '').split(',').map(x => x.trim().toLowerCase()).filter(Boolean);
/** Anyone with a Google or GitHub account may sign in as a limited guest. Owners (listed below, or the password) get every feature. */
const OPEN_SIGNUP = ['1', 'true', 'yes'].includes((process.env.OPEN_SIGNUP ?? '').toLowerCase());
const GH_ID = process.env.GITHUB_CLIENT_ID ?? '';
const GH_SECRET = process.env.GITHUB_CLIENT_SECRET ?? '';
const OWNER_GITHUB = list(process.env.ALLOWED_GITHUB_USERS);
const G_ID = process.env.GOOGLE_CLIENT_ID ?? '';
const G_SECRET = process.env.GOOGLE_CLIENT_SECRET ?? '';
const OWNER_EMAILS = list(process.env.OWNER_EMAILS);
// Email and password accounts are handled by Supabase Auth (sign-up, confirmation emails, password reset).
const SB_URL = (process.env.SUPABASE_URL ?? '').trim().replace(/\/+$/, '');
const SB_KEY = (process.env.SUPABASE_KEY ?? '').trim(); // the publishable key, which is safe to share
const EMAIL_LOGIN = SB_URL !== '' && SB_KEY !== '';
const GITHUB_LOGIN = GH_ID !== '' && GH_SECRET !== '';
const GOOGLE_LOGIN = G_ID !== '' && G_SECRET !== '';
// The next five are changed only by tests.
const OAUTH_BASE = process.env.SITETESTER_GITHUB_OAUTH_BASE || 'https://github.com';
const API_BASE = process.env.SITETESTER_GITHUB_API_BASE || 'https://api.github.com';
const GOOGLE_AUTH = process.env.SITETESTER_GOOGLE_AUTH || 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN = process.env.SITETESTER_GOOGLE_TOKEN || 'https://oauth2.googleapis.com/token';
const GOOGLE_INFO = process.env.SITETESTER_GOOGLE_INFO || 'https://openidconnect.googleapis.com/v1/userinfo';
const AUTH_ON = PASSWORD !== '' || GITHUB_LOGIN || GOOGLE_LOGIN || EMAIL_LOGIN;
const exposed = PUBLIC_HOST !== '' || HOST !== '127.0.0.1';
const stop = (message: string): never => { console.error(message); process.exit(1); };
if ((GH_ID !== '') !== (GH_SECRET !== '')) stop('GitHub sign-in needs both GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET.');
if ((G_ID !== '') !== (G_SECRET !== '')) stop('Google sign-in needs both GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET.');
if (GITHUB_LOGIN && !OPEN_SIGNUP && !OWNER_GITHUB.length) stop('GitHub sign-in needs ALLOWED_GITHUB_USERS (owners) or OPEN_SIGNUP=1.');
if (GOOGLE_LOGIN && !OPEN_SIGNUP && !OWNER_EMAILS.length) stop('Google sign-in needs OWNER_EMAILS (owners) or OPEN_SIGNUP=1.');
if (OWNER_GITHUB.length && !GITHUB_LOGIN) stop('ALLOWED_GITHUB_USERS needs GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET.');
if (OWNER_EMAILS.length && !GOOGLE_LOGIN && !EMAIL_LOGIN) stop('OWNER_EMAILS needs Google sign-in or SUPABASE_URL and SUPABASE_KEY.');
if ((SB_URL !== '') !== (SB_KEY !== '')) stop('Email sign-in needs both SUPABASE_URL and SUPABASE_KEY.');
if (EMAIL_LOGIN && !/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(SB_URL) && !/^http:\/\/127\.0\.0\.1:\d+$/.test(SB_URL)) stop('SUPABASE_URL should look like https://your-project.supabase.co');
if (EMAIL_LOGIN && !OPEN_SIGNUP && !OWNER_EMAILS.length) stop('Email sign-in needs OWNER_EMAILS (owners) or OPEN_SIGNUP=1.');
if (OPEN_SIGNUP && !GITHUB_LOGIN && !GOOGLE_LOGIN && !EMAIL_LOGIN) stop('OPEN_SIGNUP=1 needs Google, GitHub or email sign-in to be set up.');
if (PASSWORD !== '' && PASSWORD.length < 12) stop('APP_PASSWORD must have at least 12 characters.');
if (exposed && !AUTH_ON) stop('Set up sign-in (Google, GitHub, or APP_PASSWORD with 12+ characters) before making SiteTester reachable from other computers.');

const digest = (v: string) => createHash('sha256').update(v).digest();

/** A person who is signed in. Everyone has their own data folder; owners also get every feature. */
interface Account { key: string; label: string; owner: boolean }
const OWNER: Account = { key: 'owner', label: 'owner', owner: true };
const dirOf = (a: Account) => a.key === 'owner' ? store.DATA : join(store.DATA, 'users', a.key);

const SESSION_DAYS = 7;
// Email-only setups have no private secret of their own, so sessions use a random one (people sign in again after a restart).
const SESSION_SECRET = process.env.SESSION_SECRET || (PASSWORD || GH_SECRET || G_SECRET ? '' : randomBytes(32).toString('hex'));
const sessionKey = createHash('sha256').update(`verity-qa-session:${PASSWORD}:${GH_SECRET}:${G_SECRET}:${SESSION_SECRET}`).digest();
const sign = (text: string) => createHmac('sha256', sessionKey).update(text).digest('hex');
/** The session cookie says who signed in and until when; it cannot be forged without the server's secrets. */
const makeSession = (a: Account) => {
  const payload = Buffer.from(JSON.stringify({ k: a.key, l: a.label, o: a.owner, e: Date.now() + SESSION_DAYS * 864e5 })).toString('base64url');
  return `${payload}.${sign(payload)}`;
};
function accountOf(value: string): Account | null {
  const [payload = '', mac = ''] = value.split('.');
  const good = Buffer.from(sign(payload));
  const given = Buffer.from(mac);
  if (!payload || good.length !== given.length || !timingSafeEqual(good, given)) return null;
  try {
    const s = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!(s.e > Date.now()) || !/^(owner|(google|github|supabase)-[a-z0-9_-]{1,64})$/.test(s.k)) return null;
    return { key: s.k, label: String(s.l).slice(0, 120), owner: s.o === true };
  } catch { return null; }
}
const cookie = (req: IncomingMessage, name: string) =>
  (req.headers.cookie ?? '').split(';').map(c => c.trim().split('=')).find(([k]) => k === name)?.[1] ?? '';
// Stops guessing: at most 10 wrong passwords in 10 minutes, for everyone.
let failures: number[] = [];
/** Who is making this request, or null when they must sign in. */
function who(req: IncomingMessage): Account | null {
  if (!AUTH_ON) return OWNER;
  const known = accountOf(cookie(req, 'vqa_session'));
  if (known) return known;
  if (PASSWORD === '') return null;
  const [scheme, encoded = ''] = (req.headers.authorization ?? '').split(' ');
  const given = Buffer.from(encoded, 'base64').toString('utf8');
  const colon = given.indexOf(':');
  return scheme === 'Basic' && colon >= 0 && timingSafeEqual(digest(given.slice(colon + 1)), digest(PASSWORD)) ? OWNER : null;
}
const esc = (v: string) => v.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const NOT_FOR_GUESTS = 'This is not available for guest accounts.';

async function githubAccount(code: string, redirect: string): Promise<Account | null> {
  const token = await (await fetch(`${OAUTH_BASE}/login/oauth/access_token`, {
    method: 'POST', signal: AbortSignal.timeout(15_000),
    headers: { accept: 'application/json', 'content-type': 'application/json' },
    body: JSON.stringify({ client_id: GH_ID, client_secret: GH_SECRET, code, redirect_uri: redirect }),
  })).json() as { access_token?: string };
  if (!token.access_token) return null;
  const me = await (await fetch(`${API_BASE}/user`, {
    signal: AbortSignal.timeout(15_000),
    headers: { authorization: `Bearer ${token.access_token}`, accept: 'application/vnd.github+json', 'user-agent': 'verity-qa' },
  })).json() as { login?: string };
  const login = String(me.login ?? '').toLowerCase();
  return /^[a-z0-9-]{1,39}$/.test(login) ? { key: `github-${login}`, label: login, owner: OWNER_GITHUB.includes(login) } : null;
}

async function googleAccount(code: string, redirect: string): Promise<Account | null> {
  const token = await (await fetch(GOOGLE_TOKEN, {
    method: 'POST', signal: AbortSignal.timeout(15_000),
    headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ code, client_id: G_ID, client_secret: G_SECRET, redirect_uri: redirect, grant_type: 'authorization_code' }),
  })).json() as { access_token?: string };
  if (!token.access_token) return null;
  const me = await (await fetch(GOOGLE_INFO, {
    signal: AbortSignal.timeout(15_000), headers: { authorization: `Bearer ${token.access_token}` },
  })).json() as { sub?: string; email?: string; email_verified?: boolean };
  const email = String(me.email ?? '').toLowerCase();
  if (!/^\d{5,30}$/.test(String(me.sub)) || me.email_verified !== true || !/^[^\s<>"'&]+@[^\s<>"'&]+$/.test(email)) return null;
  return { key: `google-${me.sub}`, label: email, owner: OWNER_EMAILS.includes(email) };
}

async function supabase(path: string, method: string, body?: unknown, token?: string) {
  const r = await fetch(`${SB_URL}/auth/v1${path}`, {
    method, signal: AbortSignal.timeout(15_000),
    headers: { apikey: SB_KEY, 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { ok: r.ok, status: r.status, data: await r.json().catch(() => ({})) as any };
}
function friendly(data: any): string {
  const messages: Record<string, string> = {
    invalid_credentials: 'Wrong email or password.',
    email_not_confirmed: 'Confirm your email first. Open the link we sent you, then sign in.',
    weak_password: String(data?.msg ?? 'Choose a stronger password with at least 8 characters.'),
    over_email_send_rate_limit: 'Too many emails sent. Wait a few minutes and try again.',
    over_request_rate_limit: 'Too many attempts. Wait a few minutes and try again.',
    email_address_invalid: 'That email address is not accepted.',
    signup_disabled: 'Sign-ups are turned off.',
    same_password: 'Choose a password you have not used before.',
    bad_jwt: 'This reset link has expired. Request a new one.',
    session_expired: 'This reset link has expired. Request a new one.',
  };
  return messages[String(data?.error_code ?? data?.code ?? '')] ?? 'Something went wrong. Please try again.';
}
// At most 20 sign-in, sign-up or reset requests per 10 minutes from one address (a test can change the number).
const MAX_TRIES = Math.max(1, Number(process.env.SITETESTER_AUTH_TRIES ?? 20) || 20);
const tries = new Map<string, number[]>();
function allowTry(ip: string): boolean {
  const now = Date.now();
  const recent = (tries.get(ip) ?? []).filter(t => now - t < 600_000);
  if (tries.size > 5000) tries.clear();
  if (recent.length >= MAX_TRIES) { tries.set(ip, recent); return false; }
  tries.set(ip, [...recent, now]);
  return true;
}

const PROVIDERS: Record<string, { on: boolean; id: string; authorize: string; scope: string }> = {
  github: { on: GITHUB_LOGIN, id: GH_ID, authorize: `${OAUTH_BASE}/login/oauth/authorize`, scope: '' },
  google: { on: GOOGLE_LOGIN, id: G_ID, authorize: GOOGLE_AUTH, scope: 'openid email' },
};

/** Everything one signed-in person is running right now. People never share this. */
class Live {
  clients = new Set<ServerResponse>();
  crawler: Crawler | null = null;
  running = false;
  cancelled = false;
  logs: string[] = [];
  reports: object[] = [];
  login: { project: string; browser: Browser; context: BrowserContext } | null = null;
  seen = Date.now();
}
const lives = new Map<string, Live>();
const liveOf = (key: string) => {
  let live = lives.get(key);
  if (!live) lives.set(key, live = new Live());
  live.seen = Date.now();
  return live;
};
const tools = new Map<string, { scripts: ReturnType<typeof createScripts>; github: ReturnType<typeof createGithub> }>();
const toolsOf = (key: string) => {
  let t = tools.get(key);
  if (!t) tools.set(key, t = { scripts: createScripts(), github: createGithub() });
  return t;
};
// Forget people who left, so memory does not grow forever.
setInterval(() => {
  for (const [key, live] of lives) {
    if (!live.running && !live.login && !live.clients.size && Date.now() - live.seen > 3_600_000) { lives.delete(key); tools.delete(key); }
  }
}, 600_000).unref();

const send = (res: ServerResponse, type: string, data: unknown) =>
  res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
const state = (st: Live) => ({ running: st.running, paused: st.crawler?.paused ?? false, login: st.login?.project ?? null });
function broadcast(st: Live, type: string, data: unknown) {
  if (type === 'log') st.logs = [...st.logs, data as string].slice(-300);
  for (const res of st.clients) {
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

async function buildJobs(input: any, guest: boolean): Promise<Job[]> {
  // Guests get safe mode, at most two screen sizes, and only their own saved project.
  if (guest) input = { ...input, mode: 'dry', all: false, viewports: Array.isArray(input.viewports) ? input.viewports.slice(0, limits.GUEST.maxViewports) : [] };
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
  if (guest) {
    for (const t of targets) {
      await assertPublicUrl(t.settings.url);
      t.settings = { ...t.settings, maxPages: Math.min(t.settings.maxPages, limits.GUEST.maxPages),
        maxDepth: Math.min(t.settings.maxDepth, limits.GUEST.maxDepth), maxElements: Math.min(t.settings.maxElements, limits.GUEST.maxElements),
        focusPages: (t.settings.focusPages ?? []).slice(0, 5) };
    }
  }
  return targets.flatMap(t => viewports.map(viewport => ({
    name: t.name, project: t.project,
    options: {
      ...t.settings, viewport, speed: speedOf(input.speed), mode: input.mode === 'full' ? 'full' as const : 'dry' as const,
      testElements: input.testElements !== false, publicOnly: guest || undefined,
      storageState: t.project && existsSync(store.sessionFile(t.project)) ? store.sessionFile(t.project) : undefined,
    },
  })));
}

async function runAll(st: Live, jobs: Job[]) {
  let speed = jobs[0].options.speed;
  for (const job of jobs) {
    if (st.cancelled) break;
    st.logs = [];
    broadcast(st, 'reset', null);
    const { crawler: current, execute } = prepare(job, (type, data) => broadcast(st, type, data));
    if (st.crawler) speed = st.crawler.speed;
    current.speed = speed;
    st.crawler = current;
    broadcast(st, 'log', `Testing ${job.name} (${job.options.viewport}, ${job.options.mode === 'dry' ? 'dry run' : 'full mode'})`);
    const run = await execute();
    const report = { key: run.key, id: run.id, name: run.name, viewport: run.viewport, failures: run.issues.length,
      completed: run.completed, comparison: run.comparison && {
        new: run.comparison.new.length, stillBroken: run.comparison.stillBroken.length, fixed: run.comparison.fixed.length } };
    st.reports.push(report);
    broadcast(st, 'report', report);
    broadcast(st, 'log', run.error ? `Run failed: ${run.error}` : run.completed ? 'Run finished' : 'Run stopped');
  }
}

async function startLogin(st: Live, id: string) {
  const project = (await store.projects()).find(p => p.id === id);
  if (!project) throw new Error('Save the project first');
  if (st.login) throw new Error('A sign-in window is already open');
  const browser = await chromium.launch({ headless: process.env.SITETESTER_HEADLESS_LOGIN === '1' });
  try {
    const context = await browser.newContext();
    st.login = { project: id, browser, context };
    browser.on('disconnected', () => { if (st.login?.browser === browser) { st.login = null; broadcast(st, 'state', state(st)); } });
    await (await context.newPage()).goto(project.url);
  } catch (e) {
    await browser.close();
    st.login = null;
    throw e;
  }
}

async function finishLogin(st: Live, save: boolean) {
  if (!st.login) throw new Error('No sign-in window is open. If you closed it, start sign-in again.');
  const { project, browser, context } = st.login;
  if (save) await store.saveSession(project, await context.storageState({ indexedDB: true }));
  st.login = null;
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
  '/settings': ['settings.html', 'text/html; charset=utf-8'],
  '/settings.js': ['settings.js', 'text/javascript; charset=utf-8'],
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
      res.setHeader('set-cookie', `vqa_session=${makeSession(OWNER)}; Max-Age=${SESSION_DAYS * 86400}; Path=/; HttpOnly; SameSite=Lax${secure}`);
      return json(200, {});
    }
    if (AUTH_ON && path === '/auth/options') return json(200, { github: GITHUB_LOGIN, google: GOOGLE_LOGIN, email: EMAIL_LOGIN, password: PASSWORD !== '', open: OPEN_SIGNUP });
    if (EMAIL_LOGIN && req.method === 'POST' && path.startsWith('/api/auth/')) {
      if (req.headers.origin && req.headers.origin !== origin) return json(403, { error: 'Forbidden' });
      const ip = String(req.headers['x-forwarded-for'] ?? req.socket.remoteAddress ?? '').split(',')[0].trim();
      if (!allowTry(ip)) return json(429, { error: 'Too many attempts. Wait a few minutes and try again.' });
      const input = await body(req);
      const email = String(input.email ?? '').trim().toLowerCase();
      const password = String(input.password ?? '');
      const goodEmail = email.length <= 254 && /^[^\s@<>"']{1,64}@[^\s@<>"']{1,190}$/.test(email);
      const goodPassword = password.length >= 8 && password.length <= 72;
      if (path === '/api/auth/signup') {
        if (!goodEmail) return json(400, { error: 'Enter a valid email address.' });
        if (!goodPassword) return json(400, { error: 'Choose a password with 8 to 72 characters.' });
        const r = await supabase(`/signup?redirect_to=${encodeURIComponent(`${origin}/login?confirmed=1`)}`, 'POST', { email, password });
        if (!r.ok) return json(r.status === 429 ? 429 : 400, { error: friendly(r.data) });
        return json(200, { message: 'Account created. We sent a confirmation link to your email. Open it, then sign in.' });
      }
      // Signs in a person Supabase has vouched for, but only once their email is confirmed.
      const signInUser = (user: any) => {
        const confirmed = String(user?.email ?? '').toLowerCase();
        if (!/^[0-9a-f-]{36}$/.test(String(user?.id)) || !user.email_confirmed_at || !confirmed) return json(401, { error: friendly({ error_code: 'email_not_confirmed' }) });
        const account: Account = { key: `supabase-${user.id}`, label: confirmed, owner: OWNER_EMAILS.includes(confirmed) };
        if (!account.owner && !OPEN_SIGNUP) return json(403, { error: 'This account does not have access. Ask the owner to add it.' });
        res.setHeader('set-cookie', `vqa_session=${makeSession(account)}; Max-Age=${SESSION_DAYS * 86400}; Path=/; HttpOnly; SameSite=Lax${secure}`);
        return json(200, {});
      };
      if (path === '/api/auth/login') {
        if (!goodEmail || password === '') return json(400, { error: 'Enter your email and password.' });
        const r = await supabase('/token?grant_type=password', 'POST', { email, password });
        if (!r.ok) return json(r.status === 429 ? 429 : 401, { error: friendly(r.data) });
        return signInUser(r.data.user);
      }
      if (path === '/api/auth/session') {
        // The link in the confirmation email brings the person back with a code that Supabase checks here.
        const token = String(input.token ?? '');
        if (!/^[\w.-]{20,4000}$/.test(token)) return json(400, { error: 'This confirmation link is incomplete. Sign in with your email and password.' });
        const r = await supabase('/user', 'GET', undefined, token);
        if (!r.ok) return json(401, { error: 'This confirmation link has expired. Sign in with your email and password.' });
        return signInUser(r.data);
      }
      if (path === '/api/auth/forgot') {
        if (!goodEmail) return json(400, { error: 'Enter a valid email address.' });
        const r = await supabase(`/recover?redirect_to=${encodeURIComponent(`${origin}/reset`)}`, 'POST', { email });
        if (!r.ok && ['over_email_send_rate_limit', 'over_request_rate_limit'].includes(r.data?.error_code)) return json(429, { error: friendly(r.data) });
        // The same answer whether or not the email has an account, so nobody can use this to find out who is registered.
        return json(200, { message: 'If that email has an account, a reset link is on its way. It can take a minute.' });
      }
      if (path === '/api/auth/reset') {
        const token = String(input.token ?? '');
        if (!/^[\w.-]{20,4000}$/.test(token)) return json(400, { error: 'This reset link is incomplete. Request a new one.' });
        if (!goodPassword) return json(400, { error: 'Choose a password with 8 to 72 characters.' });
        const r = await supabase('/user', 'PUT', { password }, token);
        if (!r.ok) return json(400, { error: r.status === 401 || r.status === 403 ? 'This reset link has expired. Request a new one.' : friendly(r.data) });
        return json(200, { message: 'Password changed. You can sign in now.' });
      }
      return json(404, { error: 'Not found' });
    }
    const oauth = path.match(/^\/auth\/(github|google)(\/callback)?$/);
    if (oauth && PROVIDERS[oauth[1]].on) {
      const name = oauth[1], provider = PROVIDERS[name];
      const redirect = `${origin}/auth/${name}/callback`;
      if (!oauth[2]) {
        const state = randomBytes(16).toString('hex');
        const query = new URLSearchParams({ client_id: provider.id, redirect_uri: redirect, state });
        if (provider.scope) { query.set('scope', provider.scope); query.set('response_type', 'code'); query.set('prompt', 'select_account'); }
        res.writeHead(302, { 'set-cookie': `vqa_state=${state}; Max-Age=600; Path=/; HttpOnly; SameSite=Lax${secure}`, location: `${provider.authorize}?${query}` });
        return res.end();
      }
      const page = (code: number, message: string) => {
        res.writeHead(code, { 'content-type': 'text/html; charset=utf-8' });
        res.end(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Sign in · Verity-QA</title><link rel="stylesheet" href="/style.css"><body style="display:grid;place-items:center;min-height:100vh;padding:24px"><div style="max-width:420px;background:#fff;border:1px solid var(--line);border-radius:12px;padding:32px"><h1 style="font-size:22px">Could not sign you in</h1><p class="hint" style="margin:10px 0 20px">${message}</p><a href="/login">Back to sign in</a></div>`);
      };
      const given = searchParams.get('state') ?? '';
      const expected = cookie(req, 'vqa_state');
      const code = searchParams.get('code');
      if (!code || !expected || given.length !== expected.length || !timingSafeEqual(Buffer.from(given), Buffer.from(expected))) {
        return page(400, 'The sign-in link expired or was opened in a different browser. Please start again.');
      }
      let account: Account | null;
      try { account = name === 'github' ? await githubAccount(code, redirect) : await googleAccount(code, redirect); }
      catch { return page(502, 'Could not reach the sign-in service. Try again in a moment.'); }
      if (!account) return page(400, 'The sign-in was not accepted. Please start again.');
      if (!account.owner && !OPEN_SIGNUP) return page(403, `The account <b>${esc(account.label)}</b> does not have access. Ask the owner to add it.`);
      res.writeHead(302, {
        'set-cookie': [`vqa_session=${makeSession(account)}; Max-Age=${SESSION_DAYS * 86400}; Path=/; HttpOnly; SameSite=Lax${secure}`,
          `vqa_state=; Max-Age=0; Path=/; HttpOnly; SameSite=Lax${secure}`],
        location: '/',
      });
      return res.end();
    }
    const open: Record<string, [string, string]> = {
      '/login': ['login.html', 'text/html; charset=utf-8'], '/login.js': ['login.js', 'text/javascript; charset=utf-8'],
      '/reset': ['reset.html', 'text/html; charset=utf-8'], '/reset.js': ['reset.js', 'text/javascript; charset=utf-8'],
      '/style.css': files['/style.css'],
    };
    if (AUTH_ON && open[path]) {
      const page = open[path];
      res.writeHead(200, { 'content-type': page[1] });
      return res.end(await readFile(new URL(`../public/${page[0]}`, import.meta.url)));
    }
    const me = who(req);
    if (!me) {
      if (req.method === 'GET' && !path.startsWith('/api/')) { res.writeHead(302, { location: '/login' }); return res.end(); }
      return json(401, { error: 'Sign in required' });
    }
    const guest = !me.owner;
    const st = liveOf(me.key);
    if (path === '/api/session') {
      return json(200, { passwordProtected: AUTH_ON, user: me.label, role: guest ? 'guest' : 'owner', limits: guest ? limits.GUEST : undefined });
    }
    // From here on, everything this person reads or saves stays in their own folder.
    await store.scope.run(dirOf(me), async () => {
    if (path === '/api/session') return json(200, { passwordProtected: AUTH_ON, user: sessionUser(cookie(req, 'vqa_session')) });

    if (req.method === 'POST') {
      if (req.headers.origin && req.headers.origin !== origin) return json(403, { error: 'Forbidden' });
      if (!req.headers['content-type']?.startsWith('application/json')) return json(415, { error: 'Send JSON' });
      if (path === '/api/logout') {
        res.setHeader('set-cookie', `vqa_session=; Max-Age=0; Path=/; HttpOnly; SameSite=Lax${secure}`);
        return json(200, {});
      }
      let input = await body(req);
      if (path.startsWith('/api/github/')) {
        const action = path.slice('/api/github/'.length);
        if (guest && action === 'start') {
          limits.useScan(me.key);
          input = { ...input, includeForks: false, maxRepos: Math.min(Number(input.maxRepos) || limits.GUEST.githubMaxRepos, limits.GUEST.githubMaxRepos) };
        }
        return json(200, toolsOf(me.key).github.githubAction(action, input));
      }
      if (path.startsWith('/api/script/')) return guest ? json(403, { error: NOT_FOR_GUESTS }) : json(200, await toolsOf(me.key).scripts.scriptAction(path.slice('/api/script/'.length), input));
      if (guest && path.startsWith('/api/login/')) return json(403, { error: NOT_FOR_GUESTS });
      if (path === '/api/start') {
        if (st.running) return json(409, { error: 'A test is already running' });
        const release = limits.acquire(me.key, guest);
        st.running = true; st.cancelled = false; st.crawler = null; st.reports = [];
        let jobs: Job[];
        try { jobs = await buildJobs(input, guest); } catch (e) { st.running = false; release(); throw e; }
        const timer = guest ? setTimeout(() => {
          st.cancelled = true; st.crawler?.stop();
          broadcast(st, 'log', `Stopped: tests for guest accounts last at most ${limits.GUEST.maxMinutes} minutes.`);
        }, limits.GUEST.maxMinutes * 60_000) : undefined;
        broadcast(st, 'reports', []);
        broadcast(st, 'state', state(st));
        runAll(st, jobs)
          .catch(e => broadcast(st, 'log', `Run failed: ${e.message.split('\n')[0]}`))
          .finally(() => { clearTimeout(timer); release(); st.running = false; if (st.crawler) st.crawler.paused = false; broadcast(st, 'state', state(st)); });
      } else if (path === '/api/control') {
        if (input.action === 'stop') { st.cancelled = true; st.crawler?.stop(); }
        if (input.action === 'pause' && st.crawler && st.running) st.crawler.paused = true;
        if (input.action === 'resume') st.crawler?.resume();
        if (input.action === 'step') st.crawler?.step();
        if (input.action === 'speed' && st.crawler) st.crawler.speed = speedOf(input.speed);
      } else if (path === '/api/projects') {
        const saved = await store.projects();
        if (guest && saved.length >= limits.GUEST.maxProjects && !saved.some(p => p.id === store.slug(String(input.name ?? '')))) {
          throw new Error(`Guest accounts can save up to ${limits.GUEST.maxProjects} projects. Delete one first.`);
        }
        return json(200, await store.saveProject(input));
      }
      else if (path === '/api/projects/delete') { await store.deleteProject(String(input.id)); return json(200, {}); }
      else if (path === '/api/runs/delete') { await store.deleteRun(String(input.key ?? ''), String(input.id ?? '')); return json(200, {}); }
      else if (path === '/api/login/start') await startLogin(st, String(input.project));
      else if (path === '/api/login/save') await finishLogin(st, true);
      else if (path === '/api/login/cancel') await finishLogin(st, false);
      else return json(404, { error: 'Not found' });
      broadcast(st, 'state', state(st));
      return json(200, state(st));
    }

    if (path === '/api/github/events') return toolsOf(me.key).github.githubEvents(req, res);
    if (path === '/api/script/events') return guest ? json(403, { error: NOT_FOR_GUESTS }) : toolsOf(me.key).scripts.scriptEvents(req, res);
    if (path === '/api/script/models') return json(200, guest ? [] : await toolsOf(me.key).scripts.scriptModels());
    if (path === '/api/projects') {
      return json(200, (await store.projects()).map(p => ({ ...p, signedIn: existsSync(store.sessionFile(p.id)) })));
    }
    if (path === '/api/history') return json(200, await store.history());
    if (path === '/api/state') return json(200, state(st));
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
      for (const r of st.crawler?.results ?? []) send(res, 'page', { ...r, shot: undefined });
      for (const e of st.crawler?.elements ?? []) send(res, 'element', { ...e, shot: undefined });
      for (const line of st.logs) send(res, 'log', line);
      send(res, 'reports', st.reports);
      send(res, 'state', state(st));
      st.clients.add(res);
      req.on('close', () => st.clients.delete(res));
      return;
    }

    if (guest && ['/scripts', '/scripts.js'].includes(path)) { res.writeHead(302, { location: '/' }); return res.end(); }
    const file = files[path];
    if (!file) return json(404, { error: 'Not found' });
    const content = await readFile(new URL(`../public/${file[0]}`, import.meta.url));
    res.writeHead(200, { 'content-type': file[1] });
    res.end(content);
    });
  } catch (e) {
    json(400, { error: (e as Error).message.split('\n')[0] });
  }
}).listen(PORT, HOST, () => console.log(`SiteTester running at http://localhost:${PORT}`));
