/**
 * Проводник на сервере целиком, в настоящем браузере: собранный сервер на пустой папке данных.
 * Проект → папка с подпапками → перетаскивание двух файлов → предпросмотр картинки и PDF →
 * скачивание папки zip → корзина, восстановление, Ctrl+Z → второе окно видит новый файл без перезагрузки.
 * Запуск: npm run build && npx tsx scripts/test-explorer-full-ui.ts
 * Снимки — в SHOTS, журнал сервера — в LOGS.
 */
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium, type Page } from 'playwright-core';
import { findChrome } from './chromePath';

const PORT = 3931;
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'lkin-full-data-'));
const shots = process.env.SHOTS || path.join(process.cwd(), 'verification-shots');
const logs = process.env.LOGS || shots;
fs.mkdirSync(shots, { recursive: true }); fs.mkdirSync(logs, { recursive: true });
const serverLog = fs.openSync(path.join(logs, 'explorer-full-server.log'), 'w');
const server = spawn('node', ['dist/server.cjs'], { env: { ...process.env, LKIN_DATA_DIR: data, PORT: String(PORT) }, stdio: ['ignore', serverLog, serverLog] });
const base = `http://127.0.0.1:${PORT}`;
const PASS = 'Parol-12345-x';

// Минимальный PNG 1×1 и PDF с одной страницей — настоящие файлы, а не заглушки
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 100]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj\n4 0 obj<</Length 44>>stream\nBT /F1 18 Tf 20 40 Td (LKIN test) Tj ET\nendstream endobj\n5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj\ntrailer<</Root 1 0 R/Size 6>>\n%%EOF\n');

async function waitReady() {
  for (let i = 0; i < 120; i++) { try { if ((await fetch(`${base}/api/health`)).ok) return; } catch { /* ещё не поднялся */ } await new Promise((r) => setTimeout(r, 500)); }
  throw new Error('сервер не поднялся');
}

/** Перетаскивание файлов с компьютера: событие drop с настоящими File в DataTransfer */
async function dropFiles(page: Page, selector: string, files: Array<{ name: string; type: string; base64: string }>) {
  await page.evaluate(({ selector, files }) => {
    const all = document.querySelectorAll(selector);
    const target = all[all.length - 1]!; // верхнее окно Проводника — последнее в разметке
    const dt = new DataTransfer();
    for (const f of files) {
      const bytes = Uint8Array.from(atob(f.base64), (c) => c.charCodeAt(0));
      dt.items.add(new File([bytes], f.name, { type: f.type, lastModified: 1700000000000 }));
    }
    for (const type of ['dragenter', 'dragover', 'drop']) target.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt }));
  }, { selector, files });
}

/** Окно Проводника открывается значком на панели задач, дальше адрес меняется ссылкой окна */
async function openExplorer(page: Page, rootId: string, relativePath: string) {
  await page.mouse.click(220, 877);
  await page.waitForTimeout(1500);
  await page.evaluate(({ rootId, relativePath }) => { window.location.hash = `#/explorer?root=${rootId}&path=${encodeURIComponent(relativePath)}`; }, { rootId, relativePath });
  await page.waitForTimeout(2500);
}

/** Строка списка файлов (а не такая же подпись в полосе загрузки) */
const row = (page: Page, name: string) => page.locator('[role="row"]', { hasText: name }).first();

async function main() {
  await waitReady();
  const code = fs.readFileSync(path.join(data, 'owner-setup-code.txt'), 'utf8').trim();
  const browser = await chromium.launch({ executablePath: findChrome(), args: ['--no-sandbox'] });
  const context = await browser.newContext({ viewport: { width: 1500, height: 900 }, acceptDownloads: true });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  // Родные окна подтверждения (удаление в корзину) принимаются: так же ответил бы человек
  page.on('dialog', (d) => { void d.accept(); });
  page.on('response', (r) => { if (r.url().includes('/api/explorer/zip/')) console.log('zip-ответ:', r.status(), r.headers()['content-disposition'], r.headers()['content-type']); });
  const shot = (name: string, p: Page = page) => p.screenshot({ path: path.join(shots, `${name}.png`) });
  try {
    await page.goto(base);
    await page.fill('#owner-setup-code', code);
    await page.fill('#owner-setup-login', 'owner');
    await page.fill('#owner-setup-password', PASS);
    await page.fill('#owner-setup-repeat', PASS);
    await page.getByRole('button', { name: 'Создать владельца' }).click();
    await page.waitForTimeout(2500);

    console.log('── проект и его папка');
    await page.goto(`${base}/#/projects`);
    await page.waitForTimeout(2500);
    await shot('01-projects');
    await page.getByRole('button', { name: /Создать проект/ }).first().click();
    await page.waitForTimeout(500);
    const fields = page.locator('#project-create-form input');
    await fields.nth(0).fill('Насосная станция');
    await shot('02-project-form');
    const names = await fields.evaluateAll((els) => els.map((e) => `${(e as HTMLInputElement).name}|${(e as HTMLInputElement).placeholder}|${(e as HTMLInputElement).getAttribute('aria-label')}`));
    console.log('поля формы:', names.join(' ; '));
    await page.getByRole('button', { name: 'Создать', exact: true }).click();
    await page.waitForTimeout(2000);
    await shot('03-project-created');
    await page.getByRole('button', { name: 'Потом' }).click().catch(() => {});
    await page.waitForTimeout(500);
    const projects = await (await page.request.get(`${base}/api/projects`)).json() as any;
    const project = projects.projects.find((p: any) => p.name === 'Насосная станция');
    assert.ok(project, 'проект не создался');
    // Запросы идут из страницы: защита сессии (CSRF) подставляется её собственным слоем fetch
    const rpc = (body: unknown) => page.evaluate(async (b) => (await fetch('/api/explorer/rpc', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) })).json(), body) as Promise<any>;
    const top = await rpc({ action: 'list', ref: { rootId: 'srv-projects', relativePath: '' } });
    const folderName = top.data.entries.find((e: any) => e.name === 'Насосная станция')?.name;
    assert.ok(top.ok && folderName, JSON.stringify(top));
    const inside = await rpc({ action: 'list', ref: { rootId: 'srv-projects', relativePath: folderName } });
    assert.equal(inside.data.entries.length, 8, `в папке проекта ${inside.data.entries.length} подпапок: ${JSON.stringify(inside.data.entries.map((e: any) => e.name))}`);
    console.log('папка проекта:', folderName, '→', inside.data.entries.map((e: any) => e.name).join(' | '));

    console.log('── Проводник');
    await openExplorer(page, 'srv-projects', `${folderName}/01 Исходные данные`);
    await shot('04-explorer-project-folder');
    const body0 = await page.textContent('body');
    assert.ok(/Проекты/.test(body0 || '') && /Мои файлы/.test(body0 || '') && /Каталог ВЕЗА/.test(body0 || '') && /Корзина/.test(body0 || ''), 'в навигации нет корней');
    assert.ok(!/Этот компьютер/.test(body0 || '') && !/Сеть/.test(body0 || ''), 'в навигации остались «Этот компьютер»/«Сеть»');

    console.log('── перетаскивание двух файлов');
    await dropFiles(page, '[data-windows-explorer] main', [
      { name: 'схема.png', type: 'image/png', base64: PNG.toString('base64') },
      { name: 'паспорт.pdf', type: 'application/pdf', base64: PDF.toString('base64') },
    ]);
    await page.waitForSelector('text=схема.png', { timeout: 15000 });
    await page.waitForSelector('text=паспорт.pdf', { timeout: 15000 });
    await shot('05-after-drop');
    await page.getByRole('button', { name: 'Скрыть' }).first().click({ timeout: 5000 }).catch(() => {});
    const listed = await rpc({ action: 'list', ref: { rootId: 'srv-projects', relativePath: `${folderName}/01 Исходные данные` } });
    assert.deepEqual(listed.data.entries.map((e: any) => e.name).sort(), ['паспорт.pdf', 'схема.png'].sort());

    console.log('── второе окно видит новый файл без перезагрузки');
    // Второй сотрудник со своей сессией: своё изменение окно получает из ответа, чужое — по сокету
    const made = await page.evaluate(async () => (await fetch('/api/users', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ lastName: 'Иванов', firstName: 'Иван', symbol: 'ivanov', password: 'Parol-54321-y', positionCode: 'ENGINEER_VENT' }) })).json());
    assert.ok(made.user || made.id || made.symbol, `второй сотрудник не создан: ${JSON.stringify(made)}`);
    const second = await browser.newContext({ viewport: { width: 1500, height: 900 }, acceptDownloads: true });
    const page2 = await second.newPage();
    await page2.goto(base);
    await page2.fill('#login-input', 'ivanov');
    await page2.fill('#password-input', 'Parol-54321-y');
    await page2.getByRole('button', { name: /Войти/ }).click();
    await page2.waitForTimeout(2500);
    await openExplorer(page2, 'srv-projects', `${folderName}/01 Исходные данные`);
    await page2.waitForSelector('text=схема.png', { timeout: 15000 });
    await shot('06a-second-window-before', page2);
    await dropFiles(page, '[data-windows-explorer] main', [{ name: 'заметка.txt', type: 'text/plain', base64: Buffer.from('Привет, второе окно').toString('base64') }]);
    await page2.waitForSelector('text=заметка.txt', { timeout: 15000 });
    await shot('06-second-window-sees-new-file', page2);
    console.log('второе окно получило заметка.txt без перезагрузки');

    console.log('── предпросмотр');
    await row(page, 'схема.png').click();
    await page.keyboard.press('Alt+p');
    await page.waitForSelector('aside[aria-label="Предварительный просмотр"] img', { timeout: 15000 });
    const naturalWidth = await page.locator('aside[aria-label="Предварительный просмотр"] img').evaluate((img) => (img as HTMLImageElement).naturalWidth);
    assert.equal(naturalWidth, 1, 'картинка не декодировалась');
    await shot('07-preview-image');
    await row(page, 'паспорт.pdf').click();
    await page.waitForSelector('aside[aria-label="Предварительный просмотр"] object[type="application/pdf"]', { timeout: 15000 });
    const pdfSrc = await page.locator('aside[aria-label="Предварительный просмотр"] object').getAttribute('data');
    assert.ok(pdfSrc?.startsWith('blob:'), `PDF не через blob: ${pdfSrc}`);
    await page.waitForTimeout(1000);
    await shot('08-preview-pdf');

    console.log('── скачивание папки zip');
    await page.locator('[role="treeitem"]', { hasText: folderName }).last().click();
    await page.waitForSelector('[role="row"]:has-text("01 Исходные данные")', { timeout: 15000 });
    await row(page, '01 Исходные данные').click({ button: 'right' });
    const [download] = await Promise.all([page.waitForEvent('download', { timeout: 20000 }), page.getByText('Скачать', { exact: true }).first().click()]);
    const zipPath = path.join(logs, 'explorer-full-download.zip');
    await download.saveAs(zipPath);
    const test = execFileSync('unzip', ['-t', zipPath], { encoding: 'utf8' });
    assert.ok(/No errors detected/.test(test), test);
    const members = execFileSync('unzip', ['-Z1', zipPath], { encoding: 'utf8' }).split('\n').filter(Boolean);
    console.log('архив', download.suggestedFilename(), download.url(), '→', members.join(' | '));
    assert.ok(members.includes('01 Исходные данные/схема.png') && members.includes('01 Исходные данные/паспорт.pdf'), members.join());
    await shot('09-zip-downloaded');

    console.log('── корзина, восстановление, Ctrl+Z');
    await page.locator('[role="treeitem"]', { hasText: '01 Исходные данные' }).last().click();
    await page.waitForSelector('[role="row"]:has-text("заметка.txt")', { timeout: 15000 });
    await row(page, 'заметка.txt').click();
    await page.keyboard.press('Delete');
    await page.waitForTimeout(1500);
    const trashDialog = page.getByRole('button', { name: /Удалить|В корзину|Да/ });
    if (await trashDialog.count()) await trashDialog.first().click().catch(() => {});
    await page.waitForFunction(() => ![...document.querySelectorAll('[role="row"]')].some((r) => r.textContent?.includes('заметка.txt')), null, { timeout: 15000 });
    await shot('10-moved-to-trash');
    await page.locator('[role="treeitem"]', { hasText: 'Корзина' }).last().click();
    await page.waitForSelector('text=заметка.txt', { timeout: 15000 });
    await shot('11-recycle-bin');
    await page.locator('li', { hasText: 'заметка.txt' }).getByRole('button', { name: 'Восстановить', exact: true }).click();
    await page.waitForTimeout(1500);
    let afterRestore = await rpc({ action: 'list', ref: { rootId: 'srv-projects', relativePath: `${folderName}/01 Исходные данные` } });
    assert.ok(afterRestore.data.entries.some((e: any) => e.name === 'заметка.txt'), 'файл не восстановился из корзины');
    // Ctrl+Z: удалить ещё раз и отменить
    await page.locator('[role="treeitem"]', { hasText: '01 Исходные данные' }).last().click();
    await page.waitForSelector('[role="row"]:has-text("заметка.txt")', { timeout: 15000 });
    await row(page, 'заметка.txt').click();
    await page.keyboard.press('Delete');
    await page.waitForFunction(() => ![...document.querySelectorAll('[role="row"]')].some((r) => r.textContent?.includes('заметка.txt')), null, { timeout: 15000 });
    await page.keyboard.press('Control+z');
    await page.waitForSelector('text=заметка.txt', { timeout: 15000 });
    afterRestore = await rpc({ action: 'list', ref: { rootId: 'srv-projects', relativePath: `${folderName}/01 Исходные данные` } });
    assert.ok(afterRestore.data.entries.some((e: any) => e.name === 'заметка.txt'), 'Ctrl+Z не вернул файл');
    await shot('12-after-ctrl-z');

    console.log('── сведения: версии');
    await row(page, 'заметка.txt').click();
    const read = await rpc({ action: 'read', ref: { rootId: 'srv-projects', relativePath: `${folderName}/01 Исходные данные/заметка.txt` } });
    await rpc({ action: 'write', ref: { rootId: 'srv-projects', relativePath: `${folderName}/01 Исходные данные/заметка.txt` }, base64: Buffer.from('Вторая версия').toString('base64'), baseSha256: read.data.sha256 });
    await page.keyboard.press('Alt+Enter');
    await page.waitForSelector('[data-file-versions] [data-version]', { timeout: 15000 });
    await shot('13-versions');
    await page.getByRole('button', { name: 'Вернуть эту версию' }).first().click();
    await page.getByRole('button', { name: 'Вернуть', exact: true }).last().click();
    await page.waitForTimeout(1500);
    const restored = await rpc({ action: 'read', ref: { rootId: 'srv-projects', relativePath: `${folderName}/01 Исходные данные/заметка.txt` } });
    assert.equal(Buffer.from(restored.data.base64, 'base64').toString(), 'Привет, второе окно', 'версия не вернулась');

    const real = errors.filter((e) => !/favicon|Failed to load resource: the server responded with a status of (40[134]|423)/.test(e));
    console.log('ошибки консоли:', real.length ? real : 'нет');
    console.log('OK: Проводник на сервере целиком');
  } catch (e) { console.log('ошибки страницы:', errors.slice(0, 5)); await shot('99-failure').catch(() => {}); throw e; }
  finally { await browser.close(); }
}
main().then(() => { server.kill(); process.exit(0); }, (e) => { console.error(e); server.kill(); process.exit(1); });
