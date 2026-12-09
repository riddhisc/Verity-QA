// A test that is refused before it starts must not use up a guest's daily allowance.
import assert from 'node:assert/strict';
process.env.SITETESTER_GUEST_DAILY_RUNS = '2';
process.env.SITETESTER_MAX_CONCURRENT = '5';
const limits = await import('../src/limits.ts');

for (let i = 0; i < 10; i++) limits.acquire('a', true).refund(); // ten refused starts
const first = limits.acquire('a', true); // still allowed
const second = limits.acquire('a', true);
assert.throws(() => limits.acquire('a', true), /used your 2 tests for today/);
first(); second();
assert.throws(() => limits.acquire('a', true), /used your 2 tests for today/, 'finished tests still count');
second.refund(); // a test that already finished cannot be refunded
assert.throws(() => limits.acquire('a', true), /used your 2 tests for today/);
limits.acquire('b', true).refund();
assert.ok(limits.acquire('b', true));
console.log('Refund checks passed');
