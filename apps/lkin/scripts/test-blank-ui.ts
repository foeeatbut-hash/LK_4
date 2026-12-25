/**
 * «Бланки» глазами человека: собранный сервер, пустая база, папка вместо рабочего стола.
 * Шаблон из ответа чата → галерея → правка в настоящем Документе с панелью → документы на
 * шкафы → данные изменились → обновить → связи шкафа.
 * Вторая часть — то же для Excel, правка колонтитула, галерея.
 * Запуск: npm run build && npx tsx scripts/test-blank-ui.ts   (PART=word|excel — одна часть, SHOTS=/tmp/x — снимки, THEME=dark)
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import { chromium, type Page } from 'playwright-core';
import { PASSPORT, seedBlanks } from './blankSeed';
import { findChrome } from './chromePath';

const require = createRequire(__filename);
const PART = process.env.PART || '';
const PORT = PART === 'excel' ? 3958 : 3957, base = `http://127.0.0.1:${PORT}`, PASS = 'Parol-12345-x';
const top = fs.mkdtempSync(path.join(os.tmpdir(), 'lkin бланки '));
const dir = (name: string) => { const full = path.join(top, name); fs.mkdirSync(full, { recursive: true }); return full; };
const desk = dir('Рабочий стол'), data = dir('данные');
const shots = process.env.SHOTS || '';
if (shots) fs.mkdirSync(shots, { recursive: true });
const server = spawn('node', ['dist/server.cjs'], {
  env: { ...process.env, LKIN_DB: 'sqlite', LKIN_DATA_DIR: data, PORT: String(PORT), LKIN_DESKTOP_DIR: desk, LKIN_DOCUMENTS_DIR: dir('Документы'), LKIN_DOWNLOADS_DIR: dir('Загрузки'), LKIN_TEST_DRIVES: `c=${dir('диск c')}` },
  stdio: ['ignore', fs.openSync(path.join(top, 'server.log'), 'w'), fs.openSync(path.join(top, 'server.err'), 'w')],
});

for (const sig of ['SIGTERM', 'SIGINT'] as const) process.on(sig, () => { server.kill('SIGKILL'); process.exit(1); });
let passed = 0; const failed: string[] = [];
const check = (name: string, value: unknown, detail?: unknown) => { if (value) { passed++; console.log('✓', name); } else { failed.push(name); console.error('✗', name, detail === undefined ? '' : JSON.stringify(detail)?.slice(0, 1500)); } };
const until = async (what: () => unknown, ms = 8000) => { for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 80))) { try { if (await what()) return true; } catch { /* ещё нет */ } } return false; };
const textOf = async (file: string) => [...(await (await JSZip.loadAsync(fs.readFileSync(file))).file('word/document.xml')!.async('string')).matchAll(/<w:t[^>]*>([^<]*)/g)].map((m) => m[1]).join('');

async function main() {
  if (!await until(async () => (await fetch(`${base}/api/health`)).ok, 60_000)) throw new Error('сервер не поднялся');
  // Сервер отвечает раньше, чем достроит базу, а код владельца пишет уже в готовую
  if (!await until(() => fs.existsSync(path.join(data, 'owner-setup-code.txt')), 40_000)) throw new Error('база не готова');
  const code = fs.readFileSync(path.join(data, 'owner-setup-code.txt'), 'utf8').trim();
  const owner = await fetch(`${base}/api/owner/setup`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, symbol: 'owner', name: 'Владелец', password: PASS }) });
  if (!owner.ok) throw new Error(`владелец не создан: ${await owner.text()}`);
  const { PrismaClient } = require('../prisma-clients/client-sqlite');
  const { PrismaBetterSqlite3 } = require('@prisma/adapter-better-sqlite3');
  const db = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: `file:${path.join(data, 'database.sqlite')}` }) });
  await seedBlanks(db);
  const browser = await chromium.launch({ executablePath: findChrome(), args: ['--no-sandbox'] });
  const context = await browser.newContext({ viewport: { width: 1500, height: 900 }, permissions: ['clipboard-read', 'clipboard-write'] });
  const page: Page = await context.newPage();
  page.setDefaultTimeout(6000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  const shot = async (name: string) => { if (shots) await page.screenshot({ path: path.join(shots, `${name}.png`) }); };
  const go = (hash: string) => page.evaluate((h) => { window.location.hash = h; }, hash);
  const app = page.locator('[data-blanks]').last();
  try {
    await page.goto(base);
    await page.locator('input:not([type=checkbox]):not([type=password])').first().fill('owner'); await page.locator('input[type=password]').first().fill(PASS);
    await page.getByRole('button', { name: 'Войти' }).click();
    await page.getByRole('button', { name: 'Войти' }).waitFor({ state: 'detached' });
    await page.waitForFunction(() => !!localStorage.getItem('pdm_session_user'));
    await page.evaluate(async () => {
      const me = JSON.parse(localStorage.getItem('pdm_session_user') || 'null');
      const list = await (await fetch('/api/projects')).json();
      localStorage.setItem(`max_active_project_${me.id}`, JSON.stringify((Array.isArray(list) ? list : list.projects).find((p: any) => p.id === 'P1')));
    });
    await page.reload(); await page.waitForTimeout(2500);
    if (process.env.THEME === 'dark') await page.evaluate(() => document.documentElement.classList.add('dark'));

    const editor = async (kind: 'Документ' | 'Таблица') => {
      const host = page.locator('[data-blank-template-editor]').last();
      await host.locator('[data-phase="ready"]').waitFor({ timeout: 45_000 });
      const panel = host.locator('[data-blank-panel]');
      await until(() => panel.getByRole('button', { name: 'Вопрос', exact: true }).isEnabled(), 20_000);
      return { host, panel, doc: page.frameLocator(`iframe[title="Офис — ${kind}"]`).last() };
    };
    if (PART !== 'excel') await word();
    if (PART !== 'word') await excel();
    check('ошибок в окне нет', !errors.length, errors);

    async function word() {
    console.log('── шаблон по описанию');
    await go('#/blanks'); await app.waitFor();
    check('пустая галерея объясняет, что делать', await until(() => app.getByText('Шаблонов пока нет').isVisible()));
    await shot('01-empty');
    await app.locator('[data-blank-create]').click(); await page.getByText('По описанию через чат…').click();
    const chat = page.locator('[data-blank-chat]');
    await chat.getByLabel('Описание документа').fill('Паспорт шкафа с таблицей оборудования');
    await chat.getByRole('button', { name: 'Скопировать задание' }).click();
    const task = await until(async () => (await page.evaluate(() => navigator.clipboard.readText())).includes('Паспорт шкафа с таблицей'));
    check('задание для чата в буфере обмена, значений проекта в нём нет', task && !/ШУ-01|600×400/.test(await page.evaluate(() => navigator.clipboard.readText())));
    await chat.getByLabel('Ответ чата').fill('{ "lk": "blank/1", "name": "Пас');
    check('оборванный ответ назван оборванным', await until(() => chat.locator('.fx-error').first().isVisible()));
    await page.evaluate((s) => navigator.clipboard.writeText(`Вот шаблон:\n\`\`\`json\n${s}\n\`\`\`\nГотово!`), PASSPORT);
    await chat.getByRole('button', { name: 'Вставить ответ' }).click();
    check('страница собралась, имя подставлено', await until(async () => await chat.getByLabel('Название').inputValue() === 'Паспорт шкафа') && await until(() => chat.getByText('Первая страница, Word').isVisible()));
    await page.waitForTimeout(900); await shot('02-chat');
    await page.getByRole('button', { name: 'Сохранить в галерею' }).click();
    const card = app.locator('[data-blank-template]').first();
    check('шаблон в галерее', await until(() => card.getByText('Паспорт шкафа').isVisible()));
    await page.waitForTimeout(500); await shot('03-gallery');

    console.log('── правка в Документе');
    await card.hover(); await card.getByRole('button', { name: /^Изменить/ }).click();
    const { host, panel, doc } = await editor('Документ');
    check('панель показывает значения на примере', await until(() => panel.locator('[data-param="it.tag"]').getByText('ШУ-01').isVisible(), 15_000), await panel.textContent().catch(() => ''));
    await until(() => doc.locator('.flux-parameter-chip').first().isVisible(), 15_000);
    await page.waitForTimeout(800); await shot('04-editor');
    const chips = () => doc.locator('.flux-parameter-chip').count();
    const before = await chips();
    // Редактор узнаёт о щелчке шагом позже: End через 10 мс после него уводит курсор не туда
    await doc.locator('p', { hasText: 'Место' }).first().click(); await page.waitForTimeout(150); await page.keyboard.press('End');
    await panel.getByRole('tab', { name: 'Вставить' }).click();
    await panel.locator('[data-param="it.[Напряжение]"]').click();
    check('щелчок по параметру ставит его в документ', await until(async () => await chips() === before + 1), [before, await chips()]);
    await doc.locator('.flux-parameter-chip', { hasText: 'Напряжение' }).first().click();
    check('щелчок по квадратику открывает его настройки', await until(() => host.locator('[data-blank-chip*="Напряжение"]').isVisible()), await panel.textContent());
    check('видно готовое значение', await until(() => panel.getByText('ШУ-01: 400 В').isVisible()), await panel.textContent());
    await shot('05-chip');
    await panel.getByLabel('Если данных нет').selectOption('dash');
    check('настройка записана в сам параметр', await until(() => host.locator('[data-blank-chip*="empty=dash"]').isVisible()), await panel.textContent());
    for (const [button, title, name] of [['Расчёт', 'Расчёт', '06-calc'], ['Условие', 'Оставить при условии', '07-if'], ['Таблица', 'Таблица: строка на каждую позицию', '08-table'], ['Вопрос', 'Вопрос при заполнении', '09-ask']] as const) {
      await panel.getByRole('tab', { name: 'Вставить' }).click(); await panel.getByRole('button', { name: button, exact: true }).click();
      const dialog = page.getByRole('dialog', { name: title });
      check(`окно «${title}»`, await until(() => dialog.isVisible())); await page.waitForTimeout(700); await shot(name);
      await dialog.getByRole('button', { name: 'Отмена' }).click();
    }
    await panel.getByRole('tab', { name: 'Проверка' }).click();
    check('проверка: всё заполнится', await until(() => panel.getByText('Всё заполнится').isVisible(), 12_000), await panel.textContent());
    await shot('10-check');
    await panel.getByRole('tab', { name: 'Документ' }).click();
    check('имя файла показано готовым', await until(() => panel.getByText('Получится: Паспорт ШУ-01.docx').isVisible()), await panel.textContent());
    await shot('11-rules');

    // Колонтитул — обычный колонтитул Word: двойной щелчок, курсор, параметр
    await doc.getByText('Код проекта').first().dblclick(); await page.waitForTimeout(500); await page.keyboard.press('End');
    await panel.getByRole('tab', { name: 'Вставить' }).click(); await panel.locator('[data-param="project.name"]').click();
    await page.waitForTimeout(600); await shot('11b-header'); await page.keyboard.press('Escape');
    let header = '';
    const copy = () => path.join(data, (fs.readdirSync(data, { recursive: true }) as string[]).find((n) => /Паспорт шкафа\.docx$/.test(n))!);
    check('параметр встал в колонтитул и записан в файл, прежний цел', await until(async () => {
      const zip = await JSZip.loadAsync(fs.readFileSync(copy())); const parts = Object.keys(zip.files).filter((n) => /header\d*\.xml$/.test(n));
      header = (await Promise.all(parts.map((n) => zip.file(n)!.async('string')))).join('');
      return header.includes('flux:project.name') && header.includes('flux:project.code');
    }, 15_000), header);
    await page.setViewportSize({ width: 1024, height: 700 }); await page.waitForTimeout(900); await shot('11c-narrow'); await page.setViewportSize({ width: 1500, height: 900 });

    console.log('── заполнение');
    await go('#/blanks'); await app.waitFor();
    await app.locator('[data-blank-template]').first().getByRole('button', { name: /^Заполнить/ }).click();
    const rows = app.locator('[data-row]');
    await rows.first().click();
    await rows.nth(2).click({ modifiers: ['Shift'] });
    check('Shift отмечает участок', await until(async () => await app.locator('[data-row][aria-selected="true"]').count() === 3));
    check('у второго шкафа видно, чего не хватает', await until(() => app.locator('[data-blank-missing]').isVisible()), await app.textContent());
    await shot('12-fill');
    await app.getByLabel('Место').fill('венткамера');
    await until(async () => !/Проверяю/.test(await app.textContent() || ''));
    await app.locator('[data-blank-make]').click();
    check('документы сделаны, пропущенный назван', await until(async () => await app.locator('[data-blank-result]').count() === 3 && await app.locator('[data-blank-result="made"]').count() >= 1, 20_000), await app.textContent());
    await shot('13-done');
    const file = path.join(desk, 'Паспорт ШУ-01.docx');
    check('файл на рабочем столе, внутри данные и правка из Документа', fs.existsSync(file) && /венткамера/.test(await textOf(file)) && /400/.test(await textOf(file)) && /В-01/.test(await textOf(file)), fs.readdirSync(desk));

    console.log('── что изменилось');
    await db.componentElement.update({ where: { id: 'e-fan' }, data: { overrides: JSON.stringify({ 'Двигатель||Мощность': '15' }) } });
    await app.getByRole('tab', { name: 'Сделанные документы' }).click();
    const made = app.locator('[data-blank-made][data-state="changed"]').first();
    check('видно, что данные изменились', await until(() => made.isVisible(), 12_000), await app.textContent());
    await made.getByText('данные изменились').click();
    check('показано было и стало', await until(async () => /11.*15/s.test(await app.textContent() || '')), await app.textContent());
    await shot('14-made');
    await app.getByRole('button', { name: 'Обновить', exact: true }).click();
    check('обновление вписало новое значение', await until(async () => /15/.test(await textOf(file)), 10_000));

    console.log('── связи');
    await app.getByRole('tab', { name: 'Чем управляет шкаф' }).click();
    check('связи внутри установки найдены сами', await until(() => app.getByText('внутри установки').first().isVisible()), await app.textContent());
    await shot('15-links');
    }

    async function excel() {
    console.log('── шаблон Excel');
    await go('#/blanks'); await app.waitFor();
    await app.locator('[data-blank-create]').click(); await page.getByText('Пустая таблица Excel').click();
    const { panel, doc } = await editor('Таблица');
    await page.waitForTimeout(1500);
    await panel.locator('[data-param="it.tag"]').click();
    check('параметр лёг в ячейку', await until(() => panel.getByRole('tab', { name: 'Параметр', selected: true }).isVisible()), await panel.textContent());
    await shot('20-sheet');
    // Правка ячейки руками: видно название, а в книге должна уцелеть запись параметра
    const sheet = doc.locator('canvas[id^="univer-sheet-main-canvas"]');
    await sheet.dblclick({ position: { x: 90, y: 30 } });
    await page.waitForTimeout(500); await page.keyboard.press('End'); await page.keyboard.type(' шкаф'); await page.keyboard.press('Enter');
    await page.waitForTimeout(400); await sheet.click({ position: { x: 90, y: 30 } }); await page.waitForTimeout(700);
    check('правка ячейки руками не теряет параметр', await until(() => panel.getByLabel('Запись параметра').inputValue({ timeout: 500 }).then((v) => v === 'it.tag', () => false)), await panel.textContent());
    await shot('20b-sheet-edit');
    await sheet.click({ position: { x: 120, y: 120 } });
    await panel.getByRole('tab', { name: 'Вставить' }).click();
    await panel.getByRole('button', { name: 'Таблица', exact: true }).click();
    const table = page.getByRole('dialog', { name: 'Таблица: строка на каждую позицию' });
    await table.getByRole('button', { name: 'Вставить таблицу' }).click();
    await page.waitForTimeout(1200); await shot('21-sheet-table');
    await panel.getByRole('tab', { name: 'Документ' }).click();
    await panel.getByLabel('Название шаблона').fill('Ведомость шкафа'); await page.keyboard.press('Enter');
    await panel.getByRole('tab', { name: 'Проверка' }).click();
    check('в книге нет ошибок', await until(async () => /Всё заполнится|Не заполнено/.test(await panel.textContent() || ''), 15_000), await panel.textContent());
    await shot('22-sheet-check');
    await go('#/blanks'); await app.waitFor();
    const card = app.locator('[data-blank-template]', { hasText: 'Ведомость шкафа' });
    check('новое имя видно в галерее', await until(() => card.isVisible()));
    await card.getByRole('button', { name: /^Заполнить/ }).click();
    await app.locator('[data-row]').first().click();
    check('пустая марка в строке не мешает сделать документ', await until(() => app.locator('[data-blank-make]').isEnabled()), await app.textContent());
    await app.locator('[data-blank-make]').click();
    await until(() => app.locator('[data-blank-result]').first().isVisible(), 15_000);
    const file = fs.readdirSync(desk).find((n) => n.endsWith('.xlsx'));
    const zip = file ? await JSZip.loadAsync(fs.readFileSync(path.join(desk, file))) : null;
    const body = zip ? (await Promise.all(Object.keys(zip.files).filter((n) => /worksheets\/sheet|sharedStrings/.test(n)).map((n) => zip.file(n)!.async('string')))).join('') : '';
    check('книга Excel сделана, строк столько, сколько оборудования', /ШУ-01/.test(body) && ['В-01', 'КЛ-01', 'М-01'].every((t) => body.includes(t)) && !body.includes('{{'), [fs.readdirSync(desk), body.slice(0, 600)]);
    await shot('23-sheet-done');

    console.log('── пустой Word и галерея');
    await app.getByRole('button', { name: 'К шаблонам' }).click();
    await app.locator('[data-blank-create]').click(); await page.getByText('Пустой документ Word').click();
    const w = await editor('Документ');
    await w.doc.locator('.ProseMirror p').first().click(); await page.keyboard.type('Акт проверки ');
    await w.panel.locator('[data-param="it.tag"]').click();
    await w.doc.getByRole('tab', { name: 'Шаблон' }).or(w.doc.getByText('Шаблон', { exact: true })).first().click();
    await w.doc.locator('[data-blank-command="table"]').first().click();
    const again = page.getByRole('dialog', { name: 'Таблица: строка на каждую позицию' });
    check('кнопка ленты Word открывает окно таблицы', await until(() => again.isVisible())); await shot('24-ribbon');
    await again.getByRole('button', { name: 'Вставить таблицу' }).click();
    check('таблица встала в документ', await until(async () => await w.doc.locator('td .flux-parameter-chip, th .flux-parameter-chip').count() >= 5));
    await w.panel.getByRole('button', { name: 'Показать документ с данными' }).click();
    const sample = page.frameLocator('iframe[title="Офис — Документ"]').last();
    check('просмотр с данными открыт отдельным окном', await until(async () => /ШУ-01/.test(await sample.locator('.ProseMirror').first().textContent() || '') && /Вентилятор ВСК/.test(await sample.locator('.ProseMirror').first().textContent() || ''), 30_000));
    await page.waitForTimeout(500); await shot('25-sample');
    await go('#/blanks'); await app.waitFor();
    const mine = app.locator('[data-blank-template]', { hasText: 'Новый шаблон' }).last();
    await mine.click({ button: 'right' }); await page.getByText('Сделать копию').click();
    check('копия шаблона рядом', await until(() => app.getByText('(копия)').isVisible()));
    await app.locator('[data-blank-template]', { hasText: '(копия)' }).click({ button: 'right' }); await page.getByText('Убрать в корзину').click();
    await page.getByRole('button', { name: 'Убрать', exact: true }).click();
    check('шаблон ушёл в корзину и его видно там', await until(async () => await app.getByText('(копия)').count() === 0) && await until(() => app.getByRole('button', { name: /Корзина/ }).isVisible()));
    await shot('26-gallery');
    }
  } catch (e: any) { failed.push('обрыв'); console.error('✗ сценарий оборвался:', String(e?.message || e).slice(0, 900)); await shot('99-broken'); }
  finally { await browser.close(); await db.$disconnect(); }
}
main().catch((e) => { failed.push('запуск'); console.error(e, fs.readFileSync(path.join(top, 'server.err'), 'utf8').slice(-1500)); }).finally(() => {
  server.kill('SIGKILL');
  fs.rmSync(top, { recursive: true, force: true });
  console.log(`blank-ui: ${passed} из ${passed + failed.length}`);
  process.exit(failed.length ? 1 : 0);
});
