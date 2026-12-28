/**
 * «Ошибки» в настоящем браузере: сбой, фриз и отказ у инженера, разбор у администратора.
 * База — одноразовая SQLite. Запуск: npx tsx scripts/test-errors-ui.ts   (браузер: FLUX_CHROME или /opt/pw-browsers)
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { TEST_PASSWORD } from '../server/testProfiles';
import { findChromeOrUndefined } from './chromePath';

const require = createRequire(import.meta.url);
let passed = 0;
const check = (label: string, ok: unknown, detail?: unknown) => { assert.ok(ok, `${label}${detail === undefined ? '' : `: ${JSON.stringify(detail)?.slice(0, 1200)}`}`); passed++; console.log(`✓ ${label}`); };

async function main() {
  const chrome = findChromeOrUndefined();
  if (!chrome) { console.log('FLUX_VERIFY_SKIP: браузер не найден (задайте FLUX_CHROME)'); return; }
  const { chromium } = require('playwright-core');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'lkin-errors-ui-'));
  const shots = process.env.SHOTS || directory;
  const allocator = net.createServer();
  await new Promise<void>((r) => allocator.listen(0, '127.0.0.1', r));
  const port = (allocator.address() as net.AddressInfo).port;
  await new Promise<void>((r) => allocator.close(() => r()));
  const base = `http://127.0.0.1:${port}`;
  const desk = path.join(directory, 'desk'); fs.mkdirSync(desk);
  const env: NodeJS.ProcessEnv = { ...process.env, PORT: String(port), FLUX_LISTEN_HOST: '127.0.0.1', DISABLE_HMR: 'true', LKIN_TEST_PROFILES: '1', LKIN_DB: 'sqlite', DATABASE_URL: '', LKIN_DATA_DIR: directory, LKIN_DESKTOP_DIR: desk, LKIN_PUBLIC_DESKTOP_DIR: desk };
  delete env.NODE_ENV;
  const child = spawn(process.execPath, ['--import', 'tsx', 'server.ts'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  for (const s of [child.stdout, child.stderr]) s.on('data', (d) => { output = (output + d).slice(-20_000); });
  let browser: any; let last: any;
  try {
    for (const until = Date.now() + 120_000; ;) {
      if (child.exitCode !== null) throw new Error(`Сервер завершился: ${output.slice(-1500)}`);
      try { if ((await fetch(`${base}/api/test-profiles`, { signal: AbortSignal.timeout(1000) })).ok) break; } catch { /* поднимается */ }
      if (Date.now() > until) throw new Error(`Сервер не поднялся: ${output.slice(-1500)}`);
      await new Promise((r) => setTimeout(r, 300));
    }
    browser = await chromium.launch({ executablePath: chrome, args: ['--no-sandbox'] });
    const enter = async (symbol: string) => {
      const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
      last = page;
      await page.goto(base, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('input', { timeout: 90_000 });
      const inputs = await page.$$('input');
      await inputs[0].fill(symbol); await inputs[1].fill(TEST_PASSWORD); await page.keyboard.press('Enter');
      await page.waitForSelector('[data-desk-item]', { timeout: 90_000 });
      return page;
    };
    const open = async (page: any, route: string) => { await page.evaluate((r: string) => { location.hash = `#${r}`; }, route); await page.locator('[data-win]').first().waitFor({ timeout: 60_000 }); };

    const [e, a] = [await enter('test.engineer'), await enter('test.admin')];
    last = e;
    await open(e, '/notes');
    await e.waitForTimeout(3000);
    await e.locator('[data-win] button').nth(1).click().catch(() => {});
    // Строкой: сборщик проверок переименовал бы функции, а их имена здесь и проверяются
    await e.evaluate('setTimeout(function brokenButton() { undefined.neverHere; }, 0); 0');
    await e.waitForTimeout(300);
    await e.waitForFunction(() => performance.now() > 10_000);
// Имя функции браузер называет только у настоящего файла страницы
    await e.route('**/proba.js', (r: any) => r.fulfill({ contentType: 'text/javascript', body: "setTimeout(function heavyWork() { const till = performance.now() + 2600; while (performance.now() < till); document.body.dataset.x = '1'; }, 50);" }));
    await e.addScriptTag({ url: '/proba.js' });
    await e.waitForTimeout(4000);
    await e.evaluate(() => fetch('/api/errors/groups').then(() => fetch('/api/users', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"name":"x","password":"tayna-ui"}' })));
    await e.mouse.move(720, 300); await e.mouse.move(720, 1); await e.waitForTimeout(700);
    await e.getByLabel('Сообщить о проблеме').click();
    await e.getByLabel(/Что случилось/).fill('Заметка не сохранилась с первого раза');
    await e.getByRole('button', { name: 'Отправить' }).click();
    await e.getByText('Сообщение у администратора').waitFor({ timeout: 15_000 });
    check('сообщение ушло', true);

    last = a;
    const seen = await a.evaluate(async () => { for (let i = 0; i < 40; i++) { const g = (await (await fetch('/api/errors/groups')).json()).groups || []; const k = new Set(g.map((x: any) => x.kind)); if (['bug', 'freeze', 'refusal', 'report'].every((x) => k.has(x))) return g; await new Promise((r) => setTimeout(r, 300)); } return (await (await fetch('/api/errors/groups')).json()).groups; });
    const find = (kind: string) => seen.filter((g: any) => g.kind === kind);
    check('ошибка, фриз, отказ и сообщение собраны', ['bug', 'freeze', 'refusal', 'report'].every((k) => find(k).length), seen.map((g: any) => [g.kind, g.section, g.title]));
    check('ошибка легла в раздел программы, где работали', find('bug').some((g: any) => g.section === 'notes' && /neverHere/.test(g.title)), find('bug').map((g: any) => [g.section, g.title]));
    check('фриз измерен', find('freeze').some((g: any) => g.maxMs >= 2500 && g.maxMs < 6000), find('freeze'));
    const freeze = await a.evaluate(async (id: string) => { const r = await (await fetch(`/api/errors/groups/${id}`)).json(); return (await fetch(`/api/errors/logs/${r.cases[0].id}`)).json(); }, find('freeze')[0].id);
    check('у фриза названа виновная функция', JSON.stringify(freeze.log.details.slow).includes('heavyWork'), [freeze.log.details.slow, freeze.log.details.note, freeze.log.durationMs]);
    check('пароль из запроса не записан', !JSON.stringify(await a.evaluate(async () => (await (await fetch('/api/errors/logs?kind=refusal')).json()).logs.map((l: any) => l.id)).then((ids: string[]) => Promise.all(ids.map((id) => a.evaluate(async (x: string) => (await fetch(`/api/errors/logs/${x}`)).json(), id))))).includes('tayna-ui'));
    check('своих запросов окно «Ошибки» не записывает', !seen.some((g: any) => /api\/errors/.test(g.title)));

    await open(a, '/errors');
    const screen = a.locator('[data-errors]');
    await screen.getByText(/neverHere/).first().click();
    const card = a.locator('[data-error-card]');
    await card.locator('[data-error-entry]').waitFor();
    const text = await card.innerText();
    check('карточка объясняет сбой и показывает путь', /Ошибка в коде/.test(text) && /Шаги перед этим/.test(text) && /Тест Инженер/.test(text) && /brokenButton/.test(text), text);
    await a.screenshot({ path: path.join(shots, 'errors-1.png') });
    await card.getByRole('button', { name: 'Исправлена' }).click();
    await screen.locator('nav').getByText('Блокнот').click();
    await a.waitForTimeout(800);
    check('исправленная ушла из открытых своего раздела', !(await screen.getByText(/neverHere/).count()));
    await screen.getByRole('tab', { name: /Разобранные/ }).click();
    await screen.getByText(/neverHere/).first().waitFor();
    await screen.getByRole('tab', { name: 'Журнал' }).click();
    await screen.locator('nav').getByText('Все разделы').click();
    await screen.getByText(/Открыта программа/).first().click();
    await a.locator('[data-error-entry]').waitFor();
    await a.screenshot({ path: path.join(shots, 'errors-2.png') });
    check('в журнале видны и обычные действия', true);
    await screen.getByLabel('Что и сколько хранить').click();
    await a.getByRole('switch', { name: 'Записывать обычные действия' }).waitFor();
    await a.screenshot({ path: path.join(shots, 'errors-3.png') });
    await a.getByRole('button', { name: 'Отмена' }).click();
    await a.setViewportSize({ width: 700, height: 800 });
    await a.waitForTimeout(800);
    await a.screenshot({ path: path.join(shots, 'errors-4.png') });
    check('у узкого окна подробности закрываются кнопкой «К списку»', await screen.getByLabel('К списку').count());

    last = e;
    await e.evaluate(() => { location.hash = '#/errors'; }); await e.waitForTimeout(1500);
    check('инженеру программа не показана', !(await e.locator('[data-errors]').count()));
    console.log(`\n«Ошибки» в окне: ${passed} проверок`);
  } catch (error) {
    await last?.screenshot({ path: '/tmp/errors-fail.png' }).catch(() => {});
    throw error;
  } finally {
    await browser?.close();
    if (child.exitCode === null) { child.kill('SIGTERM'); await Promise.race([once(child, 'exit'), new Promise((r) => setTimeout(r, 5000))]); child.kill('SIGKILL'); }
    if (!process.env.SHOTS) fs.rmSync(directory, { recursive: true, force: true });
  }
}
main().catch((e) => { console.error('✗', e); process.exit(1); });
