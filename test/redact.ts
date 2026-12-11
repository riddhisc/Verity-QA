// Secrets in console text must never be stored or shown.
import assert from 'node:assert/strict';
import { redact } from '../src/redact.ts';

assert.equal(redact('Failed with Bearer abc.def.ghi today'), 'Failed with Bearer [hidden] today');
assert.equal(redact('authorization: bearer abcDEF123_-.~+/='), 'authorization: Bearer [hidden]');

const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U';
assert.equal(redact(`token was ${jwt}!`), 'token was [hidden]!');
assert.equal(redact('abcdefghijklmnop.qrstuvwxyzABCDEF.0123456789_-abcdef'), '[hidden]');

for (const name of ['token', 'access_token', 'id_token', 'key', 'apikey', 'api_key', 'secret', 'password', 'code', 'session', 'sig', 'signature']) {
  assert.equal(redact(`GET /x?a=1&${name}=VALUE123&b=2`), `GET /x?a=1&${name}=[hidden]&b=2`, name);
  assert.equal(redact(`/x?${name.toUpperCase()}=V`), `/x?${name.toUpperCase()}=[hidden]`, name + ' in capitals');
}
assert.equal(redact('see ?token=SECRET123'), 'see ?token=[hidden]');
assert.equal(redact('https://a.test/cb#access_token=zzz&state=ok'), 'https://a.test/cb#access_token=[hidden]&state=ok');

assert.equal(redact('hash ' + 'a1b2c3d4'.repeat(4) + ' end'), 'hash [hidden] end');
assert.equal(redact('key ' + 'Ab3dEf6hIj9lMn2pQr5tUv8xYz1BcDe4F'), 'key [hidden]');

// Ordinary text stays readable.
for (const keep of ['Cannot read properties of undefined (reading \'price\')', 'https://www.example.com/shop/item?id=42&page=2', 'monkey=1 and turkey=2',
  'a_very_long_function_name_with_no_digits_inside', 'TypeError: x is not a function at app.js:10:5', 'abcdefghij.klmnopqrst.uvwxyz', 'Distinct problem number 12']) {
  assert.equal(redact(keep), keep, keep);
}
// Long input stays fast and is cut down.
const started = Date.now();
assert.ok(redact('a'.repeat(500_000)).length <= 50_000);
assert.ok(redact('x='.repeat(100_000)).length <= 50_000);
assert.ok(Date.now() - started < 1500, 'redaction of very long text must be fast');
console.log('redact ok');
