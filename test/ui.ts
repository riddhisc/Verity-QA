// The React interface, in a real browser: it loads without CSP errors, runs a test live, moves between pages
// without reloading, saves a project, and the sign-in page works. Also checks the server falls back to public/.
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { launch } from '../src/browser.ts';
import { BASE, demo } from './demo.ts';

const ui = resolve(process.env.VERITY_UI_DIR ?? 'web-dist');
async function start(port: number, extra: Record<string, string>): Promise<ChildProcess> {
  const env = { ...process.env, PORT: String(port), SITETESTER_DATA: mkdtempSync(join(tmpdir(), 'vqa-ui-')), ...extra };
  const server = spawn(process.execPath, [...process.execArgv, 'src/server.ts'], { env });
  server.stderr.on('data', d => process.stderr.write(d));
  await new Promise((done, fail) => { server.stdout.once('data', done); server.once('exit', fail); });
  return server;
}

// 0. Without a build, the server must still serve the original pages.
const plain = await start(3472, { VERITY_UI_DIR: join(tmpdir(), 'no-such-ui') });
try {
  const html = await (await fetch('http://localhost:3472/')).text();
  assert.match(html, /<script src="\/app\.js">/, 'without a build, the plain interface is served');
} catch (e) { plain.kill(); throw e; }

if (!existsSync(join(ui, 'index.html'))) {
  if (process.env.CI) { console.error('The interface is not built. Run: npm run build:ui'); process.exit(1); }
  console.log('Skipped the React checks: the interface is not built. Run "npm run build:ui" first.');
  demo.kill();
  process.exit(0);
}

const open = await start(3473, { VERITY_UI_DIR: ui });
const locked = await start(3474, { VERITY_UI_DIR: ui, APP_PASSWORD: 'correct-horse-battery' });
const browser = await launch();
try {
  // The plain interface shows the same console summary, badge and view.
  {
    const old = await browser.newPage();
    await old.goto('http://localhost:3472/');
    await old.fill('#url', `${BASE}/console/flood`);
    await old.fill('#maxPages', '1');
    await old.click('#start');
    await old.waitForFunction(() => /^Finished: 60 console errors on 1 page$/.test(document.querySelector('#consoleSummary')?.textContent ?? ''), null, { timeout: 90_000 });
    assert.match(await old.locator('#filters button[data-filter=console] b').getAttribute('class') ?? '', /red/);
    await old.click('#filters button[data-filter=console]');
    assert.match(await old.textContent('#consoleView') ?? '', /Repeated problem: retry failed.*seen 60 times/);
    await old.close();
    plain.kill();
  }
  const problems: string[] = [];
  const page = await browser.newPage();
  page.on('console', m => { if (m.type() === 'error') problems.push(m.text()); });
  page.on('pageerror', e => problems.push(String(e)));

  // 1. Home loads and a test runs live.
  await page.goto('http://localhost:3473/');
  await page.getByRole('heading', { name: /Find what’s broken/ }).waitFor();
  await page.evaluate(() => { (window as any).__same = true; }); // survives only if the page never reloads
  await page.fill('#url', BASE);
  await page.click('.setup-more > summary'); // the page limit is under "More options"
  await page.fill('#maxPages', '4');
  await page.fill('#name', 'Demo shop');
  await page.click('#save');
  await page.waitForFunction(() => /Project saved/.test(document.querySelector('#message')?.textContent ?? ''));
  await page.click('#start');
  await page.waitForSelector('#reports a[href*="/api/report"]', { timeout: 90_000 }); // a report appears when the test is done
  await page.waitForFunction(() => /^Finished/.test(document.querySelector('#status')?.textContent ?? ''));
  assert.ok(await page.locator('#pages > li').count() >= 1, 'pages are listed');
  assert.match(await page.textContent('#healthText') ?? '', /passed, \d+ to review, \d+ problems?/);
  assert.ok(await page.locator('#reports a[href*="/api/report"]').count() >= 2, 'report links appear');
  await page.click('#filters button[data-filter=speed]');
  assert.equal(await page.locator('#speedList').isVisible(), true, 'the speed list opens');

  // 1b. Console problems: a red badge, the header badge, a grouped view, and the summary line.
  let alerted = false;
  page.on('dialog', d => { alerted = true; d.dismiss().catch(() => {}); });
  // Starting a test folds the settings away, so they are opened again before they are used.
  const settings = () => page.evaluate(() => { for (const q of ['#options', '.setup-more']) (document.querySelector(q) as HTMLDetailsElement).open = true; });
  const finish = (pattern: RegExp) => page.waitForFunction(p => new RegExp(p).test(document.querySelector('#consoleSummary')?.textContent ?? ''), pattern.source, { timeout: 90_000 });
  await settings();
  await page.fill('#url', `${BASE}/console/flood`);
  await page.fill('#maxPages', '1');
  await page.click('#start');
  await finish(/^Finished: 60 console errors on 1 page$/);
  assert.equal(await page.getAttribute('#consoleSummary', 'aria-live'), 'polite');
  assert.match(await page.textContent('#healthText') ?? '', /Console: 60 console errors on 1 page/);
  const badge = page.locator('#filters button[data-filter=console] b');
  assert.equal(await badge.textContent(), '60');
  assert.match(await badge.getAttribute('class') ?? '', /red/, 'the Console count turns red when there are errors');
  await page.click('#filters button[data-filter=all]');
  assert.match(await page.locator('#pages .con-badge').first().textContent() ?? '', /Console 60/, 'the badge is also in the page header');
  await page.click('#filters button[data-filter=console]');
  assert.equal(await page.locator('#pages').isVisible(), false);
  const view = page.locator('#consoleView');
  assert.equal(await view.locator('.con-item').count(), 1, 'the same message is one group');
  assert.match(await view.textContent() ?? '', /Repeated problem: retry failed.*seen 60 times/);
  assert.match(await view.textContent() ?? '', /Source: .*\/console\/flood:1/);

  // Text from the tested site is never run as HTML, and the ignore list moves a message into a collapsed group.
  await page.click('#filters button[data-filter=all]');
  await settings();
  await page.fill('#url', `${BASE}/console/html`);
  await page.fill('#consoleIgnore', 'nothing matches this');
  await page.click('#start');
  await finish(/^Finished: 1 console error on 1 page$/);
  await page.click('#filters button[data-filter=console]');
  assert.equal(await page.locator('#consoleView img').count(), 0, 'markup from the site is not rendered');
  assert.ok((await view.textContent() ?? '').includes('<img src=x onerror=alert(1)>'), 'it is shown as text');
  await page.click('#filters button[data-filter=all]');
  await settings();
  await page.fill('#consoleIgnore', 'ONERROR');
  await page.click('#start');
  await page.waitForFunction(() => /Finished: no console problems found/.test(document.querySelector('#consoleSummary')?.textContent ?? ''), null, { timeout: 90_000 });
  await page.click('#filters button[data-filter=console]');
  assert.match(await page.locator('#consoleView .con-ignored summary').textContent() ?? '', /Ignored \(1\)/);
  assert.equal(await page.locator('#consoleView .con-ignored').getAttribute('open'), null, 'the Ignored group starts collapsed');
  assert.equal(alerted, false, 'no alert ran');
  await settings();
  await page.fill('#consoleIgnore', '');
  await page.click('#filters button[data-filter=all]');

  // 2. Moving between pages does not reload, and the data shows up.
  await page.click('.sections >> text=Settings');
  await page.waitForURL('**/settings');
  await page.getByRole('heading', { name: 'Settings' }).waitFor();
  assert.equal(await page.evaluate(() => (window as any).__same), true, 'navigation is client-side');
  await page.getByText('Demo shop').first().waitFor();
  await page.click('#tab-history');
  await page.waitForSelector('#historyRows tr');
  assert.match(page.url(), /#history$/);
  await page.click('.sections >> text=GitHub workflows');
  await page.waitForSelector('#input');
  await page.click('.sections >> text=Automation scripts');
  await page.waitForSelector('#steps', { state: 'attached' });
  await page.goBack();
  await page.waitForSelector('#input');

  // 3. A saved project opens on Home through the link in Settings.
  await page.goto('http://localhost:3473/settings');
  await page.click('.st-open');
  await page.waitForFunction(() => (document.querySelector('#name') as HTMLInputElement | null)?.value === 'Demo shop');

  // 4. Full mode asks first.
  await page.check('input[name=mode][value=full]');
  await page.click('#start');
  await page.waitForSelector('#confirm[open]');
  await page.click('#confirm button[value=no]');

  assert.deepEqual(problems, [], 'no console errors or CSP violations');

  // 5. The sign-in page, on a server that needs a password.
  const fresh = await browser.newPage();
  const bad: string[] = [];
  fresh.on('console', m => { if (m.type() === 'error' && !/401|403/.test(m.text())) bad.push(m.text()); });
  fresh.on('pageerror', e => bad.push(String(e)));
  await fresh.goto('http://localhost:3474/');
  await fresh.waitForURL('**/login');
  await fresh.getByRole('heading', { name: 'Sign in' }).waitFor();
  await fresh.fill('#password', 'wrong password here');
  await fresh.click('#form button.primary');
  await fresh.waitForFunction(() => (document.querySelector('#message')?.textContent ?? '').length > 0);
  await fresh.fill('#password', 'correct-horse-battery');
  await fresh.click('#form button.primary');
  await fresh.waitForURL('http://localhost:3474/');
  await fresh.getByRole('heading', { name: /Find what’s broken/ }).waitFor();
  assert.ok(await fresh.locator('text=Sign out').count(), 'Sign out is shown when a password is set');
  await fresh.goto('http://localhost:3474/reset');
  assert.match(await fresh.textContent('#done') ?? '', /incomplete or has expired/);
  assert.deepEqual(bad, []);

  // 6. Assets are served with a long cache time, and nothing outside assets/ is reachable.
  const asset = (await (await fetch('http://localhost:3473/')).text()).match(/\/assets\/[\w.-]+\.js/)![0];
  const res = await fetch('http://localhost:3473' + asset);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('cache-control') ?? '', /immutable/);
  assert.equal((await fetch('http://localhost:3473/assets/../../package.json')).status, 404);
  console.log('react interface ok');
} finally {
  await browser.close();
  open.kill(); locked.kill(); demo.kill();
}
