// Saved sign-ins can be encrypted at rest with SITETESTER_DATA_KEY (AES-256-GCM), and the key can be changed.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const data = mkdtempSync(join(tmpdir(), 'vqa-enc-'));
process.env.SITETESTER_DATA = data;
const store = await import('../src/store.ts');
const { seal, unseal, reencryptAll, encryptionOn } = await import('../src/secure.ts');
const state = { cookies: [{ name: 'sid', value: 'super-secret-cookie-value', domain: 'x.test', path: '/' }], origins: [] };

// No key: nothing changes, and files stay readable as plain JSON.
delete process.env.SITETESTER_DATA_KEY;
assert.ok(!encryptionOn());
await store.saveSession('shop', state);
assert.ok(readFileSync(store.sessionFile('shop'), 'utf8').includes('super-secret-cookie-value'));
assert.deepEqual(await store.loadSession('shop'), state);
assert.equal(await store.loadSession('nothing-here'), undefined);

// With a key: new saves are encrypted, old plain files still load, and the file does not contain the secret.
process.env.SITETESTER_DATA_KEY = 'first-key-for-the-test';
assert.ok(encryptionOn());
assert.deepEqual(await store.loadSession('shop'), state, 'a plain file from before still loads');
await store.saveSession('shop', state);
const onDisk = readFileSync(store.sessionFile('shop'), 'utf8');
assert.ok(onDisk.startsWith('VQA-ENC1:') && !onDisk.includes('super-secret') && !onDisk.includes('sid'));
assert.deepEqual(await store.loadSession('shop'), state);
assert.notEqual(seal('same'), seal('same'), 'every save uses a new random value');

// A damaged or edited file is refused, not trusted.
const flipped = onDisk.slice(0, -4) + (onDisk.endsWith('AAAA') ? 'BBBB' : 'AAAA');
writeFileSync(store.sessionFile('shop'), flipped);
await assert.rejects(store.loadSession('shop'), /cannot be read with the current SITETESTER_DATA_KEY/);
await store.saveSession('shop', state);

// Changing the key: the wrong key fails clearly; with the old key listed it works, and re-saving moves everything to the new key.
process.env.SITETESTER_DATA_KEY = 'second-key-for-the-test';
await assert.rejects(store.loadSession('shop'), /SITETESTER_DATA_KEY_OLD/);
process.env.SITETESTER_DATA_KEY_OLD = 'first-key-for-the-test';
assert.deepEqual(await store.loadSession('shop'), state);
mkdirSync(join(data, 'users', 'google-1', 'sessions'), { recursive: true });
writeFileSync(join(data, 'users', 'google-1', 'sessions', 'a.json'), JSON.stringify(state)); // a plain file in another person's folder
assert.equal(await reencryptAll(data), 2);
delete process.env.SITETESTER_DATA_KEY_OLD;
assert.deepEqual(await store.loadSession('shop'), state, 'works with the new key alone');
assert.equal(unseal(seal('hello')), 'hello');
assert.ok(readFileSync(join(data, 'users', 'google-1', 'sessions', 'a.json'), 'utf8').startsWith('VQA-ENC1:'));
console.log('Encryption checks passed');
