// Without a screen, recording and sign-in windows are refused with a clear message, and the page says whether they are available.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const run = async (extra: Record<string, string>, drop: string[], port: number) => {
  const env: Record<string, string | undefined> = { ...process.env, PORT: String(port), SITETESTER_DATA: mkdtempSync(join(tmpdir(), 'vqa-win-')), ...extra };
  for (const k of drop) delete env[k];
  const server = spawn(process.execPath, [...process.execArgv, 'src/server.ts'], { env });
  await new Promise((done, fail) => { server.stdout.once('data', done); server.once('exit', fail); });
  const call = (path: string, method = 'GET', body?: string) => new Promise<{ code: number; text: string }>((done, fail) => {
    const req = request({ port, path, method, headers: { host: `localhost:${port}`, origin: `http://localhost:${port}`, 'content-type': 'application/json' } },
      res => { let text = ''; res.on('data', c => text += c).on('end', () => done({ code: res.statusCode!, text })); });
    req.on('error', fail); req.end(body);
  });
  try {
    const session = JSON.parse((await call('/api/session')).text);
    const record = await call('/api/script/record/start', 'POST', JSON.stringify({ url: 'https://example.com' }));
    const login = await call('/api/login/start', 'POST', JSON.stringify({ project: 'x' }));
    return { session, record, login };
  } finally { server.kill(); }
};
if (process.platform === 'linux') {
  const none = await run({}, ['DISPLAY', 'WAYLAND_DISPLAY', 'SITETESTER_HEADLESS_LOGIN'], 3474);
  assert.equal(none.session.windows, false);
  for (const r of [none.record, none.login]) { assert.equal(r.code, 400); assert.match(r.text, /need a screen\. They work on your own computer only/); }
  const headless = await run({ SITETESTER_HEADLESS_LOGIN: '1' }, ['DISPLAY', 'WAYLAND_DISPLAY'], 3475);
  assert.equal(headless.session.windows, true, 'SITETESTER_HEADLESS_LOGIN=1 turns them back on');
  const screen = await run({ DISPLAY: ':0' }, ['SITETESTER_HEADLESS_LOGIN'], 3476);
  assert.equal(screen.session.windows, true, 'a display turns them on');
}
// The pages know how to show it.
assert.match(readFileSync('public/settings.js', 'utf8'), /session\.windows === false/);
assert.match(readFileSync('public/scripts.js', 'utf8'), /x\.windows === false/);
console.log('Window availability checks passed');
