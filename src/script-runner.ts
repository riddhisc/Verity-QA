// Plays steps in the live browser, with the same safety rules as a site test.
import { Crawler } from './crawler.ts';
import { PASSWORD, riskyStep, isCheck, type Step } from './steps.ts';
import type { Emit, Mode, Speed, StorageState } from './types.ts';

export interface ScriptRun { url: string; steps: Step[]; mode: Mode; speed: Speed; password?: string; storageState?: StorageState; publicOnly?: boolean }

export function scriptRunner(run: ScriptRun, emit: Emit) {
  const browser = new Crawler({
    url: run.url, mode: run.mode, speed: run.speed, storageState: run.storageState, viewport: 'desktop', testElements: false, publicOnly: run.publicOnly,
    maxPages: 1, maxDepth: 0, maxElements: 1, ignorePaths: [], ignoreSelectors: [], expectations: [], description: '', focusPages: [],
  }, emit);

  const execute = async (): Promise<{ result: 'passed' | 'failed' | 'incomplete' | 'stopped'; message: string }> => {
    let index = -1;
    try {
      if (!await browser.launch()) return { result: 'stopped', message: 'Stopped' };
      const page = browser.page;
      page.setDefaultTimeout(10000);
      await page.goto(run.url);
      for (const [i, step] of run.steps.entries()) {
        index = i;
        emit('step', { index, status: 'running' });
        if (riskyStep(step)) throw new Error('Verity-QA does not perform delete, pay, send or sign-out actions');
        const blocked = browser.blocked.length;
        const target = step.selector ? page.locator(step.selector) : undefined;
        if (target && !isCheck(step)) {
          await target.scrollIntoViewIfNeeded();
          const box = await target.boundingBox();
          await browser.gate();
          if (box) await browser.point(box);
        } else await browser.gate();
        browser.log(`Step ${i + 1}: ${step.action} ${step.label ?? step.value ?? ''}`);
        await browser.clearOverlay();
        const value = step.value === PASSWORD ? run.password : step.value;
        if (step.value === PASSWORD && !value) throw new Error('Enter the password to use for this script');
        switch (step.action) {
          case 'goto': await page.goto(value!); break;
          case 'click': await target!.click(); break;
          case 'fill': await target!.fill(value ?? ''); break;
          case 'select': await target!.selectOption(value!); break;
          case 'check': await target!.check(); break;
          case 'uncheck': await target!.uncheck(); break;
          case 'press': await target!.press(value!); break;
          case 'expectText': await target!.filter({ hasText: value! }).waitFor(); break;
          case 'expectVisible': await target!.waitFor({ state: 'visible' }); break;
          case 'expectUrl': await page.waitForURL(u => u.href.includes(value!)); break;
        }
        await browser.wait();
        const held = await page.evaluate(() => !!(window as any).__heldSubmit).catch(() => false);
        if (held || browser.blocked.length > blocked) {
          emit('step', { index, status: 'blocked' });
          return { result: 'incomplete', message: `Safe mode stopped data being sent at step ${i + 1}. Use Full mode on a test copy to run the whole script.` };
        }
        emit('step', { index, status: 'passed' });
      }
      return run.steps.some(isCheck)
        ? { result: 'passed', message: 'All steps and checks passed' }
        : { result: 'incomplete', message: 'All steps ran, but the script has no check, so it cannot prove the task worked. Add a check step.' };
    } catch (e) {
      if (browser.wasStopped) return { result: 'stopped', message: 'Stopped' };
      if (index >= 0) emit('step', { index, status: 'failed' });
      // The password must not appear in error text.
      let message = (e as Error).message.split('\n')[0];
      if (run.password) message = message.replaceAll(run.password, '••••');
      return { result: 'failed', message: index >= 0 ? `Step ${index + 1} failed: ${message}` : message };
    } finally { await browser.close(); }
  };
  return { browser, execute };
}
