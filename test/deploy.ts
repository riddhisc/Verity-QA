// The password and public address settings used when the app runs on a server.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { request } from 'node:http';

const port = 3456;
const password = 'a-long-test-password';
const start = (env: Record<string, string>) => spawn(process.execPath, [...process.execArgv, 'src/server.ts'],
  { env: { ...process.env, PORT: String(port), ...env } });

const refused = start({ PUBLIC_HOST: 'qa.example.org', APP_PASSWORD: 'short' });
assert.equal(await new Promise(done => refused.on('exit', done)), 1, 'weak password must stop the server');
const open = start({ HOST: '0.0.0.0', APP_PASSWORD: '' });
assert.equal(await new Promise(done => open.on('exit', done)), 1, 'no password on a network address must stop the server');

const server = start({ PUBLIC_HOST: 'qa.example.org, Second.Example.org', APP_PASSWORD: password });
await new Promise((done, fail) => { server.stdout.once('data', done); server.once('exit', fail); });
const call = (path: string, headers: Record<string, string>, method = 'GET', payload?: string) =>
  new Promise<{ code: number; cookie: string; location: string }>((done, fail) => {
    const req = request({ port, path, method, headers }, res => {
      res.resume();
      done({ code: res.statusCode!, cookie: String(res.headers['set-cookie']?.[0] ?? ''), location: String(res.headers.location ?? '') });
    });
    req.on('error', fail);
    req.end(payload);
  });
const status = async (path: string, headers: Record<string, string>, method = 'GET') =>
  (await call(path, headers, method, method === 'POST' ? '{"action":"pause"}' : undefined)).code;
const json = { 'content-type': 'application/json' };
const host = { host: 'qa.example.org' };
try {
  // A second public address (for example your own domain) works too; any other name is refused.
  assert.equal((await call('/login', { host: 'second.example.org' })).code, 200);
  assert.equal((await call('/login', { host: 'evil.example.org' })).code, 403);
  // Not signed in: pages go to the login page, data is refused.
  const page = await call('/', host);
  assert.equal(page.code, 302); assert.equal(page.location, '/login');
  for (const path of ['/api/projects', '/api/events', '/api/session']) assert.equal((await call(path, host)).code, 401, path);
  assert.equal((await call('/login', host)).code, 200);
  assert.equal((await call('/api/control', { ...host, ...json }, 'POST', '{}')).code, 401);
  // Wrong password, then right password.
  const wrong = await call('/api/login', { ...host, ...json }, 'POST', '{"password":"nope"}');
  assert.equal(wrong.code, 401); assert.equal(wrong.cookie, '');
  const evil = await call('/api/login', { ...host, ...json, origin: 'https://evil.example.org' }, 'POST', JSON.stringify({ password }));
  assert.equal(evil.code, 403);
  const ok = await call('/api/login', { ...host, ...json, origin: 'https://qa.example.org' }, 'POST', JSON.stringify({ password }));
  assert.equal(ok.code, 200);
  assert.match(ok.cookie, /HttpOnly/); assert.match(ok.cookie, /Secure/); assert.match(ok.cookie, /SameSite=Lax/);
  const session = { ...host, cookie: ok.cookie.split(';')[0] };
  assert.equal((await call('/', session)).code, 200);
  assert.equal((await call('/api/session', session)).code, 200);
  assert.equal((await call('/', { ...session, host: 'other.example.org' })).code, 403);
  assert.equal((await call('/', { ...host, cookie: 'vqa_session=1.abc' })).code, 302);
  assert.equal((await call('/', { ...host, cookie: `vqa_session=1.${'0'.repeat(64)}` })).code, 302);
  assert.equal(await status('/api/control', { ...session, ...json, origin: 'https://qa.example.org' }, 'POST'), 200);
  assert.equal(await status('/api/control', { ...session, ...json, origin: 'https://evil.example.org' }, 'POST'), 403);
  const out = await call('/api/logout', { ...session, ...json, origin: 'https://qa.example.org' }, 'POST', '{}');
  assert.match(out.cookie, /Max-Age=0/);
  // Ten wrong passwords lock guessing for everyone.
  for (let i = 0; i < 10; i++) await call('/api/login', { ...host, ...json }, 'POST', '{"password":"nope"}');
  assert.equal((await call('/api/login', { ...host, ...json }, 'POST', JSON.stringify({ password }))).code, 429);
  console.log('Deploy checks passed');
} finally {
  server.kill();
}
