// /health answers without sign-in for any Host and is rate-limited. SIGTERM stops the server and closes every browser.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BASE, demo } from './demo.ts';

const temp = mkdtempSync(join(tmpdir(), 'vqa-health-')); // browsers keep their profile folders in here, so we can find them
const port = 3473;
const server = spawn(process.execPath, [...process.execArgv, 'src/server.ts'], { env: { ...process.env, PORT: String(port), SITETESTER_DATA: join(temp, 'data'), TMPDIR: temp,
  APP_PASSWORD: 'correct-horse-battery', PUBLIC_HOST: 'qa.example.org', SITETESTER_HEADLESS_LOGIN: '1' } });
await new Promise((done, fail) => { server.stdout.once('data', done); server.once('exit', fail); });
const call = (path: string, host: string, method = 'GET', headers: Record<string, string> = {}, body?: string) => new Promise<{ code: number; text: string; h: any }>((done, fail) => {
  const req = request({ port, path, method, headers: { host, ...headers } }, res => { let text = ''; res.on('data', c => text += c).on('end', () => done({ code: res.statusCode!, text, h: res.headers })); });
  req.on('error', fail); req.end(body);
});
try {
  for (const host of ['whatever.example', `localhost:${port}`, 'qa.example.org']) {
    const r = await call('/health', host);
    assert.equal(r.code, 200, host); assert.deepEqual(JSON.parse(r.text), { ok: true });
    assert.ok(r.h['content-security-policy'] && r.h['x-content-type-options'], 'security headers are on /health too');
  }
  assert.equal((await call('/api/session', 'qa.example.org')).code, 401, 'other pages still need sign-in');
  let limited = 0;
  for (let i = 0; i < 70; i++) if ((await call('/health', 'x.example')).code === 429) limited++;
  assert.ok(limited > 0, 'too many health requests are refused');

  // Start a recording window, then ask the server to stop: the window must close too.
  const basic = { authorization: 'Basic ' + Buffer.from('me:correct-horse-battery').toString('base64'), origin: 'https://qa.example.org', 'content-type': 'application/json' };
  const rec = await call('/api/script/record/start', 'qa.example.org', 'POST', basic, JSON.stringify({ url: `${BASE}/controls` }));
  assert.equal(rec.code, 200, rec.text);
  const running = () => spawnSync('pgrep', ['-f', temp]).stdout.toString().trim() !== '';
  assert.ok(running(), 'a browser is open before shutdown');
  const exited = new Promise<number | null>(done => server.once('exit', code => done(code)));
  server.kill('SIGTERM');
  assert.equal(await exited, 0, 'the server exits cleanly');
  for (let i = 0; i < 20 && running(); i++) await new Promise(r => setTimeout(r, 250));
  assert.ok(!running(), 'no browser is left running after shutdown');
  console.log('Health and shutdown checks passed');
} finally { server.kill(); demo.kill(); }
