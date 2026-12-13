// Email and password accounts, against a pretend Supabase run on this computer.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { createServer, request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const KEY = 'sb_publishable_test';
const users = new Map<string, { id: string; password: string; confirmed: boolean; meta?: unknown }>();
const resetsSent: string[] = [];
const fake = createServer((req, res) => {
  const url = new URL(req.url!, 'http://x');
  let raw = '';
  req.on('data', c => raw += c).on('end', () => {
    const reply = (code: number, data: unknown) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(data)); };
    if (req.headers.apikey !== KEY) return reply(401, { error_code: 'no_api_key' });
    const body = raw ? JSON.parse(raw) : {};
    if (url.pathname === '/_confirm') { users.get(url.searchParams.get('email')!)!.confirmed = true; return reply(200, {}); }
    if (url.pathname === '/auth/v1/signup') {
      if (String(body.password).length < 8) return reply(422, { error_code: 'weak_password', msg: 'Password should be at least 8 characters.' });
      if (!users.has(body.email)) users.set(body.email, { id: `00000000-0000-4000-8000-${String(users.size + 1).padStart(12, '0')}`, password: body.password, confirmed: false, meta: body.data });
      return reply(200, { user: { id: 'x' } });
    }
    if (url.pathname === '/auth/v1/token') {
      const u = users.get(body.email);
      if (!u || u.password !== body.password) return reply(400, { error_code: 'invalid_credentials' });
      if (!u.confirmed) return reply(400, { error_code: 'email_not_confirmed' });
      return reply(200, { access_token: `tok-${u.id}`, user: { id: u.id, email: body.email, email_confirmed_at: '2026-01-01T00:00:00Z', user_metadata: u.meta } });
    }
    if (url.pathname === '/auth/v1/recover') { resetsSent.push(body.email); return reply(200, {}); }
    if (url.pathname === '/auth/v1/user' && req.method === 'GET') {
      const id = String(req.headers.authorization).replace('Bearer tok-', '');
      const u = [...users.entries()].find(([, x]) => x.id === id);
      return u ? reply(200, { id: u[1].id, email: u[0], email_confirmed_at: u[1].confirmed ? '2026-01-01T00:00:00Z' : null, user_metadata: u[1].meta }) : reply(401, { error_code: 'bad_jwt' });
    }
    if (url.pathname === '/auth/v1/user' && req.method === 'PUT') {
      const id = String(req.headers.authorization).replace('Bearer tok-', '');
      const u = [...users.values()].find(x => x.id === id);
      if (!u) return reply(401, { error_code: 'bad_jwt' });
      u.password = body.password;
      return reply(200, {});
    }
    reply(404, {});
  });
});
await new Promise<void>(done => fake.listen(4557, '127.0.0.1', done));

const port = 3463;
const server = spawn(process.execPath, [...process.execArgv, 'src/server.ts'], { env: { ...process.env, PORT: String(port),
  SITETESTER_DATA: mkdtempSync(join(tmpdir(), 'vqa-email-')), PUBLIC_HOST: 'qa.example.org', OPEN_SIGNUP: '1', OWNER_EMAILS: 'Boss@Example.com',
  SUPABASE_URL: 'http://127.0.0.1:4557', SUPABASE_KEY: KEY, SITETESTER_AUTH_TRIES: '60' } });
await new Promise((done, fail) => { server.stdout.once('data', done); server.once('exit', fail); });
type Reply = { code: number; cookies: string[]; location: string; text: string };
const call = (path: string, headers: Record<string, string> = {}, method = 'GET', payload?: string) =>
  new Promise<Reply>((done, fail) => {
    const req = request({ port, path, method, headers: { host: 'qa.example.org', origin: 'https://qa.example.org', ...headers } }, res => {
      let text = ''; res.on('data', c => text += c).on('end', () => done({ code: res.statusCode!, cookies: res.headers['set-cookie'] ?? [], location: String(res.headers.location ?? ''), text }));
    });
    req.on('error', fail); req.end(payload);
  });
const api = (path: string, body: object, headers: Record<string, string> = {}) =>
  call(`/api/auth/${path}`, { 'content-type': 'application/json', ...headers }, 'POST', JSON.stringify(body));
const message = (r: Reply) => JSON.parse(r.text).error ?? JSON.parse(r.text).message;
const cookieOf = (r: Reply) => r.cookies.map(c => c.split(';')[0]).join('; ');
try {
  assert.deepEqual(JSON.parse((await call('/auth/options')).text), { github: false, google: false, email: true, password: false, open: true });
  assert.equal((await call('/login')).code, 200);
  assert.equal((await call('/reset')).code, 200);

  // Sign up, with checks on what is typed.
  assert.match(message(await api('signup', { email: 'not-an-email', password: 'long-enough-pw', firstName: 'Ann', lastName: 'Lee' })), /valid email/);
  assert.match(message(await api('signup', { email: 'ann@example.com', password: 'short', firstName: 'Ann', lastName: 'Lee' })), /8 to 72/);
  assert.match(message(await api('signup', { email: 'ann@example.com', password: 'x'.repeat(73), firstName: 'Ann', lastName: 'Lee' })), /8 to 72/);
  assert.equal((await api('signup', { email: 'ann@example.com', password: 'long-enough-pw', firstName: 'Ann', lastName: 'Lee' }, { origin: 'https://evil.example.org' })).code, 403);
  assert.match(message(await api('signup', { email: 'ann@example.com', password: 'long-enough-pw' })), /first name/);
  const signup = await api('signup', { email: 'Ann@Example.com', password: 'long-enough-pw', firstName: 'Ann', lastName: 'Lee' });
  assert.equal(signup.code, 200); assert.match(message(signup), /confirmation link/);
  // Same answer for an address that already has an account.
  assert.equal((await api('signup', { email: 'ann@example.com', password: 'another-password', firstName: 'Ann', lastName: 'Lee' })).code, 200);

  // Sign in: not until the email is confirmed, and not with a wrong password.
  const login = (email: string, password: string) => api('login', { email, password });
  assert.match(message(await login('ann@example.com', 'long-enough-pw')), /Confirm your email/);
  assert.match(message(await login('ann@example.com', 'wrong-password')), /Wrong email or password/);
  assert.match(message(await login('nobody@example.com', 'long-enough-pw')), /Wrong email or password/);
  users.get('ann@example.com')!.confirmed = true;
  const ok = await login('ann@example.com', 'long-enough-pw');
  assert.equal(ok.code, 200);
  assert.match(ok.cookies.join(), /HttpOnly.*SameSite=Lax.*Secure/);
  const ann = cookieOf(ok);
  const me = JSON.parse((await call('/api/session', { cookie: ann })).text);
  assert.equal(me.user, 'ann@example.com'); assert.equal(me.role, 'guest'); assert.equal(me.name, 'Ann');
  assert.equal((await call('/', { cookie: ann })).code, 200);

  // The confirmation link signs the person straight in.
  await api('signup', { email: 'dee@example.com', password: 'long-enough-pw', firstName: 'Ann', lastName: 'Lee' });
  const dee = `tok-${users.get('dee@example.com')!.id}`;
  assert.equal((await api('session', { token: dee })).code, 401, 'not confirmed yet');
  users.get('dee@example.com')!.confirmed = true;
  const viaLink = await api('session', { token: dee });
  assert.equal(viaLink.code, 200);
  assert.equal(JSON.parse((await call('/api/session', { cookie: cookieOf(viaLink) })).text).user, 'dee@example.com');
  assert.equal((await api('session', { token: `tok-${'7'.repeat(30)}` })).code, 401);
  assert.equal((await api('session', { token: 'short' })).code, 400);
  assert.equal((await api('session', { token: dee }, { origin: 'https://evil.example.org' })).code, 403);

  // The owner email gets every feature. Another person gets their own empty workspace.
  await api('signup', { email: 'boss@example.com', password: 'boss-password-1', firstName: 'Ann', lastName: 'Lee' });
  users.get('boss@example.com')!.confirmed = true;
  const boss = cookieOf(await login('boss@example.com', 'boss-password-1'));
  assert.equal(JSON.parse((await call('/api/session', { cookie: boss })).text).role, 'owner');
  await call('/api/projects', { cookie: ann, 'content-type': 'application/json' }, 'POST', JSON.stringify({ name: 'Ann site', url: 'https://example.com' }));
  assert.equal(JSON.parse((await call('/api/projects', { cookie: ann })).text).length, 1);
  assert.equal(JSON.parse((await call('/api/projects', { cookie: boss })).text).length, 0);

  // Forgot password: the same answer for everyone, then a new password works.
  const known = await api('forgot', { email: 'ann@example.com' });
  const unknown = await api('forgot', { email: 'ghost@example.com' });
  assert.equal(known.code, 200); assert.equal(message(known), message(unknown));
  assert.deepEqual(resetsSent, ['ann@example.com', 'ghost@example.com']);
  const token = `tok-${users.get('ann@example.com')!.id}`;
  assert.match(message(await api('reset', { token: 'short', password: 'brand-new-pass-1' })), /incomplete/);
  assert.match(message(await api('reset', { token: `tok-${'9'.repeat(30)}`, password: 'brand-new-pass-1' })), /expired/);
  assert.match(message(await api('reset', { token, password: 'tiny' })), /8 to 72/);
  assert.equal((await api('reset', { token, password: 'brand-new-pass-1' })).code, 200);
  assert.match(message(await login('ann@example.com', 'long-enough-pw')), /Wrong email or password/);
  assert.equal((await login('ann@example.com', 'brand-new-pass-1')).code, 200);

  // Guessing is slowed down.
  let last = 0;
  for (let i = 0; i < 70; i++) last = (await login('ann@example.com', `guess-number-${i}`)).code;
  assert.equal(last, 429);
  console.log('Email account checks passed');
} finally {
  server.kill(); fake.close();
}
