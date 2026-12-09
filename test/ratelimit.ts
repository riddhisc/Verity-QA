// Checks wrong-password limits (Basic auth and the login form), address detection behind a proxy, and bounded memory.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { addressOf, Limiter } from '../src/ratelimit.ts';

// --- address detection
assert.equal(addressOf('10.0.0.1', '6.6.6.6', 0), '10.0.0.1', 'no proxy: ignore the header');
assert.equal(addressOf('10.0.0.1', '6.6.6.6, 5.5.5.5', 1), '5.5.5.5', 'one proxy: last entry');
assert.equal(addressOf('10.0.0.1', '9.9.9.9, 6.6.6.6, 5.5.5.5', 2), '6.6.6.6', 'two proxies: second from the right');
assert.equal(addressOf('10.0.0.1', undefined, 1), '10.0.0.1', 'missing header: socket address');
assert.equal(addressOf(undefined, undefined, 0), 'unknown');

// --- limiter
const l = new Limiter(3, 50, 100);
assert.ok(l.hit('a') && l.hit('a') && l.hit('a'));
assert.equal(l.hit('a'), false, 'fourth hit is refused');
assert.equal(l.hit('b'), true, 'other addresses are not affected');
await new Promise(r => setTimeout(r, 70));
assert.equal(l.hit('a'), true, 'the window expires');
const small = new Limiter(5, 600_000, 50);
for (let i = 0; i < 1000; i++) small.fail(`ip-${i}`);
assert.ok(small.size <= 50, `memory stays bounded (${small.size})`);

// --- real server with a password
const port = 3470;
const env = { ...process.env, PORT: String(port), SITETESTER_DATA: mkdtempSync(join(tmpdir(), 'vqa-rl-')), APP_PASSWORD: 'correct-horse-battery',
  SITETESTER_GLOBAL_FAIL_CEILING: '40', TRUST_PROXY_HOPS: '1' };
const server = spawn(process.execPath, [...process.execArgv, 'src/server.ts'], { env });
await new Promise((done, fail) => { server.stdout.once('data', done); server.once('exit', fail); });
const call = (path: string, headers: Record<string, string>, method = 'GET', body?: string) => new Promise<{ code: number; text: string }>((done, fail) => {
  const req = request({ port, path, method, headers: { host: `localhost:${port}`, origin: `http://localhost:${port}`, ...headers } }, res => {
    let text = ''; res.on('data', c => text += c).on('end', () => done({ code: res.statusCode!, text }));
  });
  req.on('error', fail); req.end(body);
});
const basic = (pw: string) => ({ authorization: 'Basic ' + Buffer.from(`me:${pw}`).toString('base64') });
const from = (ip: string) => ({ 'x-forwarded-for': `1.2.3.4, ${ip}` }); // the left value is faked by the visitor

try {
  // Basic auth: wrong passwords are counted, then refused even with the right one.
  for (let i = 0; i < 10; i++) assert.equal((await call('/api/projects', { ...basic('wrong' + i), ...from('7.7.7.7') })).code, 401);
  const blocked = await call('/api/projects', { ...basic('wrong'), ...from('7.7.7.7') });
  assert.equal(blocked.code, 429);
  assert.match(blocked.text, /Too many wrong passwords/);
  assert.equal((await call('/api/projects', { ...basic('correct-horse-battery'), ...from('7.7.7.7') })).code, 429, 'locked address stays locked');
  // A faked left value does not help the attacker, and other visitors are not locked out.
  assert.equal((await call('/api/projects', { ...basic('x'), 'x-forwarded-for': `8.8.8.8, 7.7.7.7` })).code, 429);
  assert.equal((await call('/api/projects', { ...basic('correct-horse-battery'), ...from('7.7.7.8') })).code, 200);

  // The login form shares the same rules.
  const login = (pw: string, ip: string) => call('/api/login', { ...from(ip), 'content-type': 'application/json' }, 'POST', JSON.stringify({ password: pw }));
  for (let i = 0; i < 10; i++) assert.equal((await login('nope' + i, '7.7.9.9')).code, 401);
  assert.equal((await login('correct-horse-battery', '7.7.9.9')).code, 429);

  // Many different addresses together reach the high global alarm.
  let sawAlarm = false;
  for (let i = 0; i < 60 && !sawAlarm; i++) sawAlarm = (await call('/api/projects', { ...basic('bad'), ...from(`9.9.${i}.1`) })).code === 429;
  assert.ok(sawAlarm, 'the global ceiling blocks a spread-out guessing attack');
  console.log('Rate limit checks passed');
} finally { server.kill(); }
