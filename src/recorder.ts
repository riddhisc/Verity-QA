// Records what someone does in a visible browser window as editable steps.
import type { Browser, Page } from 'playwright';
import type { StorageState } from './types.ts';
import { PASSWORD, type Step } from './steps.ts';
import { HELPERS } from './inpage.ts';
import { launch as launchBrowser } from './browser.ts';

const LISTEN = `
(() => {
  ${HELPERS}
  if (window.top !== window) return;
  const send = step => window.__sitetesterStep(step);
  const describe = el => ({ selector: window.__st.selector(el), label: window.__st.label(el) });
  const typed = el => el.matches('textarea, input:not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit]):not([type=reset]):not([type=image]):not([type=file])');
  addEventListener('click', e => {
    if (!e.isTrusted || !(e.target instanceof Element)) return;
    // A click made by pressing Enter has no pointer position; the key press is recorded instead.
    if (e.detail === 0 && document.activeElement && typed(document.activeElement)) return;
    const el = e.target.closest('button, a, input, select, textarea, label, summary, [role=button], [role=tab], [onclick]') || e.target;
    if (el.tagName === 'LABEL' || el.tagName === 'SELECT' || typed(el) || ['checkbox', 'radio', 'file'].includes(el.type)) return;
    send({ action: 'click', ...describe(el) });
  }, true);
  // Never record what is typed into passwords, card details, one-time codes, or fields named like secrets.
  const secret = el => {
    const auto = String(el.getAttribute('autocomplete') || '').toLowerCase();
    return el.type === 'password' || auto.startsWith('cc-') || ['one-time-code', 'new-password', 'current-password'].includes(auto)
      || /card|cvv|cvc|ssn|otp|token|secret/i.test(String(el.getAttribute('name') || '') + ' ' + String(el.id || ''));
  };
  addEventListener('input', e => {
    const el = e.target;
    if (e.isTrusted && typed(el)) send({ action: 'fill', ...describe(el), value: secret(el) ? '${PASSWORD}' : el.value });
  }, true);
  addEventListener('change', e => {
    const el = e.target;
    if (!e.isTrusted) return;
    if (el.tagName === 'SELECT') send({ action: 'select', ...describe(el), value: el.value });
    if (el.type === 'checkbox' || el.type === 'radio') send({ action: el.checked ? 'check' : 'uncheck', ...describe(el) });
  }, true);
  addEventListener('keydown', e => {
    if (e.isTrusted && e.key === 'Enter' && e.target.tagName === 'INPUT') send({ action: 'press', ...describe(e.target), value: 'Enter' });
  }, true);
})();
`;

export class Recorder {
  steps: Step[] = [];
  page!: Page;
  private browser!: Browser;

  constructor(private onChange: (steps: Step[]) => void, private onClosed: () => void) {}

  async start(url: string, storageState?: StorageState) {
    this.browser = await launchBrowser({ headless: process.env.SITETESTER_HEADLESS_LOGIN === '1' });
    try {
      const context = await this.browser.newContext({ storageState });
      await context.exposeBinding('__sitetesterStep', (_source, step: Step) => this.add(step));
      await context.addInitScript(LISTEN);
      this.page = await context.newPage();
      this.page.on('close', () => this.onClosed());
      this.browser.on('disconnected', () => this.onClosed());
      await this.page.goto(url);
    } catch (e) {
      await this.browser.close();
      throw e;
    }
  }

  private add(step: Step) {
    const last = this.steps.at(-1);
    // Typing arrives one letter at a time; keep only the latest text for a field.
    if (step.action === 'fill' && last?.action === 'fill' && last.selector === step.selector) this.steps[this.steps.length - 1] = step;
    else if (this.steps.length < 100) this.steps.push(step);
    this.onChange(this.steps);
  }

  async stop(): Promise<Step[]> {
    await this.browser.close().catch(() => {});
    return this.steps;
  }
}
