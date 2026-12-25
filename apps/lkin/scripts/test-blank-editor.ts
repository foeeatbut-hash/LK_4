/**
 * Шаблон бланка в настоящем редакторе Документа: вставка параметров, повторов,
 * условий и таблицы, замена и удаление, вкладка «Шаблон», цвет квадратиков.
 *
 * Берёт собранный редактор public/genoffice/docs (npm run build:office), открывает его
 * в браузере без сервера программы и смотрит, что легло в сохранённый файл.
 * Запуск: npx tsx scripts/test-blank-editor.ts. OUT=папка — сохранить снимок и файл.
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';
import { buildTemplate } from '../server/blank/build';
import { scanDocx } from '../server/blank/docx';
import { readScript } from '../office/blank/script';
import { labelOf } from '../office/blank/lang';
import { fixture } from './blankFixture';
import { PASSPORT } from './blankSeed';

const PUB = path.resolve('public');
if (!fs.existsSync(path.join(PUB, 'genoffice/docs/index.html'))) { console.log('blank-editor: редактор не собран, пропущено'); process.exit(0); }
const { chromium } = createRequire(__filename)('playwright');
const OUT = process.env.OUT || '';
if (OUT) fs.mkdirSync(OUT, { recursive: true });
let total = 0, failed = 0;
const check = (name: string, ok: unknown, got?: unknown) => { total++; if (!ok) { failed++; console.error(`✗ ${name}${got === undefined ? '' : ` — ${JSON.stringify(got)?.slice(0, 600)}`}`); } };
const HOST = `<!doctype html><meta charset=utf8><body style="margin:0"><iframe id=f style="position:fixed;inset:0;width:100%;height:100%;border:0"></iframe><script>
const f=document.getElementById('f');window.saved=null;window.said={};window.got=[];
window.send=(event,payload)=>f.contentWindow.postMessage({flux:'office',event,payload},'*');
addEventListener('message',async e=>{const m=e.data;if(!m||m.flux!=='office')return;if(String(m.op).startsWith('blank:')){said[m.op]=m.payload;got.push([m.op,m.payload])}
if(m.id===undefined)return;const r=(result)=>f.contentWindow.postMessage({flux:'office',reply:m.id,result},'*');
if(m.op==='open')return r({fileId:'x',name:'t.docx',bytes:await(await fetch('/t.docx')).arrayBuffer(),sha256:'1'});
if(m.op==='isBlank')return r(false);if(m.op==='theme')return r('light');if(m.op==='autoSave')return r(false);
if(m.op==='save'){const b=new Uint8Array(m.payload.bytes);let s='';for(let i=0;i<b.length;i+=8192)s+=String.fromCharCode(...b.subarray(i,i+8192));window.saved=btoa(s);return r({ok:true})}
r(null)});f.src='/genoffice/docs/index.html';</script>`;
const TYPES: Record<string, string> = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.wasm': 'application/wasm', '.svg': 'image/svg+xml' };

(async () => {
  const w = fixture();
  const bytes = await buildTemplate(readScript(PASSPORT).script!, w);
  const server = http.createServer((q, a) => {
    const u = decodeURIComponent((q.url || '').split('?')[0]);
    if (u === '/') { a.writeHead(200, { 'content-type': 'text/html' }); a.end(HOST); return; }
    if (u === '/t.docx') { a.end(bytes); return; }
    fs.readFile(path.join(PUB, path.normalize(u)), (e, b) => { a.writeHead(e ? 404 : 200, { 'content-type': TYPES[path.extname(u)] || 'application/octet-stream' }); a.end(e ? '' : b); });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1360, height: 900 } });
    page.setDefaultTimeout(6000);
    page.on('pageerror', (e: Error) => console.error('  страница:', e.message));
    await page.goto(`http://127.0.0.1:${(server.address() as any).port}/`);
    await page.waitForFunction(() => 'blank:ready' in (window as any).said, null, { timeout: 40_000 });
    const frame = page.frames().find((f: any) => f.url().includes('genoffice'))!;
    const said = (op: string) => page.evaluate((o: string) => (window as any).said[o], op);
    /** Команда редактору и его ответ */
    const run = async (event: string, payload: any) => { await page.evaluate(([e, p]: any) => { delete (window as any).said['blank:done']; (window as any).send(e, p); }, [event, payload]); await page.waitForFunction(() => 'blank:done' in (window as any).said, null, { timeout: 5000 }); await page.waitForTimeout(80); return said('blank:done'); };
    const chip = (key: string) => ({ key, label: labelOf(key, w) });
    const save = async () => { await page.evaluate(() => { (window as any).saved = null; (window as any).send('menu', 'save'); }); await page.waitForFunction(() => (window as any).saved, null, { timeout: 10_000 }); return Buffer.from(await page.evaluate(() => (window as any).saved), 'base64'); };

    const tab = frame.locator('[data-blank-tab]');
    check('у обычного файла вкладки «Шаблон» нет', !(await tab.isVisible()));
    await page.evaluate(() => (window as any).send('blankOn', true));
    await tab.waitFor({ state: 'visible', timeout: 5000 });
    await tab.click();
    check('на вкладке девять действий и больше', await frame.locator('[data-blank-command]').count() >= 9);
    await frame.locator('[data-blank-command="param"]').click();
    await page.waitForTimeout(100);
    check('кнопка ленты доходит до окна', (await said('blank:command'))?.command === 'param');

    const chips = frame.locator('.ProseMirror .flux-parameter-chip');
    await frame.getByText('Ток', { exact: false }).first().click();
    await page.keyboard.press('End');
    let r = await run('blankInsert', chip('it.brand'));
    check('параметр вставлен', r.ok, r);
    await page.keyboard.type(' хвост');
    // Щелчок по квадратику выбирает его
    await chips.filter({ hasText: 'Марка' }).first().click();
    await page.waitForTimeout(150);
    check('выбранный квадратик известен окну', (await said('blank:selection'))?.key === 'it.brand', await said('blank:selection'));
    r = await run('blankReplace', { ...chip('it.name'), was: 'it.brand' });
    check('параметр заменён', r.ok, r);
    await chips.filter({ hasText: 'Наименование' }).first().click();
    await page.waitForTimeout(150);
    r = await run('blankInsert', chip('it.[Напряжение] | unit; empty=dash'));
    check('следующий встаёт рядом, не вместо', r.ok && await chips.filter({ hasText: 'Наименование' }).count() === 1, r);

    // Условие вокруг абзаца
    await frame.getByText('хвост').first().click();
    r = await run('blankAround', { open: chip('#if it.[Напряжение] > 220'), close: chip('/if') });
    check('условие вокруг абзаца', r.ok, r);
    // Повтор строки: в шаблоне он уже есть, новый его заменяет
    const cell = frame.locator('.ProseMirror table td .flux-parameter-chip', { hasText: 'Мощность' }).first();
    await cell.click();
    await page.waitForTimeout(150);
    const inRow = await said('blank:selection');
    check('известен повтор строки под курсором', inRow?.inRow && String(inRow.rowKey).startsWith('#row it.links'), inRow);
    r = await run('blankRow', chip('#row it.links.КЛАПАН'));
    check('повтор строки заменён', r.ok, r);
    // Таблица в конце
    await page.keyboard.press('Control+End');
    r = await run('blankTable', { head: ['Тег', 'Марка'], row: [chip('row.tag'), chip('row.brand')], repeat: chip('#row items') });
    check('таблица вставлена', r.ok, r);
    const text = () => frame.evaluate('window.__fluxCtxRef.current.editor.state.doc.textContent');
    const full = await text();
    await page.keyboard.press('Control+z');
    const less = await text();
    await page.keyboard.press('Control+z');
    check('каждая вставка — один шаг «Отменить»', !less.includes('Выбранные') && less.includes('↻ Клапан') && (await text()).includes('↻ Управляет'), [less, await text()]);
    await page.keyboard.press('Control+y');
    await page.keyboard.press('Control+y');
    check('«Вернуть» возвращает', await text() === full);
    await page.evaluate(() => (window as any).send('blankBad', ['it.name']));
    await page.waitForTimeout(100);
    await frame.getByText('Шкаф').first().scrollIntoViewIfNeeded();
    const colours = await frame.evaluate(() => [...document.querySelectorAll('.ProseMirror .flux-parameter-chip')].map((x) => `${x.textContent}: ${getComputedStyle(x).borderTopColor} ${getComputedStyle(x).borderTopStyle}`));
    if (OUT) { fs.mkdirSync(OUT, { recursive: true }); await page.screenshot({ path: path.join(OUT, 'editor.png') }); }

    const file = await save();
    if (OUT) fs.writeFileSync(path.join(OUT, 'editor.docx'), file);
    const found = await scanDocx(file);
    const raws = found.chips.map((c) => c.raw);
    check('в файле все новые квадратики', ['it.name', 'it.[Напряжение] | unit; empty=dash', '#if it.[Напряжение] > 220', '/if', '#row it.links.КЛАПАН', '#row items', 'row.brand'].every((k) => raws.includes(k)), raws);
    check('заменённого не осталось, прежние целы', !raws.includes('it.brand') && !raws.includes('#row it.links') && ['project.code', 'doc.page', 'doc.pages', 'it.[Номинальный ток] | unit'].every((k) => raws.includes(k)), raws);
    check('повторы и условия закрыты', found.broken.length === 0, found.broken);
    check('цвет говорит об источнике', new Set(colours.map((c) => c.split(': ')[1])).size >= 4, colours);

  } catch (e) { if (OUT && browser.contexts()[0]) await browser.contexts()[0].pages()[0].screenshot({ path: path.join(OUT, 'fail.png') }); throw e;
  } finally { await browser.close(); server.close(); }
  console.log(`blank-editor: ${total - failed} из ${total}`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
