// The design tokens in docs/design-tokens.json must match the :root block in public/style.css.
import { readFileSync } from 'node:fs';
import { strict as assert } from 'node:assert';

const css = readFileSync(new URL('../public/style.css', import.meta.url), 'utf8');
const root = css.slice(css.indexOf(':root {'), css.indexOf('}', css.indexOf(':root {')));
const inCss = new Map([...root.matchAll(/--([\w-]+):\s*([^;]+);/g)].map(m => [m[1], m[2].trim()]));
const tokens = JSON.parse(readFileSync(new URL('../docs/design-tokens.json', import.meta.url), 'utf8')).color as Record<string, { value: string }>;

for (const [name, { value }] of Object.entries(tokens)) {
  assert.equal(inCss.get(name)?.toLowerCase(), value.toLowerCase(), `--${name} differs between style.css and design-tokens.json`);
}
for (const name of inCss.keys()) assert.ok(name in tokens, `--${name} is in style.css but missing from design-tokens.json`);
console.log('Design token checks passed');
