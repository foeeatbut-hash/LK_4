/**
 * Офис над настоящими файлами компьютера: в живом окне, по файлу на редактор.
 *
 * Стережёт главное: файл открывается, правится, сам сохраняется в тот же файл и
 * открывается снова без потерь; занятый в Word не затирается; изменённый на
 * стороне не теряет ни чужого, ни своего; повреждённый не портится.
 *
 * Нужны поднятый сервер, собранные редакторы и папка вместо рабочего стола:
 *   LKIN_DISK_ROOTS='{"desktop":"/путь"}'  — серверу
 *   LKIN_TEST_DESK=/путь FLUX_API=… npx tsx scripts/test-disk-office-live.ts [docs|sheets|pdf|text|word|new]
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import JSZip from 'jszip';
import { testCredentials } from './testCredentials';
import { findChrome } from './chromePath';
import { loginPage, makeDocx, makePdf, makeXlsx } from './officeHarness';

const BASE = process.env.FLUX_API || 'http://localhost:3000';
const DESK = process.env.LKIN_TEST_DESK || '';
const only = process.argv[2] || '';
let bad = 0;
const ok = (n: string, c: unknown, d?: unknown) => (c ? console.log('  ✓', n) : (bad++, console.error('  ✗', n, d === undefined ? '' : JSON.stringify(d).slice(0, 300))));
const until = async (fn: () => unknown, ms = 20_000): Promise<boolean> => {
  const end = Date.now() + ms;
  for (;;) { try { if (await fn()) return true; } catch { /* ещё нет */ } if (Date.now() > end) return false; await new Promise((r) => setTimeout(r, 200)); }
};
const at = (name: string) => join(DESK, name);
const put = (name: string, b: Buffer | string) => { writeFileSync(at(name), b); return at(name); };
const zipText = async (path: string, part: RegExp) => {
  const z = await JSZip.loadAsync(readFileSync(path));
  return (await Promise.all(Object.keys(z.files).filter((n) => part.test(n)).map((n) => z.files[n].async('string')))).join('');
};
const zipParts = async (b: Buffer) => { const z = await JSZip.loadAsync(b); return Promise.all(Object.keys(z.files).filter((n) => !z.files[n].dir).sort().map(async (n) => [n, await z.files[n].async('base64')] as const)); };
const PROGRAM: Record<string, string> = { docx: '/office-doc', xlsx: '/office-sheet', pdf: '/pdf', md: '/notes', txt: '/notes' };

(async () => {
  if (!DESK) throw new Error('Не задана папка LKIN_TEST_DESK');
  rmSync(DESK, { recursive: true, force: true }); mkdirSync(DESK, { recursive: true });
  const { chromium } = await import('playwright-core');
  const browser = await chromium.launch({ executablePath: findChrome(), args: ['--no-sandbox'] });
  const errors: string[] = [];
  const newPage = async () => {
    const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
    page.on('pageerror', (e: any) => errors.push(String(e.message).slice(0, 200)));
    page.on('console', (m: any) => { if (/Content Security Policy|open failed/.test(m.text())) errors.push(m.text().slice(0, 200)); });
    await page.addInitScript(() => { (window as any).__printed = 0; window.print = () => { (window.top as any).__printed = ((window.top as any).__printed || 0) + 1; (window.top as any).__printHtml = document.documentElement.outerHTML.slice(0, 200_000); window.dispatchEvent(new Event('afterprint')); }; });
    await loginPage(page, BASE, testCredentials());
    return page;
  };
  const page = await newPage();
  const open = async (name: string, p = page) => {
    await p.goto('about:blank');
    await p.goto(`${BASE}/#${PROGRAM[name.split('.').pop()!]}?root=desktop&path=${encodeURIComponent(name)}`);
  };
  const editor = (kind: string, p = page) => p.locator(`[data-disk-office="${kind}"]`).last();
  const ready = (kind: string, p = page) => until(() => editor(kind, p).getAttribute('data-phase').then((x: any) => x === 'ready'), 60_000);
  const inside = (kind: string, p = page) => editor(kind, p).frameLocator('iframe');
  const notice = (p = page) => p.locator('[data-disk-notice]').last();
  const shot = async (n: string, p = page) => { if (process.env.SHOTS) await p.screenshot({ path: join(process.env.SHOTS, `${n}.png`) }); };
  const part = async (name: string, fn: () => Promise<void>) => { if (only && only !== name) return; console.log(`\n${name}`); try { await fn(); } catch (e: any) { ok(`${name}: прошёл до конца`, false, String(e.message)); await shot(`fail-${name}`); } };

  await part('docs', async () => {
    const name = 'Акт приёмки № 5.docx';
    const before = await makeDocx();
    put(name, before);
    await open(name);
    ok('документ открылся', await ready('docs'));
    const body = inside('docs').locator('.ProseMirror').first();
    ok('текст виден', await until(async () => (await body.innerText()).trim().length > 5));
    ok('вкладки «Проект» нет', !(await inside('docs').locator('[aria-label="Проект"]').first().isVisible().catch(() => false)));
    await new Promise((r) => setTimeout(r, 4000));
    ok('само открытие файл не меняет', readFileSync(at(name)).equals(before));
    await body.click();
    await page.keyboard.press('Control+End');
    await page.keyboard.type(' Правка в LK-in');
    ok('правка сама легла в тот же файл', await until(async () => (await zipText(at(name), /document\.xml$/)).includes('Правка в LK-in')));
    ok('рядом ничего лишнего', readdirSync(DESK).length === 1, readdirSync(DESK));
    const was = new Map(await zipParts(before)), now = new Map(await zipParts(readFileSync(at(name))));
    const touched = [...was.keys()].filter((k) => now.get(k) !== was.get(k));
    ok('остальные части документа байт в байт', touched.every((k) => /document\.xml$|docProps|settings|\[Content_Types\]/.test(k)), touched);
    await shot('docs');
    await open(name);
    await ready('docs');
    ok('открывается снова с правкой', await until(async () => (await inside('docs').locator('.ProseMirror').first().innerText()).includes('Правка в LK-in')));

    writeFileSync(at(name), before);
    ok('изменённый в другом месте показан заново', await until(async () => !(await inside('docs').locator('.ProseMirror').first().innerText()).includes('Правка в LK-in')));
  });

  await part('sheets', async () => {
    const name = 'Смета 2027.xlsx';
    const before = await makeXlsx();
    put(name, before);
    await open(name);
    ok('книга открылась', await ready('sheets'));
    await new Promise((r) => setTimeout(r, 5000));
    ok('само открытие файл не меняет', readFileSync(at(name)).equals(before));
    const grid = inside('sheets').locator('canvas').first();
    const box = (await grid.boundingBox())!;
    await page.mouse.click(box.x + 420, box.y + 260);
    await page.keyboard.type('Ячейка LK-in');
    await page.keyboard.press('Enter');
    ok('правка сама легла в тот же файл', await until(async () => (await zipText(at(name), /sharedStrings\.xml$|sheet1\.xml$/)).includes('Ячейка LK-in')));
    await shot('sheets');
    const first = readFileSync(at(name));
    await page.keyboard.type('Вторая запись');
    await page.keyboard.press('Enter');
    ok('вторая запись тоже', await until(async () => (await zipText(at(name), /sharedStrings\.xml$|sheet1\.xml$/)).includes('Вторая запись')));
    ok('первая на месте', (await zipText(at(name), /sharedStrings\.xml$|sheet1\.xml$/)).includes('Ячейка LK-in') && first.length > 0);
    await open(name);
    ok('книга открывается снова', await ready('sheets'));
    ok('рядом ничего лишнего', readdirSync(DESK).filter((n) => n.endsWith('.xlsx')).length === 1, readdirSync(DESK));
  });

  await part('pdf', async () => {
    const name = 'Чертёж.pdf';
    const before = makePdf(['Hello PDF', 'Second line']);
    put(name, before);
    await open(name);
    ok('PDF открылся', await ready('pdf'));
    ok('страница видна', await until(() => inside('pdf').locator('canvas').first().isVisible()));
    await new Promise((r) => setTimeout(r, 6000));
    ok('само открытие файл не меняет', readFileSync(at(name)).equals(before));
    await shot('pdf');
  });

  await part('text', async () => {
    const cp1251 = Buffer.from([0xcf, 0xf0, 0xe8, 0xe2, 0xe5, 0xf2, 0x0d, 0x0a, 0xec, 0xe8, 0xf0, 0x0d, 0x0a]);
    put('Старый.txt', cp1251);
    await open('Старый.txt');
    const text = inside('text');
    ok('старая русская кодировка читается', await until(async () => (await text.locator('body').innerText()).includes('Привет')));
    await text.locator('.cm-content:visible, textarea:visible, .ProseMirror:visible').first().click();
    await page.keyboard.press('Control+End');
    await page.keyboard.type('Ещё');
    ok('правка легла в той же кодировке и с теми же переводами строк', await until(() => readFileSync(at('Старый.txt')).toString('latin1').replace(/\r\n$/, '') === Buffer.concat([cp1251, Buffer.from([0xc5, 0xf9, 0xb8])]).toString('latin1')), readFileSync(at('Старый.txt')).toString('hex'));
    put('Заметка.md', '# Заголовок\n\nтекст\n');
    await open('Заметка.md');
    ok('заметка открылась', await until(async () => (await inside('text').locator('body').innerText()).includes('Заголовок')));
    await inside('text').locator('.ProseMirror').first().click();
    await page.keyboard.press('Control+End');
    await page.keyboard.type(' и правка');
    ok('правка заметки в файле', await until(() => readFileSync(at('Заметка.md'), 'utf8').includes('и правка')));
    await shot('text');
  });

  await part('word', async () => {
    const name = 'Договор.docx';
    const before = await makeDocx();
    put(name, before);
    await open(name);
    await ready('docs');
    const body = inside('docs').locator('.ProseMirror').first();
    await until(async () => (await body.innerText()).trim().length > 5);
    const mark = Buffer.alloc(165); mark.writeUInt16LE(6, 54); mark.write('Петров', 56, 'utf16le');
    // Имя короче восьми знаков теряет в пометке один знак
    put('~$оговор.docx', mark);
    ok('видно, что файл открыт в Word и кем', await until(async () => (await notice().innerText()).includes('Файл открыт в Word (Петров)')));
    await shot('word');
    rmSync(at('~$оговор.docx'));
    ok('закрыли в Word — полоска ушла', await until(async () => (await notice().count()) === 0));
    await body.click(); await page.keyboard.press('Control+End'); await page.keyboard.type(' Мои слова');
    // Word открыл файл в тот миг, когда здесь есть несохранённое
    put('~$оговор.docx', mark);
    await until(async () => (await notice().count()) > 0);
    await new Promise((r) => setTimeout(r, 4000));
    ok('занятый файл не тронут', readFileSync(at(name)).equals(before));
    rmSync(at('~$оговор.docx'));
    ok('освободился — правки записались сами', await until(async () => (await zipText(at(name), /document\.xml$/)).includes('Мои слова'), 30_000));

    await body.click(); await page.keyboard.press('Control+End'); await page.keyboard.type(' Ещё моё');
    const other = await makeDocx();
    writeFileSync(at(name), other);
    ok('изменён и там, и здесь: спрашивает', await until(async () => (await notice().getAttribute('data-disk-notice')) === 'changed'));
    ok('чужое не затёрто', readFileSync(at(name)).equals(other));
    await shot('conflict');
    await notice().getByText('Сохранить моё рядом').click();
    ok('моё лежит рядом', await until(async () => existsSync(at('Договор (моя версия).docx')) && (await zipText(at('Договор (моя версия).docx'), /document\.xml$/)).includes('Ещё моё')), readdirSync(DESK));
    ok('окно перешло в новый файл', await until(async () => (await editor('docs').locator('iframe').count()) === 1 && (await page.locator('body').innerText()).includes('моя версия')));
  });

  await part('new', async () => {
    await page.goto('about:blank');
    await page.goto(`${BASE}/#/office-doc`);
    await page.getByText('Новый документ', { exact: true }).last().click();
    ok('новый документ сразу лежит файлом на рабочем столе', await until(() => existsSync(at('Новый документ.docx'))), readdirSync(DESK));
    ok('и открыт', await ready('docs'));
    await shot('new');
    put('Битый.docx', 'это не документ');
    await open('Битый.docx');
    ok('повреждённый: сказано словами', await until(async () => (await page.locator('body').innerText()).includes('Файл повреждён')));
    ok('и не изменён', readFileSync(at('Битый.docx'), 'utf8') === 'это не документ');
    put('Пустой.docx', '');
    await open('Пустой.docx');
    ok('пустой файл из меню Windows «Создать» открывается чистым листом', await ready('docs'));
    const body = inside('docs').locator('.ProseMirror').first();
    await body.click(); await page.keyboard.type('Первые слова');
    ok('и становится настоящим документом', await until(async () => (await zipText(at('Пустой.docx'), /document\.xml$/)).includes('Первые слова')));
  });

  ok('ошибок на страницах нет', errors.length === 0, errors);
  await browser.close();
  console.log(bad ? `\nпровалено: ${bad}` : '\nвсё прошло');
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
