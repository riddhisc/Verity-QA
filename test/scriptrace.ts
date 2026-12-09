// Two quick clicks on "Run" (or "Record" and "Run") must start only one browser.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { BASE, demo } from './demo.ts';

process.env.SITETESTER_HEADLESS_LOGIN = '1';
const { createScripts } = await import('../src/scripts-api.ts');
const BUSY = /Finish the current recording or run first/;
try {
  const { scriptAction } = createScripts();
  const input = { url: `${BASE}/controls`, mode: 'dry', steps: [{ action: 'click', selector: '#add' }, { action: 'expectText', selector: '#count', value: '1' }] };
  const first = await Promise.allSettled([scriptAction('run', input), scriptAction('run', input), scriptAction('run', input)]);
  assert.equal(first.filter(r => r.status === 'fulfilled').length, 1, 'exactly one run starts');
  for (const r of first.filter(r => r.status === 'rejected')) assert.match(String((r as PromiseRejectedResult).reason.message), BUSY);
  await assert.rejects(scriptAction('record/start', { url: `${BASE}/controls` }), BUSY, 'recording cannot start during a run');
  await new Promise(r => setTimeout(r, 6000)); // let the short run finish
  const mixed = await Promise.allSettled([scriptAction('record/start', { url: `${BASE}/controls` }), scriptAction('run', input)]);
  assert.equal(mixed.filter(r => r.status === 'fulfilled').length, 1, 'recording and running do not overlap');
  console.log('Script race checks passed');
} finally { demo.kill(); setTimeout(() => process.exit(0), 500); }
