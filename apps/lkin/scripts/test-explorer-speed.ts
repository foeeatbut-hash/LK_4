/**
 * Плавность проводника в настоящем браузере: папка на 10 000 файлов и процессор,
 * нарочно замедленный вчетверо (обычный рабочий компьютер, а не сервер проверок).
 * Каждое действие человека измеряется по кадрам: сколько ждать ответа на экране и
 * какой самый длинный провал между кадрами. Пределы стоят с запасом: цель —
 * поймать возврат задержек, а не мерить машину.
 * Запуск: npm run build && npx tsx scripts/test-explorer-speed.ts
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium, type Page } from 'playwright-core';
import { findChrome } from './chromePath';

const PORT = 3942, base = `http://127.0.0.1:${PORT}`, PASS = 'Parol-12345-x', COUNT = 10_000;
const top = fs.mkdtempSync(path.join(os.tmpdir(), 'lkin скорость '));
const dir = (name: string) => { const full = path.join(top, name); fs.mkdirSync(full, { recursive: true }); return full; };
const desk = dir('Рабочий стол'), c = dir('диск c'), data = dir('данные'), bin = dir('корзина');
for (const name of ['много', 'мало', 'соседняя']) fs.mkdirSync(path.join(c, name));
const kinds = ['txt', 'docx', 'xlsx', 'pdf', 'dwg', 'png'];
for (let i = 0; i < COUNT; i++) fs.writeFileSync(path.join(c, 'много', `Файл ${i}.${kinds[i % kinds.length]}`), '');
for (let i = 0; i < 40; i++) { fs.writeFileSync(path.join(c, 'мало', `Письмо ${i}.docx`), 'x'); fs.writeFileSync(path.join(c, 'соседняя', `Чертёж ${i}.dwg`), 'x'); }

const log = fs.openSync(path.join(top, 'server.log'), 'w');
const server = spawn('node', ['dist/server.cjs'], {
  env: { ...process.env, LKIN_DATA_DIR: data, PORT: String(PORT), LKIN_DESKTOP_DIR: desk, LKIN_DOCUMENTS_DIR: dir('Документы'), LKIN_DOWNLOADS_DIR: dir('Загрузки'), LKIN_TEST_DRIVES: `c=${c}`, LKIN_TEST_BIN_DIR: bin },
  stdio: ['ignore', log, log],
});
const until = async (what: () => unknown, ms = 20_000) => { for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 40))) { try { if (await what()) return true; } catch { /* ещё нет */ } } return false; };
let failed = 0;
/** `limit` — предел в миллисекундах; без него число только печатается */
const report = (name: string, value: number, limit?: number) => { const bad = limit !== undefined && !(value <= limit); if (bad) failed++; console.log(`${bad ? '✗' : '✓'} ${name}: ${Math.round(value)} мс${limit === undefined ? '' : ` (предел ${limit})`}`); };

async function main() {
  if (!await until(async () => (await fetch(`${base}/api/health`)).ok, 60_000)) throw new Error('сервер не поднялся');
  const browser = await chromium.launch({ executablePath: findChrome(), args: ['--no-sandbox'] });
  try {
    const context = await browser.newContext({ viewport: { width: 1500, height: 900 } });
    const page: Page = await context.newPage(); page.setDefaultTimeout(20_000);
    const code = fs.readFileSync(path.join(data, 'owner-setup-code.txt'), 'utf8').trim();
    const owner = await context.request.post(`${base}/api/owner/setup`, { data: { code, symbol: 'owner', name: 'Владелец', password: PASS } });
    if (!owner.ok()) throw new Error(`владелец не создан: ${await owner.text()}`);
    await page.goto(base);
    await page.locator('input:not([type=checkbox]):not([type=password])').first().fill('owner'); await page.locator('input[type=password]').first().fill(PASS);
    await page.getByRole('button', { name: 'Войти' }).click();
    await page.getByRole('button', { name: 'Войти' }).waitFor({ state: 'detached' }); await page.waitForTimeout(1500);
    await page.evaluate(() => { window.location.hash = '#/explorer'; });
    const win = page.locator('[data-windows-explorer]').last(); await win.waitFor();
    const main = win.locator('main'); await main.getByText('Папки программы').waitFor();
    // Самописец кадров: строкой, чтобы сборщик не подмешал свои помощники
    await page.evaluate(`window.__watch = () => { const box = { from: performance.now(), last: performance.now(), worst: 0, frames: 0, on: true }; const tick = (now) => { if (!box.on) return; box.worst = Math.max(box.worst, now - box.last); box.last = now; box.frames++; requestAnimationFrame(tick); }; requestAnimationFrame(tick); window.__box = box; };
      window.__stop = () => { const box = window.__box; box.on = false; return { worst: Math.max(box.worst, performance.now() - box.last), frames: box.frames, ms: performance.now() - box.from }; };
      window.__when = (test) => new Promise((done) => { const from = performance.now(); const tick = () => { if (new Function('return ' + test)()) done(performance.now() - from); else if (performance.now() - from > 60000) done(60000); else requestAnimationFrame(tick); }; tick(); });`);
    const client = await context.newCDPSession(page);
    await client.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    const watch = () => page.evaluate('window.__watch()');
    const stop = () => page.evaluate('window.__stop()') as Promise<{ worst: number; frames: number; ms: number }>;
    const when = (test: string) => page.evaluate(`window.__when(${JSON.stringify(test)})`) as Promise<number>;
    const text = (name: string) => `[...document.querySelectorAll('[data-windows-explorer] main [data-entry-key]')].some((e) => e.textContent.includes(${JSON.stringify(name)}))`;
    const go = async (target: string) => { await win.focus(); await page.keyboard.press('Control+l'); const field = win.getByRole('combobox', { name: 'Адрес' }); await field.fill(target); await field.press('Enter'); };
    const row = (name: string) => main.locator('[data-entry-key]', { hasText: name }).first();
    const open = async (name: string, first: string) => { const at = await row(name).boundingBox(); await page.mouse.move(at!.x + 60, at!.y + 10); await page.waitForTimeout(120); await page.mouse.click(at!.x + 60, at!.y + 10); const wait = when(text(first)); await page.mouse.click(at!.x + 60, at!.y + 10, { clickCount: 2 }); return wait; };
    const back = async (first: string) => { await win.focus(); const wait = when(text(first)); await page.keyboard.press('Alt+ArrowLeft'); return wait; };

    await go('C:\\'); await row('мало').waitFor(); await page.waitForTimeout(600);
    report('открыть обычную папку в первый раз', await open('мало', 'Письмо 0'), 400); await page.waitForTimeout(500);
    report('вернуться назад', await back('соседняя'), 150); await page.waitForTimeout(500);
    report('открыть ту же папку снова', await open('мало', 'Письмо 0'), 250); await page.waitForTimeout(500);
    await back('соседняя'); await page.waitForTimeout(500);
    await watch(); report('открыть папку на 10 000 файлов', await open('много', 'Файл 0'), 900);
    await when(`/Элементов: 10\\s?000(?!\\+)/u.test(document.querySelector('[data-explorer-status]').textContent)`).then((ms) => report('…прочитана целиком', ms, 6000));
    report('…самый длинный провал кадров', (await stop()).worst, 700);
    await page.waitForTimeout(800);

    await win.focus(); await row('Файл 0').click(); await watch();
    for (let i = 0; i < 40; i++) { await page.keyboard.press('ArrowDown'); }
    let seen = await stop(); report('стрелка вниз, среднее на одно нажатие', seen.ms / 40, 60); report('…самый длинный провал кадров', seen.worst, 160);

    const box = (await main.boundingBox())!; await page.mouse.move(box.x + 300, box.y + 300);
    await watch(); for (let i = 0; i < 60; i++) { await page.mouse.wheel(0, 400); await page.waitForTimeout(8); }
    seen = await stop(); report('прокрутка колесом, средний кадр', seen.ms / seen.frames, 60); report('…самый длинный провал кадров', seen.worst, 200);

    await win.focus(); await watch(); const all = when(`/Выбрано: 10\\s?000/u.test(document.querySelector('[data-explorer-status]').textContent)`); await page.keyboard.press('Control+a');
    report('выделить всё', await all, 500); report('…самый длинный провал кадров', (await stop()).worst, 500);
    await watch(); await page.keyboard.press('Escape'); await page.waitForTimeout(300); report('снять выделение, провал кадров', (await stop()).worst, 300);

    await watch(); fs.writeFileSync(path.join(c, 'много', 'Аааа новый.txt'), 'x');
    await win.focus(); await page.keyboard.press('Home');
    report('файл, созданный в Windows, появился', await when(text('Аааа новый')), 3000); await page.waitForTimeout(300); report('…самый длинный провал кадров', (await stop()).worst, 700);

    await watch(); await main.getByRole('columnheader').filter({ hasText: 'Дата изменения' }).getByRole('button').click(); await page.waitForTimeout(700); report('сортировка по дате, провал кадров', (await stop()).worst, 700);
    await main.getByRole('columnheader').filter({ hasText: 'Имя' }).getByRole('button').click(); await page.waitForTimeout(700);

    const edge = (await main.getByRole('separator').first().boundingBox())!; await page.mouse.move(edge.x + 1, edge.y + 8); await page.mouse.down(); await watch();
    for (let i = 0; i < 40; i++) await page.mouse.move(edge.x + 1 + i * 3, edge.y + 8);
    seen = await stop(); await page.mouse.up(); report('растянуть столбец, средний кадр', seen.ms / seen.frames, 60); report('…самый длинный провал кадров', seen.worst, 200);
  } finally { await browser.close(); }
}
main().then(() => { console.log(failed ? `Не прошло: ${failed}` : 'Плавность в пределах'); }, (error) => { failed++; console.error(error); })
  .finally(() => { server.kill(); fs.closeSync(log); fs.rmSync(top, { recursive: true, force: true }); process.exitCode = failed ? 1 : 0; });
