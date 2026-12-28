/**
 * «Выгрузка» и «Настройки» E3 в Chromium: линии установки, ручной выбор решения, вопрос о пропусках перед записью,
 * папка с файлами, отметка о выгрузке, список тегов, правка настроек, окно без права, обе темы, узкое окно и тишина
 * в консоли. Сервер подменён ответами теста; правку настроек считает настоящий applyJsonPatch.
 *
 * Запуск (нужен Vite): FLUX_UI_URL=http://127.0.0.1:5187 npx tsx scripts/test-e3-export-ui.ts
 * Снимки: SHOTS=1 — в /tmp/e3-export.
 */
import { mkdirSync } from 'node:fs';
import { applyJsonPatch, emptyJsonDoc, type JsonDoc } from '../e3/jsonSettings';
import { DEFAULT_SETTINGS } from '../shared/tags/settings';
import { findChrome } from './chromePath';

const BASE = process.env.FLUX_UI_URL || 'http://127.0.0.1:5173', SHOTS = process.env.SHOTS === '1';
let passed = 0, failed = 0;
const ok = (name: string, value: unknown, detail?: unknown) => { if (value) { passed++; console.log(`✓ ${name}`); } else { failed++; console.error(`✗ ${name}${detail === undefined ? '' : ` — ${JSON.stringify(detail)}`}`); } };

const sol = (id: string, mainClass: string, name: string, description = '') => ({ id, mainClass, subclass: `${mainClass} обычный`, short: '', name, description, pdf: '', e3p: '', twoLevel: false, inCad: false, items: '', symbols: '', note: '', features: {}, featuresConfirmed: true });
const book = {
  version: 1, updatedAt: '', dictionary: {}, rules: [], ioTable: [], ioRules: [],
  features: [{ id: 'fan.start', mainClass: 'Вентилятор', title: 'Способ пуска', kind: 'profile', values: ['ПП', 'ПЧ'] }],
  solutions: [sol('1', 'Фильтры', 'Фильтр_ФВД', 'Датчик 4-20мА'), { ...sol('2', 'Вентилятор', 'Вентилятор_ПП'), features: { 'fan.start': 'ПП' } }, { ...sol('3', 'Вентилятор', 'Вентилятор_ПЧ'), features: { 'fan.start': 'ПЧ' } }, sol('4', 'Клапаны', 'Клапан_К230')],
  classMap: { ФИЛЬТР: ['Фильтры'], ВЕНТИЛЯТОР: ['Вентилятор'], КЛАПАН: ['Клапаны'] },
};
const c = (id: string, cls: string, name: string, order: number, line = '') => ({ id, itemCode: id, name, equipType: cls, equipClass: cls, role: cls, tags: [{ id: `t-${id}`, identifier: `P-${id}` }], parentElementId: null, sourceOrder: order, line, specs: '{}', status: 'OK' });
const unit = (id: string, name: string, items: any[]) => ({ id, name, category: 'Установка', monoblocks: [{ id: `${id}0`, name: '', components: [{ ...c(`${id}u`, 'УСТАНОВКА', name, 0), itemCode: '__unit__' }] }, { id: `${id}1`, name: '1', components: items }] });
const systems = [
  unit('s1', '3700-A01-HU-001A', [c('K1', 'КЛАПАН', 'Клапан воздушный', 1, 'supply'), c('F1', 'ФИЛЬТР', 'Фильтр панельный', 2, 'supply'), c('V1', 'ВЕНТИЛЯТОР', 'Вентилятор', 3, 'supply'), c('F2', 'ФИЛЬТР', 'Фильтр вытяжной', 4, 'exhaust')]),
  unit('s2', '3700-A01-HU-001B', [c('F3', 'ФИЛЬТР', 'Фильтр панельный', 1), c('V2', 'ВЕНТИЛЯТОР', 'Вентилятор', 2)]),
];
const tag = (id: string, code: string, state: string) => ({ id, code, state, brand: 'Марка', spec: '1.1' });

(async () => {
  const { chromium } = await import('playwright-core');
  if (SHOTS) mkdirSync('/tmp/e3-export', { recursive: true });
  const browser = await chromium.launch({ executablePath: findChrome(), args: ['--no-sandbox'] });
  try {
    for (const theme of ['light', 'dark'] as const) {
      const t = `[${theme}]`;
      const page = await browser.newPage({ viewport: { width: 1280, height: 820 } });
      page.setDefaultTimeout(10_000);
      const errors: string[] = [], files: Array<{ name: string; path: string; body: any }> = [], folders: any[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
      let doc: JsonDoc = emptyJsonDoc();
      await page.route('**/api/catalog/rights', (r) => r.fulfill({ json: { edit: true, import: true } }));
      await page.route('**/api/catalog/e3-attributes', (r) => r.fulfill({ json: { version: 1, updatedAt: '', items: [] } }));
      await page.route('**/api/catalog/e3-solutions', (r) => r.fulfill({ json: book }));
      await page.route('**/api/projects/p1/systems', (r) => r.fulfill({ json: { systems } }));
      let profile: any = { version: 1, answers: {}, updatedAt: '' };
      await page.route('**/api/projects/p1/e3-profile', (r) => { if (r.request().method() === 'PUT') profile = { ...profile, version: profile.version + 1, answers: r.request().postDataJSON().answers }; return r.fulfill({ json: profile }); });
      await page.route('**/api/projects/p1/e3-json', (r) => {
        if (r.request().method() === 'PATCH') { const next = applyJsonPatch(doc, r.request().postDataJSON(), { by: 'Инженер', at: new Date().toISOString() }); if ('error' in next) return r.fulfill({ status: 400, json: next }); doc = next.doc; }
        return r.fulfill({ json: doc });
      });
      await page.route('**/api/projects/p1/tag-board', (r) => r.fulfill({ json: { rows: [tag('1', 'V-1', 'ok'), tag('2', 'V-2', 'draft'), tag('3', 'V-3', 'void')], settings: DEFAULT_SETTINGS, version: 1, prefix: '3700-', undo: 0, waiting: 0, canEdit: true, canRules: true } }));
      await page.route('**/api/explorer/rpc', (r) => {
        const q = r.request().postDataJSON();
        if (q.action !== 'createDraftFolder') return r.fulfill({ json: { ok: false, error: { code: 'X', message: 'нет' } } });
        folders.push(q); return r.fulfill({ json: { ok: true, data: { name: q.name, relativePath: q.name, kind: 'directory' } } });
      });
      await page.route('**/api/office/disk/new?**', (r) => {
        const u = new URL(r.request().url()), name = u.searchParams.get('name')!, path = u.searchParams.get('path') || '';
        files.push({ name, path, body: JSON.parse(r.request().postDataBuffer()!.toString('utf8')) });
        return r.fulfill({ json: { ref: { rootId: 'desktop', relativePath: `${path ? `${path}/` : ''}${name}` }, name, sha256: '', size: 1, note: '' } });
      });
      const shot = async (name: string) => { if (SHOTS) await page.screenshot({ path: `/tmp/e3-export/${theme}-${name}.png` }); };
      await page.goto(`${BASE}/scripts/fixtures/e3-gaps-ui.html?theme=${theme}`);

      const supply = page.getByRole('region', { name: 'Приток' }), exhaust = page.getByRole('region', { name: 'Вытяжка' }), card = page.getByRole('complementary', { name: 'Узел' });
      await supply.waitFor();
      ok(`${t} окно открывается на «Выгрузке»`, (await page.getByRole('tab', { name: 'Выгрузка' }).getAttribute('aria-selected')) === 'true');
      ok(`${t} приток и вытяжка на своих линиях`, (await supply.textContent())!.includes('P-F1') && !(await supply.textContent())!.includes('P-F2') && (await exhaust.textContent())!.includes('P-F2'));
      ok(`${t} узел без решения назван отдельно и открыт в карточке`, (await page.getByRole('region', { name: /Нужно выбрать решение/ }).textContent())!.includes('P-V1') && (await card.textContent())!.includes('P-V1'));
      await shot('start');

      const go = page.getByRole('button', { name: /Выгрузить JSON/ });
      await go.click();
      const ask = page.getByRole('dialog', { name: 'Выгрузить не всё?' });
      await ask.waitFor();
      ok(`${t} перед записью названы узлы без решения`, (await ask.textContent())!.includes('P-V1') && (await ask.textContent())!.includes('P-V2') && files.length === 0);
      await shot('ask');
      await ask.getByRole('button', { name: 'Вернуться и выбрать решения' }).click();

      await card.getByRole('button', { name: /Вентилятор_ПЧ/ }).click();
      await page.waitForFunction(() => document.querySelector('section[aria-label="Приток"]')?.textContent?.includes('Вентилятор_ПЧ'));
      ok(`${t} выбранное решение сразу на линии, карточка осталась на том же узле`, doc.pick.V1 === '3' && (await card.textContent())!.includes('P-V1'));
      await card.getByRole('button', { name: /Поставить всем таким же: 1/ }).click();
      await page.waitForFunction(() => !document.querySelector('nav[aria-label="Установки"]')?.textContent?.includes('Без решения'));
      ok(`${t} то же решение поставлено такому же узлу другой установки`, doc.pick.V2 === '3');
      await shot('ready');

      await go.click();
      await page.waitForFunction(() => (document.querySelector('nav[aria-label="Установки"]')?.textContent?.match(/Выгружена/g) || []).length === 2);
      ok(`${t} две установки легли в новую папку на рабочем столе`, folders.length === 1 && folders[0].parent.rootId === 'desktop' && files.length === 2 && files.every((f) => f.path === folders[0].name), [folders, files.map((f) => f.path)]);
      ok(`${t} файл: обозначение, две линии, выбранный вентилятор, тег в описании`, files[0].name === '3700-A01-HU-001A.json' && files[0].body.InstallCode === '3700-A01-HU-001A' && files[0].body.UseLine2 === true && files[0].body.Line1.some((e: any) => e.SchemaName === 'Вентилятор_ПЧ' && e.Description.includes('P-V1')), files[0]);
      ok(`${t} отметка о выгрузке записана`, Object.keys(doc.done).sort().join() === 's1,s2' && doc.done.s1.by === 'Инженер');

      // Один файл: без папки
      await page.getByRole('checkbox', { name: 'Выгружать 3700-A01-HU-001A' }).click();
      await page.getByRole('button', { name: /Выгрузить JSON: 1/ }).click();
      await page.waitForFunction(() => document.body.textContent?.includes('Файл «3700-A01-HU-001B.json» сохранён'));
      ok(`${t} одна установка сохраняется файлом без папки`, folders.length === 1 && files.length === 3 && files[2].path === '');
      await page.getByRole('button', { name: 'Список тегов' }).click();
      await page.waitForFunction(() => document.body.textContent?.includes('черновиков: 1'));
      ok(`${t} список тегов: без снятых, черновик помечен`, files[3].name === 'Теги 3700.json' && files[3].body.length === 2 && files[3].body[1].draft === true, files[3]);

      // Настройки
      await page.getByRole('tab', { name: 'Настройки' }).click();
      await page.getByLabel('Шаг между блоками').fill('0');
      await page.getByRole('button', { name: 'Сохранить', exact: true }).click();
      ok(`${t} негодное число названо и не записано`, await page.getByRole('alert').filter({ hasText: 'Шаг между блоками: число от 1 до 1000' }).isVisible() && doc.settings.stepX === 50);
      await page.getByLabel('Шаг между блоками').fill('62,5');
      await page.getByLabel('Шаблон листа').selectOption('A3_последующий');
      await shot('settings');
      await page.getByRole('button', { name: 'Сохранить', exact: true }).click();
      await page.waitForFunction(() => [...document.querySelectorAll('button')].some((b) => b.textContent === 'Сохранить' && (b as HTMLButtonElement).disabled));
      ok(`${t} настройки записаны, выбранные решения целы`, doc.settings.stepX === 62.5 && doc.settings.template === 'A3_последующий' && doc.pick.V1 === '3');
      await page.getByLabel(/Способ пуска/).selectOption('ПП');
      await page.getByRole('button', { name: 'Сохранить профиль' }).click();
      await page.getByRole('tab', { name: 'Выгрузка' }).click();
      await page.waitForFunction(() => (document.querySelector('nav[aria-label="Установки"]')?.textContent?.match(/Изменилась после выгрузки/g) || []).length === 2);
      ok(`${t} после смены настроек установки помечены изменившимися`, true);

      // Подбор по профилю после отмены ручного выбора; снятие узла
      await supply.getByRole('button', { name: /P-V1/ }).click();
      await card.getByRole('button', { name: 'Вернуть подбор', exact: true }).click();
      await page.waitForFunction(() => document.querySelector('section[aria-label="Приток"]')?.textContent?.includes('Вентилятор_ПП'));
      ok(`${t} без ручного выбора решение даёт профиль проекта`, !doc.pick.V1);
      await exhaust.getByRole('button', { name: /P-F2/ }).click();
      await card.getByRole('button', { name: 'Не выгружать' }).click();
      await page.getByRole('region', { name: 'Сняты с выгрузки' }).waitFor();
      ok(`${t} снятый узел ушёл с линии и виден отдельно`, (await exhaust.count()) === 0 && doc.off.F2 === true);

      await page.setViewportSize({ width: 960, height: 640 });
      const wide = await page.evaluate(() => ({ page: document.documentElement.scrollWidth > window.innerWidth, button: [...document.querySelectorAll('button')].find((b) => b.textContent?.includes('Выгрузить JSON'))!.getBoundingClientRect().right <= window.innerWidth }));
      ok(`${t} в узком окне кнопка выгрузки видна, страница не едет вбок`, !wide.page && wide.button, wide);
      await shot('narrow');

      // Переход по адресу и окно без права
      await page.setViewportSize({ width: 1280, height: 820 });
      await page.goto(`${BASE}/scripts/fixtures/e3-gaps-ui.html?theme=${theme}&right=no&position=V2`);
      await card.waitFor();
      ok(`${t} адрес с позицией открывает её узел`, (await card.textContent())!.includes('P-V2'));
      ok(`${t} без права ничего не выгрузить и не изменить`, await go.isDisabled() && await page.getByRole('button', { name: 'Список тегов' }).isDisabled() && await card.getByRole('button', { name: 'Не выгружать' }).isDisabled());
      ok(`${t} в консоли тихо`, errors.length === 0, errors);
      await page.close();
    }
  } finally { await browser.close(); }
  console.log(`\nПройдено ${passed}, провалено ${failed}`);
  if (failed) process.exit(1);
})().catch((e) => { console.error('✗', e?.message || e); process.exit(1); });
