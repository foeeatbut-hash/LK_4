/**
 * Проверка очереди заявок LKIN на ширинах 1035, 1280 и 1440 px
 * в светлой и тёмной теме (п. 4.3).
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { findChromeOrUndefined } from './chromePath';

const base = process.env.FLUX_UI_URL || 'http://127.0.0.1:5198';
const shotsDir = process.env.FLUX_QUEUE_SHOTS || path.join(os.tmpdir(), 'lkin-queue-shots');

async function run() {
  const chrome = findChromeOrUndefined();
  if (!chrome) {
    console.log('FLUX_VERIFY_SKIP: браузер не найден');
    return;
  }
  fs.mkdirSync(shotsDir, { recursive: true });
  const browser = await chromium.launch({ executablePath: chrome, args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage({ viewport: { width: 1035, height: 800 } });
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('**/requests-queue-fixture', (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: `<!doctype html><html data-glass="off"><head><script type="module">import RefreshRuntime from '/@react-refresh'; RefreshRuntime.injectIntoGlobalHook(window); window.$RefreshReg$ = () => {}; window.$RefreshSig$ = () => type => type; window.__vite_plugin_react_preamble_installed__ = true;</script></head><body><div id="root"></div><script type="module" src="/scripts/fixtures/requests-queue-ui.tsx"></script></body></html>`,
      }),
    );

    await page.goto(`${base}/requests-queue-fixture`);
    await page.locator('[data-queue-col="engineer"]').first().waitFor();

    for (const width of [1035, 1280, 1440]) {
      await page.setViewportSize({ width, height: 800 });
      await page.waitForTimeout(150);

      const engMetrics = await page.$$eval('[data-queue-col="engineer"]', (els) =>
        els.map((el) => ({
          text: el.textContent?.trim() ?? '',
          clientW: el.clientWidth,
          scrollW: el.scrollWidth,
          title: el.getAttribute('title'),
        })),
      );
      assert.ok(engMetrics.length === 3, `${width}px: ожидались 3 строки`);
      for (const m of engMetrics) {
        assert.ok(m.clientW >= 150, `${width}px: узкая колонка инженера ${m.clientW}px (${m.text})`);
        assert.ok(m.scrollW <= m.clientW + 1, `${width}px: текст инженера обрезан: "${m.text}" (${m.scrollW} > ${m.clientW})`);
        assert.equal(m.title, m.text, `${width}px: title инженера должен совпадать с текстом`);
      }

      const overflow = await page.evaluate(() => {
        const scroller = document.querySelector('.\\@container') as HTMLElement | null;
        return scroller ? scroller.scrollWidth - scroller.clientWidth : -1;
      });
      assert.ok(overflow >= 0 && overflow <= 1, `${width}px: горизонтальное переполнение ${overflow}px`);

      const projectTitles = await page.$$eval('[data-queue-col="project"] [title]', (els) =>
        els.map((el) => el.getAttribute('title') || ''),
      );
      assert.ok(projectTitles.some((t) => t.includes('Северная долина')), `${width}px: у проекта должен быть полный title`);

      for (const dark of [false, true]) {
        await page.evaluate((d) => document.documentElement.classList.toggle('dark', d), dark);
        await page.waitForTimeout(100);
        await page.screenshot({
          path: path.join(shotsDir, `queue-${width}-${dark ? 'dark' : 'light'}.png`),
          animations: 'disabled',
        });
      }
      await page.evaluate(() => document.documentElement.classList.remove('dark'));
      console.log(`✓ ${width}px: инженер без обрезания (${engMetrics.map((m) => `${m.text}=${m.clientW}px`).join(', ')}), overflow=${overflow}px`);
    }

    assert.deepEqual(errors, [], 'не должно быть ошибок страницы');
    await page.close();
  } finally {
    await browser.close();
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
