// Sessions: owner status is re-checked on every request, logout really ends a session, SESSION_DAYS works,
// and GitHub accounts are kept by number (with a one-time folder move from the old login-based name).
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, mkdtempSync, existsSync, writeFileSync } from 'node:fs';
import { createServer, request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const fake = createServer((req, res) => {
  res.setHeader('content-type', 'application/json');
  const path = new URL(req.url!, 'http://x').pathname;
  if (path === '/login/oauth/access_token') req.on('data', () => {}).on('end', () => res.end('{"access_token":"tok"}'));
  else if (path === '/user') res.end(JSON.stringify({ login: 'Carol', id: 424242 }));
  else res.writeHead(404).end('{}');
});
await new Promise<void>(done => fake.listen(4572, '127.0.0.1', done));

const data = mkdtempSync(join(tmpdir(), 'vqa-sessions-'));
const port = 3472;
let server: ChildProcess | undefined;
async function boot(extra: Record<string, string>) {
  server?.kill(); await new Promise(r => setTimeout(r, 300));
  server = spawn(process.execPath, [...process.execArgv, 'src/server.ts'], { env: { ...process.env, PORT: String(port), SITETESTER_DATA: data, PUBLIC_HOST: 'qa.example.org',
    GITHUB_CLIENT_ID: 'id', GITHUB_CLIENT_SECRET: 'secret', SESSION_SECRET: 'a-long-fixed-secret-for-this-test', SITETESTER_GITHUB_OAUTH_BASE: 'http://127.0.0.1:4572',
    SITETESTER_GITHUB_API_BASE: 'http://127.0.0.1:4572', ...extra } });
  await new Promise((done, fail) => { server!.stdout!.once('data', done); server!.once('exit', fail); });
}
type Reply = { code: number; cookies: string[]; text: string; location: string };
const call = (path: string, headers: Record<string, string> = {}, method = 'GET', payload?: string) => new Promise<Reply>((done, fail) => {
  const req = request({ port, path, method, headers: { host: 'qa.example.org', origin: 'https://qa.example.org', ...headers } }, res => {
    let text = ''; res.on('data', c => text += c).on('end', () => done({ code: res.statusCode!, cookies: res.headers['set-cookie'] ?? [], text, location: String(res.headers.location ?? '') }));
  });
  req.on('error', fail); req.end(payload);
});
const jar = (r: Reply) => r.cookies.map(c => c.split(';')[0]).filter(c => !c.endsWith('=')).join('; ');
async function signIn() {
  const start = await call('/auth/github');
  const state = new URL(start.location).searchParams.get('state')!;
  return call(`/auth/github/callback?code=c&state=${state}`, { cookie: jar(start) });
}
const role = async (cookie: string) => JSON.parse((await call('/api/session', { cookie })).text).role;

try {
  // An old folder named after the login, from before accounts were kept by number.
  mkdirSync(join(data, 'users', 'github-carol'), { recursive: true });
  writeFileSync(join(data, 'users', 'github-carol', 'projects.json'), '[]');

  await boot({ ALLOWED_GITHUB_USERS: 'carol', SESSION_DAYS: '2' });
  const ok = await signIn();
  assert.equal(ok.code, 302);
  assert.match(ok.cookies.join(), /Max-Age=172800\b/, 'SESSION_DAYS is used');
  const cookie = jar(ok);
  assert.equal(await role(cookie), 'owner');
  assert.ok(existsSync(join(data, 'users', 'github-424242', 'projects.json')), 'the old folder was moved to the number-based name');
  assert.ok(!existsSync(join(data, 'users', 'github-carol')));

  // Owner lists may use the number too.
  await boot({ ALLOWED_GITHUB_USERS: '424242', SESSION_DAYS: '2' });
  assert.equal(await role(cookie), 'owner', 'the same cookie works after a restart, and the number matches');
  assert.equal(await role(jar(await signIn())), 'owner');

  // Taking the name off the owner list demotes an existing session.
  await boot({ ALLOWED_GITHUB_USERS: 'someone-else', OPEN_SIGNUP: '1' });
  assert.equal(await role(cookie), 'guest', 'removed owners become guests on their next request');

  // Logging out ends that exact session, even if the cookie is kept.
  const fresh = jar(await signIn());
  assert.equal((await call('/api/session', { cookie: fresh })).code, 200);
  assert.equal((await call('/api/logout', { cookie: fresh, 'content-type': 'application/json' }, 'POST', '{}')).code, 200);
  assert.equal((await call('/api/session', { cookie: fresh })).code, 401, 'a logged-out cookie no longer works');
  await boot({ ALLOWED_GITHUB_USERS: 'someone-else', OPEN_SIGNUP: '1' });
  assert.equal((await call('/api/session', { cookie: fresh })).code, 401, 'and not after a restart either');
  assert.equal((await call('/api/session', { cookie: jar(await signIn()) })).code, 200, 'a new sign-in still works');
  console.log('Session checks passed');
} finally { server?.kill(); fake.close(); }
