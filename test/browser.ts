// Checks the browser helper, the extra blocked ranges and the friendly "browser missing" message.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchArgs, friendlyLaunchError } from '../src/browser.ts';
import { isPublicIp } from '../src/netguard.ts';

assert.ok(launchArgs().includes('--disable-dev-shm-usage'));
assert.ok(launchArgs({ guest: true }).some(a => a.includes('webrtc')));
assert.ok(!launchArgs().some(a => a.includes('webrtc')));
assert.ok(launchArgs({ pin: { host: 'a.com', ip: '1.2.3.4' } }).includes('--host-resolver-rules=MAP a.com 1.2.3.4'));
assert.ok(launchArgs({ pin: { host: 'a.com', ip: '2606::1' } }).includes('--host-resolver-rules=MAP a.com [2606::1]'));
assert.match(friendlyLaunchError(new Error("browserType.launch: Executable doesn't exist at /x")).message, /npm run setup/);
for (const ip of ['192.0.2.1', '198.51.100.7', '203.0.113.9', '192.88.99.1', '240.0.0.1', '2002::1', 'fec0::1', '100::1', '2001:0:1::1']) assert.equal(isPublicIp(ip), false, ip);
for (const ip of ['8.8.8.8', '1.1.1.1', '2606:4700::1111']) assert.equal(isPublicIp(ip), true, ip);

// With no browser installed, the command line must say so in plain words and not crash with a stack trace.
const empty = mkdtempSync(join(tmpdir(), 'nobrowser-'));
const r = spawnSync('npx', ['tsx', 'src/cli.ts', '--url', 'http://127.0.0.1:9/'], { env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: empty }, encoding: 'utf8' });
const out = (r.stdout ?? '') + (r.stderr ?? '');
assert.notEqual(r.status, 0);
assert.match(out, /test browser is not installed/);
assert.doesNotMatch(out, /at .*\.ts:\d+/);
console.log('browser checks passed');
