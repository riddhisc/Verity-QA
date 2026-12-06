import { strict as assert } from 'node:assert';
process.env.SITETESTER_GUEST_GITHUB_SCANS = '2';
const limits = await import('../src/limits.ts');
limits.useScan('a'); limits.useScan('a');
assert.throws(() => limits.useScan('a'), /GitHub scans for today/);
limits.useScan('b');
console.log('Scan limit checks passed');
