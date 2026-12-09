// The recorder must never keep what is typed into sensitive fields.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { BASE, demo } from './demo.ts';

process.env.SITETESTER_HEADLESS_LOGIN = '1';
const { Recorder } = await import('../src/recorder.ts');
const { PASSWORD } = await import('../src/steps.ts');
try {
  const recorder = new Recorder(() => {}, () => {});
  await recorder.start(`${BASE}/controls`);
  const page = recorder.page;
  const secrets: [string, string][] = [
    ['<input id="a" type="password">', 'pw-1'], ['<input id="b" autocomplete="cc-number">', '4111111111111111'], ['<input id="c" autocomplete="one-time-code">', '123456'],
    ['<input id="d" autocomplete="new-password">', 'pw-2'], ['<input id="e" autocomplete="current-password">', 'pw-3'], ['<input id="f" name="cardNumber">', 'card-1'],
    ['<input id="g" name="user_cvv">', '987'], ['<input id="h" name="SSN">', 'ssn-1'], ['<input id="i" name="otp_code">', 'otp-1'],
    ['<input id="j" name="apiToken">', 'tok-1'], ['<input id="k" name="client_secret">', 'sec-1'],
  ];
  await page.evaluate(h => document.body.insertAdjacentHTML('beforeend', h), secrets.map(s => s[0]).join('') + '<input id="plain" name="nickname">');
  for (const [html, value] of secrets) await page.locator('#' + /id="(\w)"/.exec(html)![1]).pressSequentially(value);
  await page.locator('#plain').pressSequentially('visible-text');
  await page.waitForTimeout(300);
  const steps = await recorder.stop();
  const text = JSON.stringify(steps);
  for (const [, value] of secrets) assert.ok(!text.includes(value), `${value} was recorded`);
  assert.equal(steps.filter(s => s.value === PASSWORD).length, secrets.length, 'every secret field was replaced by the placeholder');
  assert.ok(steps.some(s => s.value === 'visible-text'), 'ordinary fields are still recorded');
  console.log('Recorder masking checks passed');
} finally { demo.kill(); }
