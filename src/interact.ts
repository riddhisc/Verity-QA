import type { ElementHandle } from 'playwright';
import { NAV_TIMEOUT, type Crawler } from './crawler.ts';
import type { PageResult, Verdict, Expectation } from './types.ts';
import { isRisky } from './safety.ts';

interface Found { kind: string; label: string; selector: string; stableKey: string; skip?: string }
interface Outcome { verdict: Verdict; detail: string; shot?: string }

async function open(c: Crawler, url: string) {
  // Leaving first makes sure hash routes are loaded afresh too.
  await c.page.goto('about:blank');
  await c.page.goto(url, { waitUntil: 'load', timeout: NAV_TIMEOUT });
  await c.page.waitForLoadState('networkidle', { timeout: 2000 }).catch(() => {});
}

/** Lists the controls on the current page. */
async function find(c: Crawler): Promise<Found[]> {
  const raw = await c.page.evaluate((ignore) => {
    const path = (el: Element) => {
      if (el.id && document.querySelectorAll('#' + CSS.escape(el.id)).length === 1) return '#' + CSS.escape(el.id);
      const parts: string[] = [];
      for (let n: Element | null = el; n && n !== document.documentElement; n = n.parentElement) {
        const same = Array.from(n.parentElement!.children).filter(s => s.tagName === n!.tagName);
        parts.unshift(`${n.tagName.toLowerCase()}:nth-of-type(${same.indexOf(n) + 1})`);
      }
      return 'html > ' + parts.join(' > ');
    };
    const ignored = (el: Element) => ignore.some(s => { try { return !!el.closest(s); } catch { return false; } });
    // A dropdown's own text is its list of options, so it is not a useful name.
    const text = (el: any) => ((el.tagName === 'SELECT' ? '' : el.innerText) || el.getAttribute('aria-label') || el.labels?.[0]?.innerText ||
      (['checkbox', 'radio'].includes(el.type) ? (el.closest('label')?.innerText || el.parentElement?.innerText || '') : '') ||
      (['button', 'submit', 'reset'].includes(el.type) ? el.value : '') || el.title || el.name || el.id || el.tagName.toLowerCase()).trim().slice(0, 60);
    // Icon-only buttons have no words, so also read class names, test ids, titles of things inside, and the icon an SVG <use> points to.
    // Layout class names such as Tailwind's "block" and "order-2" are not about orders or blocking anyone.
    const cls = (el: any) => (el.getAttribute('class') || '').replace(/\b(inline-block|block|order-\d+)\b/g, '');
    const extra = (el: any) => [cls(el), el.getAttribute('data-testid'), el.getAttribute('data-action'), el.getAttribute('data-cy'),
      ...Array.from(el.querySelectorAll('[title]')).map((c: any) => c.getAttribute('title')),
      ...Array.from(el.querySelectorAll('use')).map((u: any) => u.getAttribute('href') || u.getAttribute('xlink:href'))];
    const clues = (el: any) => [el.innerText, el.getAttribute('aria-label'), el.title, el.name, el.id,
      ['button', 'submit'].includes(el.type) ? el.value : '', el.getAttribute('href'), el.getAttribute('formaction'), ...extra(el)];
    const visible = (el: Element) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
    // A name for the control that does not change when the page around it changes. null means "nothing stable found".
    const stable = (el: any): string | null => {
      if (el.id) return 'id:' + el.id;
      for (const attr of ['data-testid', 'name']) if (el.getAttribute(attr)) return `${attr === 'name' ? 'name' : 'testid'}:${el.getAttribute(attr)}`;
      const words = String(el.getAttribute('aria-label') || el.labels?.[0]?.innerText || (el.tagName === 'SELECT' ? '' : el.innerText) || el.title || '').trim().slice(0, 60);
      return words ? `role:${el.getAttribute('role') || el.tagName.toLowerCase() + (el.type ? '[' + el.type + ']' : '')}|${words}` : null;
    };
    const out: any[] = [];
    for (const form of Array.from(document.forms)) {
      if (!visible(form)) continue;
      const submits = Array.from(form.querySelectorAll('button:not([type]), button[type=submit], input[type=submit], input[type=image]'));
      out.push({ kind: 'form', selector: path(form), label: (form.getAttribute('aria-label') || form.name || form.id || submits.map(text)[0] || 'form').slice(0, 60),
        stable: stable(form), clues: [form.getAttribute('action'), form.id, form.getAttribute('name'), ...submits.flatMap(clues)], ignored: ignored(form) });
    }
    const query = 'button, input:not([type=hidden]), select, textarea, summary, [role=button], [role=tab], [role=checkbox], [role=switch], [onclick], a[href="#"], a[href^="javascript:"], a:not([href])';
    for (const el of Array.from(document.querySelectorAll<any>(query))) {
      // Fields and submit buttons inside a form are tested together as that form.
      const submit = el.matches('button:not([type]), button[type=submit], input, select, textarea');
      if ((el.form && submit) || !visible(el)) continue;
      const kind = el.getAttribute('role') === 'tab' ? 'tab' : el.tagName === 'SELECT' ? 'dropdown'
        : ['checkbox', 'radio'].includes(el.type) ? el.type : el.type === 'file' ? 'file input'
        : el.matches('textarea, input:not([type=button]):not([type=submit]):not([type=reset]):not([type=image])') ? 'input'
        : el.tagName === 'A' ? 'link' : 'button';
      out.push({ kind, selector: path(el), label: text(el), stable: stable(el), clues: clues(el), ignored: ignored(el), disabled: el.disabled || el.readOnly });
    }
    return out;
  }, c.opts.ignoreSelectors);
  return raw.map((e: any) => ({
    kind: e.kind, label: e.label, selector: e.selector, stableKey: e.stable ?? e.selector,
    skip: e.ignored ? 'Matches an ignore rule'
      : isRisky(...e.clues) ? 'Looks destructive or account-changing'
      : e.disabled ? 'Disabled or read-only'
      : undefined,
  }));
}

/** A short fingerprint of everything a user could see change. It is made inside the page, so big pages are not copied out twice per control. */
const snapshot = (c: Crawler) => c.page.evaluate(() => {
  const text = location.href + document.documentElement.outerHTML +
    Array.from(document.querySelectorAll<any>('input, select, textarea')).map(e => `${e.value}:${e.checked}`).join('|') + `${scrollX},${scrollY}`;
  let hash = 0x811c9dc5; // FNV-1a: fast, and good enough to tell "changed" from "not changed"
  for (let i = 0; i < text.length; i++) { hash ^= text.charCodeAt(i); hash = Math.imul(hash, 0x01000193); }
  return `${text.length}:${hash >>> 0}`;
});

/** Runs one action and judges what the page did in response. */
async function observe(c: Crawler, action: () => Promise<unknown>, rejectionExpected = false, who?: { during: 'control' | 'expectation'; control: string }): Promise<Outcome> {
  await c.clearOverlay();
  const first = await snapshot(c);
  await c.page.waitForTimeout(250);
  const before = await snapshot(c);
  const restless = first !== before; // the page changes by itself, so changes prove nothing
  const url = c.page.url();
  const blocked = c.blocked.length;
  const watch = c.watch = { errors: [] as string[], failed: [] as string[], statuses: [] as number[], requests: 0, dialogs: 0, chooser: false };
  c.active = who;
  try {
    await action();
    await c.page.waitForTimeout(400);
    await c.page.waitForLoadState('networkidle', { timeout: 3000 }).catch(() => {});
  } finally { c.watch = undefined; c.active = undefined; }

  // Forms inside frames count too.
  const flags = await Promise.all(c.page.frames().map(f => f.evaluate(() => {
    const w = window as any, h = w.__heldSubmit; w.__heldSubmit = false; return !!h;
  }).catch(() => false)));
  const held = flags.some(Boolean);
  if (held) return { verdict: 'not-verified', detail: 'Dry run stopped a form submission' };

  if (c.blocked.length > blocked) {
    return { verdict: 'not-verified', detail: `Dry run blocked ${c.blocked.slice(blocked).join(', ')}` };
  }
  if (watch.chooser && !c.opts.uploadFile) {
    return { verdict: 'not-verified', detail: 'This opens a file picker. Add a sample file under More options, then test again.' };
  }
  const rejected = rejectionExpected && watch.statuses.length > 0 && watch.statuses.every(s => s >= 400 && s < 500);
  if (!rejected && (watch.errors.length || watch.failed.length)) {
    return { verdict: 'broken', detail: [...watch.errors, ...watch.failed].join('; '), shot: await c.screenshot() };
  }
  if (rejected) return { verdict: 'working', detail: 'The server rejected the bad input' };
  const effects: string[] = [];
  if (c.page.url() !== url) effects.push(`address changed to ${c.page.url()}`);
  else if (!restless && await snapshot(c).catch(() => '') !== before) effects.push('page content changed');
  if (watch.requests) effects.push(`${watch.requests} network request(s)`);
  if (watch.dialogs) effects.push('dialog shown');
  if (watch.chooser) effects.push('sample file chosen');
  return effects.length ? { verdict: 'working', detail: effects.join(', ') }
    : { verdict: 'no-effect', detail: restless ? 'The page changes on its own; check by hand' : 'Nothing visibly happened; check by hand' };
}

/** Turns a browser error into a sentence a person can act on. */
function explain(e: unknown): { text: string; hidden: boolean } {
  const m = String((e as Error).message ?? e);
  const covering = /<([^>]{1,80})>[^\n]*intercepts pointer events/.exec(m);
  if (covering) return { text: `Another element is covering it, so a visitor could not click it (${covering[1].split(' ')[0]} on top)`, hidden: false };
  if (/not visible|outside of the viewport|not stable/.test(m)) return { text: 'It is hidden or off screen, so a visitor could not use it', hidden: true };
  if (/not enabled|disabled/.test(m)) return { text: 'It is disabled', hidden: true };
  return { text: m.split('\n')[0], hidden: false };
}

/** Clicks like a visitor: if the box itself is hidden (a styled checkbox), the label next to it is what people click. */
async function clickAsVisitor(target: ElementHandle) {
  try { await target.click({ timeout: 2000 }); }
  catch (e) {
    const label = (await target.evaluateHandle((el: any) => el.labels?.[0] ?? el.closest('label') ?? null)).asElement();
    if (!label) throw e;
    await label.click({ timeout: 3000 });
  }
}

async function pointAt(c: Crawler, handle: ElementHandle, what: string) {
  await handle.scrollIntoViewIfNeeded({ timeout: 1500 }).catch(() => {});
  const box = await handle.boundingBox().catch(() => null);
  await c.gate();
  c.log(what);
  if (box) await c.point(box);
}

type Case = 'empty' | 'invalid' | 'valid';

/** Types dummy data into a form and returns a description of what was entered. */
async function fill(form: ElementHandle, kind: Case, sample?: string): Promise<string[]> {
  const entered: string[] = [];
  for (const field of await form.$$('input, select, textarea')) {
    const info = await field.evaluate((e: any) => ({ tag: e.tagName, type: e.type as string, name: e.name || e.id || e.type,
      off: e.disabled || e.readOnly || !e.getClientRects().length }));
    if (info.type === 'file' && sample && kind !== 'empty') {
      await field.setInputFiles(sample, { timeout: 2000 }).then(() => entered.push(`${info.name} = the sample file`)).catch(() => {});
      continue;
    }
    if (info.type === 'file') continue; // handled above when there is a sample file
    if (info.off || ['hidden', 'submit', 'button', 'reset', 'image', 'range', 'color'].includes(info.type)) continue;
    if (info.type === 'checkbox' || info.type === 'radio') {
      await field.setChecked(info.type === 'radio' ? true : kind !== 'empty', { timeout: 2000 }).catch(() => {});
      continue;
    }
    if (info.tag === 'SELECT') {
      const value = await field.evaluate((e: any, empty) => {
        const options = Array.from(e.options as HTMLOptionsCollection).filter(o => !o.disabled);
        return (empty ? options.find(o => !o.value) : options.reverse().find(o => o.value))?.value ?? null;
      }, kind === 'empty');
      if (value !== null) await field.selectOption(value, { timeout: 2000 });
      continue;
    }
    const valid: Record<string, string> = { email: 'test@example.com', number: '1', tel: '0000000000', url: 'https://example.com',
      date: '2026-01-15', time: '10:30', 'datetime-local': '2026-01-15T10:30', month: '2026-01', week: '2026-W03', password: 'Test-Passw0rd!' };
    const invalid: Record<string, string> = { email: 'not-an-email', url: 'not a url', password: 'a', tel: 'abc', text: `<>"' test`, textarea: `<>"' test` };
    const value = kind === 'empty' ? '' : (kind === 'invalid' ? invalid[info.type] : undefined) ?? valid[info.type] ?? 'Test input';
    await field.fill(value, { timeout: 2000 }).catch(() => {});
    entered.push(`${info.name} = ${JSON.stringify(value)}`);
  }
  return entered;
}

async function testForm(c: Crawler, r: PageResult, f: Found) {
  for (const kind of ['empty', 'invalid', 'valid'] as Case[]) {
    const label = `${f.label} (${kind} input)`;
    const base = { pageId: r.id, url: r.url, kind: 'form', label, selector: f.selector, stableKey: `${f.stableKey} (${kind})` };
    const steps = [`Open ${r.url}`];
    try {
      await open(c, r.url);
      const form = await c.page.$(f.selector);
      if (!form) { c.addElement({ ...base, steps, verdict: 'skipped', detail: 'Not found after reloading the page' }); continue; }
      await pointAt(c, form, `Filling form '${f.label}' with ${kind} input`);
      await c.clearOverlay();
      steps.push(...(await fill(form, kind, c.opts.uploadFile)).map(v => `Enter ${v}`));
      const accepted = await form.evaluate((e: any) => e.noValidate || e.checkValidity());
      if (c.opts.mode === 'dry') {
        c.addElement({ ...base, steps, verdict: 'not-verified',
          detail: `Not submitted (dry run). Browser validation would ${accepted ? 'allow' : 'block'} this input` });
        continue;
      }
      steps.push('Submit the form');
      if (!accepted) {
        c.addElement({ ...base, steps, verdict: kind === 'valid' ? 'not-verified' : 'working',
          detail: kind === 'valid' ? 'The dummy data did not satisfy this form; test it by hand' : 'Browser validation blocked the bad input' });
        continue;
      }
      const result = await observe(c, async () => {
        const button = await form.$('button:not([type]), button[type=submit], input[type=submit], input[type=image]');
        if (button) await button.click({ timeout: 3000 });
        else await form.evaluate((e: any) => e.requestSubmit());
      }, kind !== 'valid', { during: 'control', control: `form '${f.label}'` });
      c.addElement({ ...base, steps, ...result });
    } catch (e) {
      if (c.wasStopped) throw e;
      c.addElement({ ...base, steps, verdict: 'broken', detail: (e as Error).message.split('\n')[0], shot: await c.screenshot() });
    }
  }
}

export async function testElements(c: Crawler, r: PageResult) {
  await open(c, r.url);
  const found = await find(c);
  const limit = c.elementLimit(r);
  if (found.length > limit) c.log(`${found.length} controls found; testing the first ${limit}`);
  for (const [index, f] of found.entries()) {
    if (c.wasStopped) throw new Error('stopped');
    const base = { pageId: r.id, url: r.url, kind: f.kind, label: f.label, selector: f.selector, stableKey: f.stableKey };
    const steps = [`Open ${r.url}`];
    if (f.skip) { c.addElement({ ...base, steps, verdict: 'skipped', detail: f.skip }); continue; }
    if (index >= limit) { c.addElement({ ...base, steps, verdict: 'skipped', detail: 'Over the per-page limit' }); continue; }
    if (f.kind === 'form') { await testForm(c, r, f); continue; }
    if (f.kind === 'file input' && !c.opts.uploadFile) {
      c.addElement({ ...base, steps, verdict: 'not-verified', detail: 'This asks for a file. Add a sample file under More options, then test again.' });
      continue;
    }
    try {
      await open(c, r.url);
      const target = await c.page.$(f.selector);
      if (!target) { c.addElement({ ...base, steps, verdict: 'skipped', detail: 'Not found after reloading the page' }); continue; }
      await pointAt(c, target, `Trying ${f.kind} '${f.label}' on ${new URL(r.url).pathname}`);
      steps.push(`Use the ${f.kind} '${f.label}' (${f.selector})`);
      const result = await observe(c, async () => {
        if (f.kind === 'dropdown') {
          const value = await target.evaluate((e: any) => (Array.from(e.options) as any[]).find((o, i) => i !== e.selectedIndex && !o.disabled)?.value ?? null);
          if (value !== null) await target.selectOption(value, { timeout: 3000 });
        } else if (f.kind === 'file input') await target.setInputFiles(c.opts.uploadFile!, { timeout: 3000 });
        else if (f.kind === 'checkbox' || f.kind === 'radio') await clickAsVisitor(target);
        else if (f.kind === 'input') await target.fill(await target.evaluate((e: any) => e.type === 'number' ? '1' : e.type === 'date' ? '2026-01-15' : 'test'), { timeout: 3000 });
        else await target.click({ timeout: 3000 });
      }, false, { during: 'control', control: `${f.kind} '${f.label}'` });
      c.addElement({ ...base, steps, ...result });
      // A button may have revealed a new page.
      if (c.page.url().startsWith(c.origin)) await c.discover(r);
    } catch (e) {
      if (c.wasStopped) throw e;
      const why = explain(e);
      c.addElement(why.hidden
        ? { ...base, steps, verdict: 'not-verified', detail: `${why.text}. It was not tested.` }
        : { ...base, steps, verdict: 'broken', detail: `Could not use it: ${why.text}`, shot: await c.screenshot() });
    }
  }
}

/** "/shop/" and "/shop" are the same page. */
export const samePath = (a: string, b: string) => trimSlash(a) === trimSlash(b);
const trimSlash = (p: string) => p.replace(/\/+(?=$|[?#])/, '') || '/';

/** After the crawl: any expectation for a page that was never tested is reported as not verified, not silently dropped. */
export function reportUnmatchedExpectations(c: Crawler) {
  const visited = c.results.filter(r => ['passed', 'warning', 'failed'].includes(r.status)).map(r => { const u = new URL(r.url); return u.pathname + u.search + u.hash; });
  for (const rule of c.opts.expectations as Expectation[]) {
    if (visited.some(v => samePath(v, rule.path))) continue;
    const label = `click ${rule.click}, expect ${JSON.stringify(rule.expect)}`;
    const url = new URL(rule.path, c.opts.url).href;
    c.addElement({ pageId: c.results[0]?.id ?? 0, url, kind: 'expectation', label, selector: rule.click, stableKey: label, verdict: 'not-verified',
      detail: 'This page was not tested, so the expectation did not run', steps: [`Open ${url}`, `Click ${rule.click}`] });
  }
}

const numberIn = async (c: Crawler, selector: string) =>
  Number((await c.page.textContent(selector, { timeout: 3000 }))?.match(/-?\d+(\.\d+)?/)?.[0] ?? NaN);

/** Checks the user's own "after clicking X, expect Y" rules. */
export async function testExpectations(c: Crawler, r: PageResult) {
  const here = new URL(r.url);
  const rules = c.opts.expectations.filter((x: Expectation) => samePath(x.path, here.pathname + here.search + here.hash));
  for (const rule of rules) {
    const want = rule.expect;
    const label = `click ${rule.click}, expect ${JSON.stringify(want)}`;
    const base = { pageId: r.id, url: r.url, kind: 'expectation', label, selector: rule.click, stableKey: label };
    const steps = [`Open ${r.url}`, `Click ${rule.click}`, `Expect ${JSON.stringify(want)}`];
    try {
      await open(c, r.url);
      const target = await c.page.waitForSelector(rule.click, { timeout: 3000 });
      const clues = await target.evaluate((e: any) => [e.innerText, e.value, e.getAttribute('aria-label'), e.id, e.name, e.getAttribute('href'),
        e.form?.getAttribute('action'), (e.getAttribute('class') || '').replace(/\b(inline-block|block|order-\d+)\b/g, ''), e.getAttribute('data-testid'), e.getAttribute('data-action'), e.getAttribute('data-cy'),
        ...Array.from(e.querySelectorAll('[title]')).map((c: any) => c.getAttribute('title')),
        ...Array.from(e.querySelectorAll('use')).map((u: any) => u.getAttribute('href') || u.getAttribute('xlink:href'))]);
      if (isRisky(...clues)) { c.addElement({ ...base, steps, verdict: 'skipped', detail: 'Looks destructive or account-changing' }); continue; }
      const before = want.increases ? await numberIn(c, want.selector!) : 0;
      await pointAt(c, target, `Checking expectation on ${here.pathname}`);
      const result = await observe(c, () => target.click({ timeout: 3000 }), false, { during: 'expectation', control: `click ${rule.click}` });
      let detail = '';
      if (result.verdict !== 'not-verified') {
        await c.page.waitForTimeout(500);
        if (want.urlContains && !c.page.url().includes(want.urlContains)) detail = `Address is ${c.page.url()}`;
        if (want.selector) {
          const shown = await c.page.isVisible(want.selector);
          if (want.visible !== undefined && shown !== want.visible) detail = `${want.selector} is ${shown ? 'visible' : 'not visible'}`;
          if (want.textContains !== undefined) {
            const text = await c.page.textContent(want.selector, { timeout: 3000 });
            if (!text?.includes(want.textContains)) detail = `Text is ${JSON.stringify(text)}`;
          }
          if (want.increases) {
            const after = await numberIn(c, want.selector);
            if (!(after > before)) detail = `Number went from ${before} to ${after}`;
          }
        }
      }
      if (result.verdict === 'not-verified' || result.verdict === 'broken') c.addElement({ ...base, steps, ...result });
      else if (detail) c.addElement({ ...base, steps, verdict: 'broken', detail, shot: await c.screenshot() });
      else c.addElement({ ...base, steps, verdict: 'working', detail: 'Expectation met' });
    } catch (e) {
      if (c.wasStopped) throw e;
      c.addElement({ ...base, steps, verdict: 'broken', detail: (e as Error).message.split('\n')[0], shot: await c.screenshot() });
    }
  }
}
