// Skip rules: the wildcard matcher is fast, matches what it always did, and the rule lists are limited.
import assert from 'node:assert/strict';
import { globMatch, isIgnoredPath } from '../src/safety.ts';
import { settings } from '../src/store.ts';

// The same cases the old pattern-based matcher handled: prefix rules, * in the middle, and no match.
const url = (path: string) => new URL(path, 'http://site.test');
const cases: [string, string, boolean][] = [
  ['/admin', '/admin', true], ['/admin', '/admin/users', true], ['/admin', '/administrator', true], ['/admin', '/public/admin', false],
  ['/admin', '/', false], ['/a*c', '/abc', true], ['/a*c', '/abxyzc/tail', true], ['/a*c', '/ab', false],
  ['/shop/*/edit', '/shop/12/edit', true], ['/shop/*/edit', '/shop/12/view', false], ['/shop/*/edit', '/shop//edit', true],
  ['*', '/anything', true], ['**', '/anything', true], ['/p?id=*', '/p?id=7', true], ['/p?id=*', '/p', false],
  ['/a.b', '/a.b', true], ['/a.b', '/axb', false], ['/(x)', '/(x)', true], ['/page#top', '/page#top', true], ['/page#top', '/page', false],
  ['', '/whatever', true],
];
for (const [rule, path, expected] of cases) assert.equal(isIgnoredPath(url(path), [rule]), expected, `${rule} against ${path}`);
assert.equal(isIgnoredPath(url('/x'), []), false);
assert.equal(isIgnoredPath(url('/x'), ['/y', '/x']), true);
assert.ok(globMatch('a*b*c', 'aXXbYYc') && !globMatch('a*b*c', 'aXXbYY'));

// A rule with 15 wildcards that cannot match, against a 5,000 character path, must not hang the server.
const rule = '/' + 'a*'.repeat(15) + 'z';
const path = '/' + 'a'.repeat(5000);
const started = performance.now();
assert.equal(isIgnoredPath(url(path), [rule]), false);
const took = performance.now() - started;
assert.ok(took < 50, `15 wildcards took ${took.toFixed(1)} ms`);

// Limits on the lists.
const base = { url: 'https://example.com' };
assert.throws(() => settings({ ...base, ignorePaths: Array.from({ length: 51 }, (_, i) => `/p${i}`) }), /at most 50 page paths/);
assert.throws(() => settings({ ...base, ignoreSelectors: Array.from({ length: 51 }, (_, i) => `.c${i}`) }), /at most 50 elements/);
assert.throws(() => settings({ ...base, ignorePaths: ['/' + 'a'.repeat(300)] }), /300 characters/);
assert.equal(settings({ ...base, ignorePaths: Array.from({ length: 50 }, (_, i) => `/p${i}`) }).ignorePaths.length, 50);
console.log('Ignore rule checks passed');
