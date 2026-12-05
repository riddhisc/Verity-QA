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

const server = start({ PUBLIC_HOST: 'qa.example.org', APP_PASSWORD: password });
await new Promise((done, fail) => { server.stdout.once('data', done); server.once('exit', fail); });
const status = (path: string, headers: Record<string, string>, method = 'GET') =>
  new Promise<number>((done, fail) => {
    const req = request({ port, path, method, headers }, res => { res.resume(); done(res.statusCode!); });
    req.on('error', fail);
    req.end(method === 'POST' ? '{"action":"pause"}' : undefined);
  });
const auth = (p: string) => `Basic ${Buffer.from(`me:${p}`).toString('base64')}`;
const good = { host: 'qa.example.org', authorization: auth(password) };
const post = { ...good, 'content-type': 'application/json' };
try {
  for (const path of ['/', '/app.js', '/api/projects', '/api/events']) {
    assert.equal(await status(path, { host: 'qa.example.org' }), 401, `${path} needs the password`);
  }
  assert.equal(await status('/', { host: 'qa.example.org', authorization: auth('wrong-password') }), 401);
  assert.equal(await status('/', good), 200);
  assert.equal(await status('/', { ...good, host: 'other.example.org' }), 403);
  assert.equal(await status('/api/control', { ...post, origin: 'https://qa.example.org' }, 'POST'), 200);
  assert.equal(await status('/api/control', { ...post, origin: 'https://evil.example.org' }, 'POST'), 403);
  console.log('Deploy checks passed');
} finally {
  server.kill();
}
