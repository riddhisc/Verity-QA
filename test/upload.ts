// Styled checkboxes, file pickers and the sample file.
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Crawler } from '../src/crawler.ts';
import * as store from '../src/store.ts';
import type { Options } from '../src/types.ts';
import { BASE, demo } from './demo.ts';

const base: Options = { url: `${BASE}/upload`, maxPages: 1, maxDepth: 0, maxElements: 20, speed: 'fast', mode: 'dry', testElements: true, viewport: 'desktop',
  ignorePaths: [], ignoreSelectors: [], expectations: [] };
const run = async (over: Partial<Options>) => { const c = new Crawler({ ...base, ...over }, () => {}); await c.run(); return c; };
const find = (c: Crawler, kind: string, label: RegExp) => c.elements.find(e => e.kind === kind && label.test(e.label));

// Without a sample file: the checkboxes work through their labels, and file controls say what to do.
const without = await run({});
for (const name of [/Milk/, /Nuts/]) {
  const box = find(without, 'checkbox', name);
  assert.ok(box, `found checkbox ${name}`);
  assert.notEqual(box!.verdict, 'broken', `${name} is clickable through its label`);
}
const picker = without.elements.find(e => /Upload a photo/.test(e.label));
assert.equal(picker?.verdict, 'not-verified');
assert.match(picker!.detail, /sample file/);
const plain = without.elements.find(e => e.kind === 'file input');
assert.equal(plain?.verdict, 'not-verified');

// With a sample file: both the button and the plain field are used.
const dir = mkdtempSync(join(tmpdir(), 'vqa-sample-'));
const png = join(dir, 'sample.png');
writeFileSync(png, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64'));
const withFile = await run({ uploadFile: png });
const picked = withFile.elements.find(e => /Upload a photo/.test(e.label));
assert.ok(picked?.verdict === 'working', String(picked?.detail));
assert.match(picked!.detail, /sample file chosen|page content changed/);
const field = withFile.elements.find(e => e.kind === 'file input');
assert.ok(field?.verdict === 'working', String(field?.detail));

// Saving a sample file: type, size and content are checked.
const shot = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
await store.scope.run(dir, async () => {
  assert.equal(await store.sampleFile(), null);
  assert.equal((await store.saveSample('Photo.PNG', shot, 1000))?.name, 'sample.png');
  await assert.rejects(store.saveSample('x.exe', shot, 1000), /one of these file types/);
  await assert.rejects(store.saveSample('x.png', Buffer.from('not an image'), 1000), /real \.png/);
  await assert.rejects(store.saveSample('x.png', shot, 10), /too big/);
  await assert.rejects(store.saveSample('x.png', Buffer.alloc(0), 10), /empty/);
  assert.equal((await store.sampleFile())?.name, 'sample.png', 'a refused file leaves the old one alone');
  await store.deleteSample();
  assert.equal(await store.sampleFile(), null);
});
demo.kill();
console.log('Upload checks passed');
