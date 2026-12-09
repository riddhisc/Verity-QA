// Security headers on every response, strict report policy, no inline scripts or styles, and no CSP violations in a real browser.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launch } from '../src/browser.ts';

// 1. Page files must not need inline code.
for (const f of readdirSync('public').filter(f => f.endsWith('.html'))) {
  const html = readFileSync(join('public', f), 'utf8');
  assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>/i, `${f} has an inline script`);
  assert.doesNotMatch(html, /<style[\s>]/i, `${f} has a style block`);
  assert.doesNotMatch(html, /\son[a-z]+\s*=\s*["']/i, `${f} has an inline event handler`);
}

const port = 3471, data = mkdtempSync(join(tmpdir(), 'vqa-hdr-'));
const env = { ...process.env, PORT: String(port), SITETESTER_DATA: data, PUBLIC_HOST: 'qa.example.org', APP_PASSWORD: 'correct-horse-battery' };
// One saved report so the report download can be checked.
const run = { key: 'demo', id: '2026-01-01T00-00-00', name: 'Demo', url: 'http://x.test/', viewport: 'desktop', mode: 'dry', startedAt: 'now', completed: true, issues: [], pages: [], totals: { pages: {}, elements: {} }, blocked: [] };
mkdirSync(join(data, 'runs', 'demo'), { recursive: true });
writeFileSync(join(data, 'runs', 'demo', `${run.id}.json`), JSON.stringify(run));
const server = spawn(process.execPath, [...process.execArgv, 'src/server.ts'], { env });
server.stderr.on('data', d => process.stderr.write(d));
await new Promise((done, fail) => { server.stdout.once('data', done); server.once('exit', fail); });
const basic = { authorization: 'Basic ' + Buffer.from('me:correct-horse-battery').toString('base64') };
const get = (path: string, host: string, headers: Record<string, string> = {}) => new Promise<{ code: number; h: Record<string, any>; text: string }>((done, fail) => {
  const req = request({ port, path, headers: { host, ...headers } }, res => { let text = ''; res.on('data', c => text += c).on('end', () => done({ code: res.statusCode!, h: res.headers, text })); });
  req.on('error', fail); req.end();
});
const local = `localhost:${port}`;
try {
  const must = ['content-security-policy', 'x-content-type-options', 'referrer-policy', 'x-frame-options', 'permissions-policy'];
  const cases: [string, string, Record<string, string>][] = [['/login', local, {}], ['/', local, basic], ['/api/session', local, basic], ['/nope', local, basic], ['/api/projects', local, {}], ['/', 'evil.example', {}], ['/style.css', local, {}]];
  for (const [path, host, h] of cases) {
    const r = await get(path, host, h);
    for (const name of must) assert.ok(r.h[name], `${path} (${r.code}) is missing ${name}`);
    assert.match(r.h['content-security-policy'], /script-src 'self'/);
    assert.match(r.h['content-security-policy'], /frame-ancestors 'none'/);
    assert.equal(r.h['x-content-type-options'], 'nosniff');
  }
  assert.equal((await get('/login', local)).h['strict-transport-security'], undefined, 'no HSTS on localhost');
  assert.match(String((await get('/login', 'qa.example.org')).h['strict-transport-security']), /max-age=/, 'HSTS on the public address');

  // The downloaded report has its own strict policy: no scripts, no network.
  const rep = await get(`/api/report?key=demo&id=${run.id}&format=html`, local, basic);
  assert.equal(rep.code, 200);
  assert.match(rep.h['content-security-policy'], /default-src 'none'/);
  assert.doesNotMatch(rep.h['content-security-policy'], /script-src/);
  assert.equal(rep.h['x-content-type-options'], 'nosniff');

  // The sign-in error page has no inline styles.
  const err = await get('/auth/github/callback?code=x&state=y', 'qa.example.org');
  assert.doesNotMatch(err.text, /style=/);

  // Pages really load in Chromium without any policy violation.
  const browser = await launch();
  try {
    const page = await (await browser.newContext({ extraHTTPHeaders: basic })).newPage();
    const bad: string[] = [];
    page.on('console', m => { if (/Content Security Policy|Refused to/i.test(m.text())) bad.push(m.text()); });
    for (const p of ['/', '/settings', '/github', '/scripts']) { await page.goto(`http://localhost:${port}${p}`); await page.waitForTimeout(400); }
    await page.goto(`http://localhost:${port}/login`, { extraHTTPHeaders: {} } as any);
    assert.deepEqual(bad, [], 'pages must not break the content policy');
  } finally { await browser.close(); }
  console.log('Header checks passed');
} finally { server.kill(); }
