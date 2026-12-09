// Open sign-up: guests are limited, owners are not, and nobody can see anybody else's work.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createServer, request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isPublicHost } from '../src/netguard.ts';
import { DEMO_PORT, demo } from './demo.ts';

const who: Record<string, any> = {
  'g-alice': { sub: '1111111111', email: 'alice@example.com', email_verified: true },
  'g-bob': { sub: '2222222222', email: 'bob@example.com', email_verified: true },
  'g-boss': { sub: '3333333333', email: 'boss@example.com', email_verified: true },
  'g-fake': { sub: '4444444444', email: 'fake@example.com', email_verified: false },
  'gh-carol': { login: 'Carol', id: 5550001 },
};
const fake = createServer((req, res) => {
  const url = new URL(req.url!, 'http://x');
  let raw = '';
  req.on('data', c => raw += c).on('end', () => {
    res.setHeader('content-type', 'application/json');
    if (url.pathname === '/google/token') {
      const code = new URLSearchParams(raw).get('code')!;
      res.end(JSON.stringify(who[code] ? { access_token: `tok-${code}` } : { error: 'invalid_grant' }));
    } else if (url.pathname === '/google/info') res.end(JSON.stringify(who[String(req.headers.authorization).slice(11)] ?? {}));
    else if (url.pathname === '/login/oauth/access_token') res.end(JSON.stringify({ access_token: `tok-${JSON.parse(raw).code}` }));
    else if (url.pathname === '/user') res.end(JSON.stringify(who[String(req.headers.authorization).slice(11)] ?? {}));
    else res.writeHead(404).end('{}');
  });
});
await new Promise<void>(done => fake.listen(4556, '127.0.0.1', done));

const data = mkdtempSync(join(tmpdir(), 'vqa-accounts-'));
const port = 3459;
const env = { ...process.env, PORT: String(port), SITETESTER_DATA: data, PUBLIC_HOST: 'qa.example.org', OPEN_SIGNUP: '1',
  GOOGLE_CLIENT_ID: 'gid', GOOGLE_CLIENT_SECRET: 'gsecret', OWNER_EMAILS: 'Boss@Example.com',
  GITHUB_CLIENT_ID: 'id', GITHUB_CLIENT_SECRET: 'secret', ALLOWED_GITHUB_USERS: 'nobody-here',
  SITETESTER_GUEST_DAILY_RUNS: '2',
  SITETESTER_GOOGLE_AUTH: 'http://127.0.0.1:4556/google/auth', SITETESTER_GOOGLE_TOKEN: 'http://127.0.0.1:4556/google/token',
  SITETESTER_GOOGLE_INFO: 'http://127.0.0.1:4556/google/info',
  SITETESTER_GITHUB_OAUTH_BASE: 'http://127.0.0.1:4556', SITETESTER_GITHUB_API_BASE: 'http://127.0.0.1:4556' };
const server = spawn(process.execPath, [...process.execArgv, 'src/server.ts'], { env });
await new Promise((done, fail) => { server.stdout.once('data', done); server.once('exit', fail); });
await new Promise(done => setTimeout(done, 800));

type Reply = { code: number; cookies: string[]; location: string; text: string };
const call = (path: string, headers: Record<string, string> = {}, method = 'GET', payload?: string, wait = false) =>
  new Promise<Reply>((done, fail) => {
    const req = request({ port, path, method, headers: { host: 'qa.example.org', origin: 'https://qa.example.org', ...headers } }, res => {
      let text = '';
      const finish = () => done({ code: res.statusCode!, cookies: res.headers['set-cookie'] ?? [], location: String(res.headers.location ?? ''), text });
      res.on('data', c => { text += c; });
      if (wait) setTimeout(() => { req.destroy(); finish(); }, 1500); else res.on('end', finish);
    });
    req.on('error', e => (wait ? undefined : fail(e)));
    req.end(payload);
  });
const jar = (r: Reply) => r.cookies.map(c => c.split(';')[0]).filter(c => !c.endsWith('=')).join('; ');
const signIn = async (provider: 'google' | 'github', code: string) => {
  const start = await call(`/auth/${provider}`);
  const state = new URL(start.location).searchParams.get('state')!;
  const back = await call(`/auth/${provider}/callback?code=${code}&state=${state}`, { cookie: jar(start) });
  return { back, cookie: jar(back) };
};
const json = { 'content-type': 'application/json' };
const post = (path: string, cookie: string, body: object) => call(path, { cookie, ...json }, 'POST', JSON.stringify(body));
const get = (path: string, cookie: string) => call(path, { cookie });
try {
  assert.deepEqual(JSON.parse((await call('/auth/options')).text), { github: true, google: true, email: false, password: false, open: true });
  const google = await call('/auth/google');
  const target = new URL(google.location);
  assert.equal(target.origin + target.pathname, 'http://127.0.0.1:4556/google/auth');
  assert.equal(target.searchParams.get('scope'), 'openid email');
  assert.equal(target.searchParams.get('redirect_uri'), 'https://qa.example.org/auth/google/callback');

  // Anyone can sign in. An unverified Google email, or a bad code, cannot.
  assert.equal((await signIn('google', 'g-fake')).back.code, 400);
  assert.equal((await signIn('google', 'nope')).back.code, 400);
  const alice = (await signIn('google', 'g-alice')).cookie;
  const bob = (await signIn('google', 'g-bob')).cookie;
  const boss = (await signIn('google', 'g-boss')).cookie;
  const carol = (await signIn('github', 'gh-carol')).cookie;
  for (const c of [alice, bob, boss, carol]) assert.equal((await get('/', c)).code, 200);
  const session = async (c: string) => JSON.parse((await get('/api/session', c)).text);
  assert.equal((await session(alice)).role, 'guest'); assert.equal((await session(alice)).user, 'alice@example.com');
  assert.equal((await session(alice)).limits.maxPages, 15);
  assert.equal((await session(boss)).role, 'owner');
  assert.equal((await session(carol)).role, 'guest'); assert.equal((await session(carol)).user, 'carol');
  // A guest cannot make themselves an owner.
  const [payload, mac] = alice.replace('vqa_session=', '').split('.');
  const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(payload, 'base64url').toString()), o: true })).toString('base64url');
  assert.equal((await call('/api/session', { cookie: `vqa_session=${forged}.${mac}` })).code, 401);

  // Guests do not get owner-only features.
  assert.equal((await get('/scripts', alice)).location, '/');
  assert.notEqual((await get('/github', alice)).location, '/');
  assert.equal(JSON.parse((await get('/api/script/models', alice)).text).length, 0);
  assert.equal((await post('/api/github/start', alice, { input: 'not a target!!' })).code, 400);
  assert.equal((await post('/api/script/record/start', alice, { url: 'https://example.com' })).code, 403);
  assert.equal((await post('/api/login/start', alice, { project: 'x' })).code, 403);
  assert.equal((await get('/scripts', boss)).code, 200);

  for (const host of ['127.0.0.1', 'localhost', '169.254.169.254', '10.1.2.3', '172.16.0.1', '172.31.255.1', '192.168.1.1', '100.64.0.1', '0.0.0.0', '[::1]', '[fd00::1]', '[fe80::1]', '[::ffff:127.0.0.1]', 'intranet', 'printer.local', 'app.internal', '224.0.0.1']) {
    assert.equal(await isPublicHost(host), false, host);
  }
  for (const host of ['192.0.2.1', '198.51.100.1', '203.0.113.1', '192.88.99.1', '255.255.255.255', '[2002:808:808::1]', '[2001:0:4136:e378:8000:63bf:3fff:fdd2]']) {
    assert.equal(await isPublicHost(host), false, host);
  }
  for (const host of ['8.8.8.8', '1.1.1.1', '172.32.0.1', '[2606:4700:4700::1111]']) assert.equal(await isPublicHost(host), true, host);

  // Private addresses are refused for guests; the count of tests is limited.
  const start = (c: string, url: string) => post('/api/start', c, { url, viewports: ['desktop'], mode: 'full', confirmFull: true });
  for (const url of [`http://127.0.0.1:${DEMO_PORT}/`, `http://localhost:${DEMO_PORT}/`, 'http://169.254.169.254/latest/', 'http://10.0.0.5/', 'http://2130706433/', 'http://[::1]/', 'http://intranet/'] ) {
    const r = await start(alice, url);
    assert.equal(r.code, 400, url);
    if (!/used your 2 tests/.test(r.text)) assert.match(r.text, /public websites/, url);
  }
  // Refused starts are given back, so a mistyped address never uses up the daily tests.
  assert.match((await start(alice, `http://127.0.0.1:${DEMO_PORT}/`)).text, /public websites/);
  assert.match((await start(bob, `http://127.0.0.1:${DEMO_PORT}/`)).text, /public websites/, 'limits are per person');

  // Saved projects belong to one person.
  assert.equal((await post('/api/projects', alice, { name: 'Alice shop', url: 'https://example.com' })).code, 200);
  assert.equal(JSON.parse((await get('/api/projects', alice)).text).length, 1);
  assert.equal(JSON.parse((await get('/api/projects', bob)).text).length, 0);
  assert.equal(JSON.parse((await get('/api/projects', boss)).text).length, 0);
  // Saved reports too.
  const folder = join(data, 'users', 'google-1111111111', 'runs', 'alice-shop');
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 'r1.json'), JSON.stringify({ key: 'alice-shop', id: 'r1', name: 'Alice shop', viewport: 'desktop', url: 'https://example.com', mode: 'dry', startedAt: '', completed: true, pages: [], elements: [], issues: [] }));
  assert.equal((await get('/api/report?key=alice-shop&id=r1', alice)).code, 200);
  assert.equal((await get('/api/report?key=alice-shop&id=r1', bob)).code, 404);
  assert.equal((await get('/api/report?key=alice-shop&id=r1', boss)).code, 404);
  assert.equal((await get('/api/report?key=../../users/google-1111111111/runs/alice-shop&id=r1', bob)).code, 404);

  // Live tests are private: the owner's test must not appear on a guest's screen.
  const run = await post('/api/start', boss, { url: `http://127.0.0.1:${DEMO_PORT}/`, viewports: ['desktop'], mode: 'dry', maxPages: 3, maxDepth: 1, maxElements: 3, speed: 'fast' });
  assert.equal(run.code, 200, run.text);
  await new Promise(done => setTimeout(done, 3000));
  const mine = await call('/api/events', { cookie: boss }, 'GET', undefined, true);
  assert.match(mine.text, /event: log/);
  assert.match(mine.text, /Testing/);
  const theirs = await call('/api/events', { cookie: bob }, 'GET', undefined, true);
  assert.doesNotMatch(theirs.text, /Testing|event: page|127\.0\.0\.1/);
  console.log('Account checks passed');
} finally {
  server.kill(); demo.kill(); fake.close();
}
