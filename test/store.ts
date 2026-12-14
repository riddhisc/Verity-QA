// Safe saving: no lost updates, no half-written files, damaged files kept aside, similar names refused.
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const data = mkdtempSync(join(tmpdir(), 'vqa-store-'));
process.env.SITETESTER_DATA = data;
const store = await import('../src/store.ts');
const { writeAtomic, withLock } = await import('../src/fsafe.ts');

// Many saves at once: every one must survive.
const names = Array.from({ length: 25 }, (_, i) => `Shop ${i}`);
await Promise.all(names.map(name => store.saveProject({ name, url: 'https://example.com/' })));
assert.equal((await store.projects()).length, 25, 'no save was lost');
await Promise.all(names.slice(0, 10).map(n => store.deleteProject(store.slug(n))));
assert.equal((await store.projects()).length, 15, 'deletes and saves do not overwrite each other');
assert.ok(!readdirSync(data).some(f => f.endsWith('.tmp')), 'no temporary files left behind');

// A very similar name is refused; the same name updates the project.
await store.saveProject({ name: 'My Shop', url: 'https://example.com/' });
await assert.rejects(store.saveProject({ name: 'my-shop!', url: 'https://example.com/' }), /A project with a very similar name already exists: My Shop/);
await store.saveProject({ name: 'My Shop', url: 'https://example.org/', maxPages: 7 });
assert.equal((await store.projects()).find(p => p.id === 'my-shop')!.maxPages, 7);

// A failed write leaves the old file whole.
const file = join(data, 'keep.json');
await writeAtomic(file, '{"ok":true}');
await assert.rejects(writeAtomic(join(file, 'inside.json'), 'x')); // a file is not a folder
assert.equal(readFileSync(file, 'utf8'), '{"ok":true}');

// A damaged project list is kept aside, and the app carries on with an empty list.
writeFileSync(join(data, 'projects.json'), '{"half": ');
assert.deepEqual(await store.projects(), []);
const kept = readdirSync(data).filter(f => /^projects\.json\.corrupt-/.test(f));
assert.equal(kept.length, 1);
assert.equal(readFileSync(join(data, kept[0]), 'utf8'), '{"half": ');
await store.saveProject({ name: 'Fresh', url: 'https://example.com/' });
assert.equal((await store.projects()).length, 1);

// A project can be saved with just a name; the address can come later.
const nameOnly = await store.saveProject({ name: 'Later', url: '' });
assert.equal(nameOnly.url, '');
assert.equal((await store.saveProject({ name: 'Later', url: 'https://example.com/' })).url, 'https://example.com/');
await store.saveProject({ name: 'Later', url: '' });
await store.deleteProject('later');
assert.equal((await store.projects()).length, 1);

// A damaged saved run does not break History.
await store.saveRun('demo', '2026-01-01T00-00-00', { key: 'demo', id: '2026-01-01T00-00-00', url: 'http://x/', viewport: 'desktop', mode: 'dry', startedAt: 'now', issues: [], totals: { pages: {} } });
writeFileSync(join(data, 'meta', 'demo', '2026-01-01T00-00-00.json'), 'not json');
assert.equal((await store.history()).length, 1, 'the summary is rebuilt from the report');
writeFileSync(join(data, 'runs', 'demo', '2026-01-01T00-00-00.json'), 'broken');
assert.equal(await store.loadRun('demo', '2026-01-01T00-00-00'), null);

// The lock runs jobs in order, even when one fails.
const order: number[] = [];
await Promise.allSettled([1, 2, 3].map(n => withLock('k', async () => { await new Promise(r => setTimeout(r, 10 - n * 3)); order.push(n); if (n === 2) throw new Error('x'); })));
assert.deepEqual(order, [1, 2, 3]);
console.log('Store checks passed');
