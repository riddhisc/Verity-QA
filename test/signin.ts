// Sign in with GitHub, against a pretend GitHub run on this computer.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer, request } from 'node:http';

const people: Record<string, string> = { 'code-friend': 'Friend', 'code-stranger': 'stranger' };
const fake = createServer((req, res) => {
  const url = new URL(req.url!, 'http://x');
  res.setHeader('content-type', 'application/json');
  if (url.pathname === '/login/oauth/access_token') {
    let raw = '';
    req.on('data', c => raw += c).on('end', () => {
      const { code, client_secret } = JSON.parse(raw);
      res.end(JSON.stringify(client_secret === 'secret' && people[code] ? { access_token: `tok-${code}` } : { error: 'bad_verification_code' }));
    });
  } else if (url.pathname === '/user') {
    const login = people[String(req.headers.authorization).replace('Bearer tok-', '')];
    res.end(JSON.stringify({ login, id: 1000 + String(login).length })); // any fixed number will do for the fake
  } else res.writeHead(404).end('{}');
});
await new Promise<void>(done => fake.listen(4555, '127.0.0.1', done));

const port = 3458;
const server = spawn(process.execPath, [...process.execArgv, 'src/server.ts'], { env: { ...process.env, PORT: String(port),
  PUBLIC_HOST: 'qa.example.org', GITHUB_CLIENT_ID: 'id', GITHUB_CLIENT_SECRET: 'secret', ALLOWED_GITHUB_USERS: 'Friend, owner',
  SITETESTER_GITHUB_OAUTH_BASE: 'http://127.0.0.1:4555', SITETESTER_GITHUB_API_BASE: 'http://127.0.0.1:4555' } });
await new Promise((done, fail) => { server.stdout.once('data', done); server.once('exit', fail); });
const call = (path: string, headers: Record<string, string> = {}, method = 'GET', payload?: string) =>
  new Promise<{ code: number; cookies: string[]; location: string; text: string }>((done, fail) => {
    const req = request({ port, path, method, headers: { host: 'qa.example.org', ...headers } }, res => {
      let text = ''; res.on('data', c => text += c).on('end', () => done({ code: res.statusCode!, cookies: res.headers['set-cookie'] ?? [], location: String(res.headers.location ?? ''), text }));
    });
    req.on('error', fail); req.end(payload);
  });
const jar = (r: { cookies: string[] }) => r.cookies.map(c => c.split(';')[0]).filter(c => !c.endsWith('=')).join('; ');
try {
  assert.deepEqual(JSON.parse((await call('/auth/options')).text), { github: true, google: false, email: false, password: false, open: false });
  assert.equal((await call('/')).code, 302);
  assert.equal((await call('/api/login', { 'content-type': 'application/json' }, 'POST', '{"password":"x"}')).code, 401);
  assert.equal((await call('/', { authorization: 'Basic ' + Buffer.from('a:').toString('base64') })).code, 302, 'empty password must not work');

  const start = await call('/auth/github');
  assert.equal(start.code, 302);
  const target = new URL(start.location);
  assert.equal(target.origin, 'http://127.0.0.1:4555');
  assert.equal(target.searchParams.get('redirect_uri'), 'https://qa.example.org/auth/github/callback');
  const state = target.searchParams.get('state')!;
  const stateCookie = jar(start);

  // Wrong state, missing cookie, unknown code, user not on the list: all refused.
  assert.equal((await call(`/auth/github/callback?code=code-friend&state=wrong`, { cookie: stateCookie })).code, 400);
  assert.equal((await call(`/auth/github/callback?code=code-friend&state=${state}`)).code, 400);
  assert.equal((await call(`/auth/github/callback?code=nope&state=${state}`, { cookie: stateCookie })).code, 400);
  const stranger = await call(`/auth/github/callback?code=code-stranger&state=${state}`, { cookie: stateCookie });
  assert.equal(stranger.code, 403); assert.equal(jar(stranger), '');

  // Allowed user (case-insensitive list).
  const ok = await call(`/auth/github/callback?code=code-friend&state=${state}`, { cookie: stateCookie });
  assert.equal(ok.code, 302); assert.equal(ok.location, '/');
  assert.match(ok.cookies.join(), /vqa_session=[^;]+; .*HttpOnly.*SameSite=Lax.*Secure/);
  const cookie = jar(ok);
  assert.equal((await call('/', { cookie })).code, 200);
  const { windows, ...session } = JSON.parse((await call('/api/session', { cookie })).text);
  assert.deepEqual(session, { passwordProtected: true, user: 'friend', name: 'friend', role: 'owner' });
  assert.equal(typeof windows, 'boolean');
  // A forged or edited session is refused.
  const [payload, mac] = cookie.replace('vqa_session=', '').split('.');
  const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(payload, 'base64url').toString()), k: 'owner' })).toString('base64url');
  assert.equal((await call('/', { cookie: `vqa_session=${forged}.${mac}` })).code, 302);
  console.log('GitHub sign-in checks passed');
} finally {
  server.kill(); fake.close();
}
