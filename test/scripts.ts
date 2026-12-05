// Record, generate (with a stand-in for the local model), run and export, against the demo site.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { writeFileSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

process.env.SITETESTER_HEADLESS_LOGIN = '1';
process.env.OLLAMA_URL = 'http://127.0.0.1:4311';
const { Recorder } = await import('../src/recorder.ts');
const { generate, readSite, models } = await import('../src/ai.ts');
const { scriptRunner } = await import('../src/script-runner.ts');
const { validate, toScript, PASSWORD } = await import('../src/steps.ts');
type Step = import('../src/steps.ts').Step;

const BASE = 'http://localhost:4100';
const demo = spawn(process.execPath, ['demo/site.mjs'], { stdio: ['ignore', 'pipe', 'inherit'] });
await new Promise(r => demo.stdout.once('data', r));
let reply: Step[] = [];
let asked = '';
const model = createServer((req, res) => {
  let body = '';
  req.on('data', d => body += d);
  req.on('end', () => {
    if (req.url === '/api/tags') return res.end(JSON.stringify({ models: [{ name: 'stand-in' }] }));
    asked = body;
    res.end(JSON.stringify({ message: { content: JSON.stringify({ steps: reply }) } }));
  });
}).listen(4311);
const writes = async (): Promise<string[]> => (await fetch(`${BASE}/__writes`)).json();
const run = (steps: Step[], mode: 'dry' | 'full' = 'dry') =>
  scriptRunner({ url: `${BASE}/controls`, steps, mode, speed: 'fast', password: 'secret-123' }, () => {}).execute();
const file = fileURLToPath(new URL('../.tmp-script.mjs', import.meta.url));

try {
  console.log('1. record');
  const recorder = new Recorder(() => {}, () => {});
  await recorder.start(`${BASE}/controls`);
  const page = recorder.page;
  await page.click('#add');
  await page.locator('input[name=email]').pressSequentially('me@example.com');
  await page.check('#agree');
  await page.focus('#size'); // choose by keyboard, as a person would: script-made events are ignored
  await page.keyboard.press('m');
  await page.evaluate(() => document.body.insertAdjacentHTML('beforeend', '<input type="password" id="pw">'));
  await page.locator('#pw').pressSequentially('hunter2');
  await page.waitForTimeout(300);
  const recorded = await recorder.stop();
  assert.deepEqual(recorded.map(s => [s.action, s.selector, s.value]), [
    ['click', '#add', undefined], ['fill', 'input[name="email"]', 'me@example.com'], ['check', '#agree', undefined],
    ['select', '#size', 'M'], ['fill', '#pw', PASSWORD],
  ]);
  assert.ok(!JSON.stringify(recorded).includes('hunter2'));

  console.log('2. describe');
  assert.deepEqual(await models(), ['stand-in']);
  const controls = await readSite(`${BASE}/controls`);
  assert.ok(controls.some(c => c.selector === '#add'));
  reply = [{ action: 'click', selector: '#add' }, { action: 'expectText', selector: '#count', value: '1' }, { action: 'click', selector: '#made-up' }];
  const made = await generate({ url: `${BASE}/controls`, description: 'add one', model: 'stand-in', steps: [], controls });
  assert.deepEqual(made.unknown, [3]);
  assert.ok(asked.includes('add one'));
  reply = [{ action: 'goto', value: 'https://example.com' }];
  await assert.rejects(generate({ url: BASE, description: 'x', model: 'stand-in', steps: [], controls }), /could not be used/);
  reply = [{ action: 'evaluate' as never, value: 'alert(1)' }];
  await assert.rejects(generate({ url: BASE, description: 'x', model: 'stand-in', steps: [], controls }), /could not be used/);

  console.log('3. run');
  const good = made.steps.slice(0, 2);
  assert.equal((await run(good)).result, 'passed');
  assert.equal((await run([good[0]])).result, 'incomplete'); // no check, so it proves nothing
  assert.equal((await run([good[0], { action: 'expectText', selector: '#count', value: '9' }])).result, 'failed');
  assert.match((await run([{ action: 'click', selector: '#btnDelete', label: 'Trash' }])).message, /does not perform/);
  const send: Step[] = [{ action: 'click', selector: '#save', label: 'Save item' }, { action: 'expectText', selector: '#out', value: 'Saved' }];
  assert.equal((await run(send)).result, 'incomplete');
  assert.deepEqual(await writes(), []);
  assert.equal((await run(send, 'full')).result, 'passed');
  assert.deepEqual(await writes(), ['POST /api/save']);

  console.log('4. export');
  const tricky = validate([...good, { action: 'expectVisible', selector: '#add', label: 'x\nprocess.exit(7)' }], BASE);
  writeFileSync(file, toScript(`${BASE}/controls`, tricky));
  const result = spawnSync(process.execPath, [file], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /PASSED/);
  console.log('ALL SCRIPT CHECKS PASSED');
} finally {
  demo.kill();
  model.close();
  rmSync(file, { force: true });
}
