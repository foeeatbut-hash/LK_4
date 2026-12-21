/**
 * Компонентная проверка перезапуска обновлённой программы в ModuleHost
 * (verification/manifests/modules.json -> modules-restart-ui / action modules.restart).
 *
 * Проверяет, что при выходе новой версии программы текущий iframe и введённые
 * в нём данные сохраняются до явного нажатия кнопки «Вышла версия ... — Перезапустить»,
 * а после нажатия открывается новая версия.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { findChrome } from './chromePath';

const base = process.env.FLUX_UI_URL || 'http://127.0.0.1:5198';
const shotsDir = process.env.FLUX_RESTART_SHOTS || path.join(os.tmpdir(), 'lkin-modules-restart-shots');

async function run() {
  fs.mkdirSync(shotsDir, { recursive: true });
  const browser = await chromium.launch({ executablePath: findChrome(), args: ['--no-sandbox'] });
  try {
    for (const theme of ['light', 'dark'] as const) {
      const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
      await page.addInitScript((value) => { if (window === window.top) localStorage.setItem('theme', value); }, theme);
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));

      await page.route('**/modules-restart-fixture', (route) =>
        route.fulfill({
          contentType: 'text/html',
          body: `<!doctype html><html class="${theme === 'dark' ? 'dark' : ''}" data-glass="off"><head><script type="module">import RefreshRuntime from '/@react-refresh'; RefreshRuntime.injectIntoGlobalHook(window); window.$RefreshReg$ = () => {}; window.$RefreshSig$ = () => type => type; window.__vite_plugin_react_preamble_installed__ = true;</script></head><body><div id="root"></div><script type="module" src="/scripts/fixtures/modules-restart-ui.tsx"></script></body></html>`,
        }),
      );
      await page.route('**/api/**', (route) => route.fulfill({ json: { data: {} } }));

      await page.goto(`${base}/modules-restart-fixture`);
      const host = page.locator('[data-running-module="restart-demo"]');
      await host.waitFor();
      assert.equal(await host.getAttribute('data-running-version'), '1.0.0', `${theme}: стартовая версия 1.0.0`);

      const restartBtn = page.getByRole('button', { name: 'Вышла версия 1.1.0 — Перезапустить' });
      assert.equal(await restartBtn.count(), 0, `${theme}: до обновления кнопки перезапуска нет`);

      const iframeBefore = page.locator('iframe').first();
      await iframeBefore.waitFor();
      await iframeBefore.evaluate((el) => {
        (el as HTMLElement).dataset.instanceMark = 'v1-instance';
      });

      await page.getByRole('button', { name: 'Опубликовать 1.1.0' }).click();
      await restartBtn.waitFor({ state: 'visible' });

      assert.equal(await host.getAttribute('data-running-version'), '1.0.0', `${theme}: до нажатия версия остаётся 1.0.0`);
      const markAfterUpdate = await page.locator('iframe').first().evaluate((el) => (el as HTMLElement).dataset.instanceMark || '');
      assert.equal(markAfterUpdate, 'v1-instance', `${theme}: iframe не пересоздан до явного перезапуска`);
      await page.screenshot({ path: path.join(shotsDir, `modules-restart-before-${theme}.png`), animations: 'disabled' });

      await restartBtn.click();
      await page.waitForFunction(() => {
        const el = document.querySelector('[data-running-module="restart-demo"]');
        return el?.getAttribute('data-running-version') === '1.1.0';
      });
      assert.equal(await restartBtn.count(), 0, `${theme}: после перезапуска кнопка исчезла`);
      const markAfterRestart = await page.locator('iframe').first().evaluate((el) => (el as HTMLElement).dataset.instanceMark || '');
      assert.equal(markAfterRestart, '', `${theme}: после перезапуска открыт новый iframe`);
      await page.screenshot({ path: path.join(shotsDir, `modules-restart-after-${theme}.png`), animations: 'disabled' });

      assert.deepEqual(errors, [], `${theme}: не должно быть ошибок страницы`);
      console.log(`✓ ${theme}: обновление сохраняет iframe до нажатия, затем открывает 1.1.0`);
      await page.close();
    }
  } finally {
    await browser.close();
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
