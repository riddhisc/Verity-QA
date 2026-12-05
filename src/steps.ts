// The one format shared by recording, AI generation, running and export.
import { isRisky } from './safety.ts';

export const ACTIONS = ['goto', 'click', 'fill', 'select', 'check', 'uncheck', 'press', 'expectText', 'expectVisible', 'expectUrl'] as const;
export type Action = typeof ACTIONS[number];
export interface Step { action: Action; selector?: string; value?: string; label?: string }

export const PASSWORD = '{{PASSWORD}}';
const NEEDS_SELECTOR: Action[] = ['click', 'fill', 'select', 'check', 'uncheck', 'press', 'expectText', 'expectVisible'];
const NEEDS_VALUE: Action[] = ['goto', 'select', 'press', 'expectText', 'expectUrl'];

/** Checks steps from any source. Anything unexpected is rejected, not guessed at. */
export function validate(input: unknown, base: string): Step[] {
  if (!Array.isArray(input) || !input.length) throw new Error('There are no steps yet');
  if (input.length > 100) throw new Error('A script can have at most 100 steps');
  const origin = new URL(base).origin;
  return input.map((raw: any, i) => {
    const fail = (why: string) => new Error(`Step ${i + 1}: ${why}`);
    if (!ACTIONS.includes(raw?.action)) throw fail(`unknown action ${JSON.stringify(raw?.action)}`);
    const step: Step = { action: raw.action };
    for (const key of ['selector', 'value', 'label'] as const) if (raw[key] != null) step[key] = String(raw[key]).slice(0, 500);
    if (NEEDS_SELECTOR.includes(step.action) && !step.selector) throw fail('choose an element');
    if (NEEDS_VALUE.includes(step.action) && !step.value) throw fail('enter a value');
    if (step.action === 'goto') {
      const url = new URL(step.value!, base);
      if (url.origin !== origin) throw fail('scripts stay on the website you entered');
      step.value = url.href;
    }
    return step;
  });
}

export const isCheck = (s: Step) => s.action.startsWith('expect');
export const riskyStep = (s: Step) => ['click', 'press', 'check', 'uncheck', 'select'].includes(s.action) && isRisky(s.label, s.selector);

/** A standalone Playwright script. All text is quoted with JSON.stringify, so it stays data. */
export function toScript(url: string, steps: Step[]): string {
  const q = (v: unknown) => JSON.stringify(v ?? '');
  const lines = steps.map((s, i) => {
    const target = `page.locator(${q(s.selector)})`;
    const value = s.value === PASSWORD ? 'password' : q(s.value);
    const code: Record<Action, string> = {
      goto: `await page.goto(${value});`,
      click: `await ${target}.click();`,
      fill: `await ${target}.fill(${value});`,
      select: `await ${target}.selectOption(${value});`,
      check: `await ${target}.check();`,
      uncheck: `await ${target}.uncheck();`,
      press: `await ${target}.press(${value});`,
      expectText: `await ${target}.filter({ hasText: ${value} }).waitFor();`,
      expectVisible: `await ${target}.waitFor({ state: 'visible' });`,
      expectUrl: `await page.waitForURL((u) => u.href.includes(${value}));`,
    };
    return `  // ${i + 1}. ${s.action} ${(s.label ?? '').replace(/[^\p{L}\p{N} .,_-]/gu, ' ')}\n  ${code[s.action]}`;
  });
  const secret = steps.some(s => s.value === PASSWORD)
    ? `const password = process.env.SITETESTER_PASSWORD;\nif (!password) throw new Error('Set SITETESTER_PASSWORD first');\n` : '';
  return `// Made with SiteTester. This performs real actions: run it against a test copy.
// Needs: npm install playwright && npx playwright install chromium
import { chromium } from 'playwright';

${secret}const browser = await chromium.launch({ headless: process.env.HEADED !== '1' });
const page = await browser.newPage();
page.setDefaultTimeout(10000);
try {
  await page.goto(${q(url)});
${lines.join('\n')}
  console.log('PASSED');
} catch (error) {
  console.error('FAILED:', error.message);
  process.exitCode = 1;
} finally {
  await browser.close();
}
`;
}
