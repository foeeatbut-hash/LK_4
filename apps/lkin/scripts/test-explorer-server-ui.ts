/**
 * Проводник на серверном хранилище в настоящем браузере: собранный сервер (dist/server.cjs)
 * на пустой папке данных, владелец создаётся по коду из owner-setup-code.txt.
 * Открыть Проводник → создать папку → загрузить файл → увидеть их после перезагрузки.
 * Запуск: npm run build && npx tsx scripts/test-explorer-server-ui.ts
 * Снимки — в SHOTS (по умолчанию ./verification-shots).
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { findChrome } from './chromePath';

const PORT = 3911;
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'lkin-ui-data-'));
const shots = process.env.SHOTS || path.join(process.cwd(), 'verification-shots');
fs.mkdirSync(shots, { recursive: true });
const server = spawn('node', ['dist/server.cjs'], { env: { ...process.env, LKIN_DATA_DIR: data, PORT: String(PORT) }, stdio: 'ignore' });
const base = `http://127.0.0.1:${PORT}`;

async function waitReady() {
  for (let i = 0; i < 120; i++) { try { if ((await fetch(`${base}/api/health`)).ok) return; } catch { /* ещё не поднялся */ } await new Promise((r) => setTimeout(r, 500)); }
  throw new Error('сервер не поднялся');
}

async function main() {
  await waitReady();
  const code = fs.readFileSync(path.join(data, 'owner-setup-code.txt'), 'utf8').trim();
  const browser = await chromium.launch({ executablePath: findChrome(), args: ['--no-sandbox'] });
  const page = await browser.newPage({ viewport: { width: 1400, height: 850 } });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('response', async (r) => { if (r.url().includes('/api/explorer/rpc') && process.env.DEBUG_RPC) console.log(r.status(), r.request().postData()?.slice(0, 120), (await r.text().catch(() => '')).slice(0, 200)); });
  const shot = (name: string) => page.screenshot({ path: path.join(shots, `${name}.png`) });
  try {
    await page.goto(base);
    await page.fill('#owner-setup-code', code);
    await page.fill('#owner-setup-login', 'owner');
    await page.fill('#owner-setup-password', 'Parol-12345-x');
    await page.fill('#owner-setup-repeat', 'Parol-12345-x');
    await page.getByRole('button', { name: 'Создать владельца' }).click();
    await page.waitForTimeout(2500);
    await shot('01-desktop');
    await page.mouse.click(220, 827); // значок «Проводник» на панели задач
    await page.waitForTimeout(2500);
    await shot('02-explorer-shared');
    const body = await page.textContent('body');
    assert.ok(/Общие/.test(body || ''), 'в Проводнике нет корня «Общие»');
    await page.getByText('Общие', { exact: true }).first().dblclick();
    await page.waitForTimeout(1500);
    await page.getByRole('button', { name: /Создать/ }).first().click();
    await page.getByText('Папку', { exact: true }).first().click();
    const name = page.getByLabel('Имя').first();
    await name.fill('Тестовая папка');
    await name.press('Enter');
    await page.waitForTimeout(1500);
    await shot('03-folder-created');
    assert.ok(await page.getByText('Тестовая папка').first().isVisible(), 'папка не видна после создания');
    // Загрузить файл прямым выбором в скрытом поле
    await page.getByText('Тестовая папка').first().dblclick();
    await page.waitForTimeout(1500);
    await shot('03b-inside-folder');
    await page.setInputFiles('[data-testid=explorer-upload]', { name: 'привет.txt', mimeType: 'text/plain', buffer: Buffer.from('Привет, LKIN') });
    await page.waitForTimeout(2000);
    await shot('04-file-uploaded');
    assert.ok(await page.getByText('привет.txt').first().isVisible(), 'файл не виден после загрузки');
    await page.reload();
    await page.waitForTimeout(3000);
    await shot('05-after-reload');
    const after = await page.textContent('body');
    assert.ok(/привет\.txt/.test(after || ''), 'файл пропал после перезагрузки');
    const real = errors.filter((e) => !/favicon|Failed to load resource: the server responded with a status of 40[14]/.test(e));
    console.log('ошибки консоли:', real.length ? real : 'нет');
    console.log('OK: папка и файл на месте после перезагрузки');
  } catch (e) { console.log('ошибки страницы:', errors.slice(0, 5)); await shot('99-failure').catch(() => {}); throw e; }
  finally { await browser.close(); }
}
main().then(() => { server.kill(); process.exit(0); }, (e) => { console.error(e); server.kill(); process.exit(1); });
