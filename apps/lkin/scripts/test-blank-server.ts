/**
 * Программа «Бланки» на сервере: шаблоны в базе, связи шкафов, заполнение на диск,
 * «Изменилось» и обновление, правка шаблона из редактора Офиса.
 *
 * Настоящие маршруты и база: одноразовая SQLite, а с LKIN_TEST_MYSQL ещё и временная
 * MySQL/MariaDB. Файлы ложатся во временную папку «рабочего стола».
 * Запуск: npx tsx scripts/test-blank-server.ts
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import express from 'express';
import JSZip from 'jszip';
import { NEW_DB_FILE } from './build-mariadb-sql';
import { PASSPORT, seedBlanks } from './blankSeed';
import { fixtureServers, makeFixture } from './mysqlFixture';

const require = createRequire(__filename);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lkin-blanks-'));
const desk = path.join(dir, 'desk');
fs.mkdirSync(desk);
process.env.LKIN_DESKTOP_DIR = desk;
process.env.LKIN_DATA_DIR = path.join(dir, 'data');

let total = 0, failed = 0;
const check = (name: string, ok: unknown, got?: unknown) => { total++; if (!ok) { failed++; console.error(`✗ ${name}${got === undefined ? '' : ` — ${JSON.stringify(got)?.slice(0, 900)}`}`); } };

async function suite(label: string, raw: any) {
  const { setPrisma, setBroadcaster } = await import('../server/context.js');
  const { withVersionBump } = await import('../server/versionBump.js');
  const { registerBlankRoutes } = await import('../server/routes/blanks.js');
  const { registerDiskOfficeRoutes } = await import('../server/diskOffice/routes.js');
  const { setupTemplatePlaces } = await import('../server/blank/place.js');
  const { deleteProjectData } = await import('../server/projectDelete.js');
  const { listDocxFields } = await import('../server/officeFields.js');
  const say = (name: string, ok: unknown, got?: unknown) => check(`${label}: ${name}`, ok, got);
  for (const f of fs.readdirSync(desk)) fs.rmSync(path.join(desk, f), { recursive: true });
  setPrisma(withVersionBump(raw));
  const events: string[] = [];
  setBroadcaster((e: string) => { events.push(e); });
  await seedBlanks(raw);
  await raw.project.create({ data: { id: 'P2', name: 'Блок 2', code: 'ПР-08' } });
  const app = express();
  app.use(express.json({ limit: '20mb' }));
  app.use((req, _res, next) => { const reader = req.header('x-who') === 'reader'; (req as any).authUser = { id: reader ? 'u2' : 'u1', name: reader ? 'Reader' : 'Анна', role: reader ? 'ENGINEER_VENT' : 'ADMIN', isActive: true }; next(); });
  registerBlankRoutes(app, { enforce: async (req, res) => { if (req.header('x-who') !== 'reader') return true; res.status(403).json({ error: 'нет права' }); return false; } });
  setupTemplatePlaces((u) => u.id === 'u1');
  registerDiskOfficeRoutes(app);
  const server: any = await new Promise((resolve) => { const l = app.listen(0, '127.0.0.1', () => resolve(l)); });
  const root = `http://127.0.0.1:${server.address().port}`;
  const call = async (method: string, url: string, body?: any, headers: Record<string, string> = {}) => {
    const binary = Buffer.isBuffer(body);
    const r = await fetch(root + url, { method, headers: { ...(body !== undefined && !binary ? { 'content-type': 'application/json' } : {}), ...headers }, body: body === undefined ? undefined : binary ? new Uint8Array(body) : JSON.stringify(body) });
    const buf = Buffer.from(await r.arrayBuffer());
    let json: any = null; try { json = JSON.parse(buf.toString('utf8')); } catch { /* файл */ }
    return { status: r.status, body: json, bytes: buf, headers: r.headers };
  };
  const B = '/api/projects/P1/blanks';
  const textOf = async (file: Buffer) => [...(await (await JSZip.loadAsync(file)).file('word/document.xml')!.async('string')).matchAll(/<w:t[^>]*>([^<]*)/g)].map((m) => m[1]).join('');
  try {
    // ── Данные и связи ──
    let r = await call('GET', `${B}/data`);
    const pos = (tag: string) => r.body.positions.find((p: any) => p.tag === tag);
    say('шкафы узнаны по названию', [pos('ШУ-01'), pos('ШУ-02'), pos('ШУ-10')].every((p) => p?.cls === 'ШКАФ'), r.body.positions);
    say('установка стоит под своим именем', pos('AHU-1')?.cls === 'УСТАНОВКА' && pos('AHU-1')?.name === 'П1', pos('AHU-1'));
    say('характеристики с числом заполненных', JSON.stringify(r.body.params.find((p: any) => p.cls === 'ШКАФ' && p.key === 'Номинальный ток')) === JSON.stringify({ cls: 'ШКАФ', group: 'Питание', key: 'Номинальный ток', unit: 'А', filled: 1, total: 2 }), r.body.params);
    const links = async (key: string) => (await call('GET', `${B}/links?key=${encodeURIComponent(key)}`)).body.links;
    say('шкаф внутри установки управляет её приборами', JSON.stringify(await links('el:e-cab')) === JSON.stringify([{ key: 'el:e-fan', origin: 'inside' }, { key: 'el:e-valve', origin: 'inside' }, { key: 'el:e-drive', origin: 'inside' }]), await links('el:e-cab'));
    say('подвешенное на холсте тегов', JSON.stringify(await links('tag:t-far')) === JSON.stringify([{ key: 'el:e-fan2', origin: 'canvas' }]), await links('tag:t-far'));
    await call('PUT', `${B}/links`, { from: 'el:e-cab', to: ['el:e-fan', 'el:e-fan2'] });
    say('отмечено руками', (await links('el:e-cab')).map((l: any) => `${l.key} ${l.origin}`).join() === 'el:e-fan hand,el:e-fan2 hand', await links('el:e-cab'));
    await call('PUT', `${B}/links`, { from: 'el:e-cab', to: ['el:e-fan'] });
    say('снятая связь внутри установки не возвращается после следующей правки', (await links('el:e-cab')).map((l: any) => l.key).join() === 'el:e-fan', await links('el:e-cab'));
    await call('PUT', `${B}/links`, { from: 'el:e-cab', to: [] });
    say('можно убрать все связи', (await links('el:e-cab')).length === 0, await links('el:e-cab'));
    // Двое правят один шкаф: каждый видел своё, правки не стирают друг друга
    await call('PUT', `${B}/links`, { from: 'el:e-cab', was: [], to: ['el:e-fan2'] });
    await call('PUT', `${B}/links`, { from: 'el:e-cab', was: [], to: ['el:e-fan'] });
    say('связь, добавленная соседом, не считается убранной', (await links('el:e-cab')).map((l: any) => l.key).join() === 'el:e-fan,el:e-fan2', await links('el:e-cab'));
    await call('PUT', `${B}/links`, { from: 'el:e-cab', was: ['el:e-fan'], to: [] });
    say('снята только та связь, которую снял человек', (await links('el:e-cab')).map((l: any) => l.key).join() === 'el:e-fan2', await links('el:e-cab'));
    const codes: number[] = [];
    for (let n = 0; n < 12; n++) codes.push(...(await Promise.all([0, 1, 2, 3].map((q) => call('PUT', `${B}/links`, q % 2 ? { from: 'el:e-cab', was: n % 2 ? ['el:e-fan'] : [], to: n % 2 ? [] : ['el:e-fan'] } : { from: 'el:e-cab', was: n % 2 ? ['el:e-valve'] : [], to: n % 2 ? [] : ['el:e-valve'] })))).map((x) => x.status));
    say('одновременные сохранения связей проходят без ошибок', codes.every((c) => c === 200), codes);
    say('после них остались связи обоих', (await links('el:e-cab')).map((l: any) => l.key).join() === 'el:e-fan2', await links('el:e-cab'));
    const twins = await Promise.all([1, 2, 3, 4].map(() => call('POST', B, { name: 'Общий', format: 'excel' })));
    say('одновременно созданные шаблоны получают разные имена', twins.map((x) => x.body?.template?.name).sort().join() === 'Общий,Общий (2),Общий (3),Общий (4)', twins.map((x) => x.body?.template?.name || x.body));
    const extra = { in: twins.map((x) => String(x.body?.template?.id)) };
    await raw.blankDocBody.deleteMany({ where: { templateId: extra } }); await raw.blankDocTemplate.deleteMany({ where: { id: extra } });
    await call('PUT', `${B}/links`, { from: 'el:e-cab', to: ['el:e-fan', 'el:e-fan2'] });
    await call('PUT', `${B}/links`, { from: 'tag:t-far', to: [] });
    say('убранная связь с холста не возвращается', (await links('tag:t-far')).length === 0);

    // ── Шаблоны ──
    r = await call('POST', B, { script: `Вот код:\n\`\`\`json\n${PASSPORT}\n\`\`\`` });
    const tpl = r.body.template;
    say('шаблон из ответа ИИ', r.status === 200 && tpl.name === 'Паспорт шкафа' && tpl.rules.forClass === 'ШКАФ' && tpl.hasScript, r.body);
    say('второй с тем же именем получает номер', (await call('POST', B, { copyOf: tpl.id })).body.template?.name === 'Паспорт шкафа (копия)' && (await call('POST', B, { script: PASSPORT })).body.template?.name === 'Паспорт шкафа (2)');
    say('без права менять нельзя, смотреть можно', (await call('POST', B, { format: 'word' }, { 'x-who': 'reader' })).status === 403 && (await call('GET', B, undefined, { 'x-who': 'reader' })).body.templates.length === 3);
    const blank = (await call('POST', B, { format: 'excel', name: 'Пустой' })).body.template;
    say('пустой шаблон Excel открывается', blank?.format === 'excel' && blank.size > 1000, blank);
    const src = (await call('GET', `${B}/${tpl.id}/file`)).bytes;
    r = await call('POST', `${B}/import?name=${encodeURIComponent('Бланк заказа.docx')}`, src, { 'content-type': 'application/octet-stream' });
    say('готовый файл Word становится шаблоном', r.body.template?.name === 'Бланк заказа', r.body);
    say('старый .doc и чужой файл — отказ со словами', (await call('POST', `${B}/import?name=a.doc`, src, { 'content-type': 'application/octet-stream' })).body.error.includes('старого вида') && (await call('POST', `${B}/import?name=a.docx`, Buffer.from('нет'), { 'content-type': 'application/octet-stream' })).status === 400);
    say('чужой проект шаблона не видит', (await call('GET', `/api/projects/P2/blanks/${tpl.id}`)).status === 404);
    r = await call('PUT', `${B}/${tpl.id}`, { rulesRev: 1, rules: { fileName: 'Паспорт {{it.tag}} {{project.code}}' } });
    say('настройки сохранены, остальные правила целы', r.body.template?.rules.fileName.includes('project.code') && r.body.template.rules.forClass === 'ШКАФ', r.body);
    say('чужая правка настроек замечена', (await call('PUT', `${B}/${tpl.id}`, { rulesRev: 1, name: 'Х' })).status === 409);

    // ── Осмотр и план ──
    r = await call('POST', `${B}/${tpl.id}/inspect`, { keys: ['el:e-cab'] });
    say('осмотр: значения, вопросы, без бед', r.body.problems === 0 && r.body.chips.find((c: any) => c.raw === 'it.[Номинальный ток] | unit')?.value === '63 А' && r.body.questions[0]?.text === 'Место' && r.body.fileName === 'Паспорт ШУ-01 ПР-07.docx', r.body);
    r = await call('POST', `${B}/${tpl.id}/plan`, { keys: ['el:e-cab', 'el:e-cab2', 'el:нет'] });
    say('план: у второго шкафа не хватает тока', r.body.rows.length === 2 && r.body.rows[0].missing.length === 0 && r.body.rows[1].missing[0].text === 'ШУ-02, номинальный ток: не заполнено', r.body.rows);
    say('просмотр на диск не пишет', (await textOf((await call('POST', `${B}/${tpl.id}/sample`, { keys: ['el:e-cab2'] })).bytes)).includes('ШУ-02') && fs.readdirSync(desk).length === 0);

    r = await call('POST', `${B}/${tpl.id}/sample`, { keys: ['el:e-cab2'], show: true });
    const shown = r.body.ref && `root=${r.body.ref.rootId}&path=${encodeURIComponent(r.body.ref.relativePath)}`;
    say('просмотр открывается в окне Офиса и только для чтения', r.body.name?.endsWith('.docx') && (await textOf((await call('GET', `/api/office/disk/open?${shown}`)).bytes)).includes('ШУ-02') && (await call('GET', `/api/office/disk/meta?${shown}`)).body.writable === false, r.body);
    say('чужой просмотр не открыть', (await call('GET', `/api/office/disk/open?${shown}`, undefined, { 'x-who': 'reader' })).status >= 400);
    r = await call('GET', `${B}/${tpl.id}/sketch`);
    say('вид страницы для галереи', r.body.body?.length > 2 && JSON.stringify(r.body).includes('"chip":true'), r.body);
    r = await call('POST', `${B}/try`, { keys: ['el:e-cab'], mode: 'each', rowMark: '#row it.links.КЛАПАН', exprs: ['it.tag', 'row.tag', '#row it.links', "#show it.[Номинальный ток] > 60", 'it.[Нет такой]', 'items.tag'] });
    const [a1, a2, a3, a4, a5, a6] = r.body.tried || [];
    say('значения для панели: позиция, строка, список, условие, ошибки', a1?.text === 'ШУ-01' && a2 && /^\d+: /.test(a3?.text) && a4?.text === 'да' && a5?.empty && a5.problems[0]?.level === 'warn' && a6?.problems[0]?.level === 'error', r.body);
    say('читать значения можно без права на шаблоны', (await call('POST', `${B}/try`, { keys: [], exprs: [] }, { 'x-who': 'reader' })).status === 200);
    const { templatesUsing } = await import('../server/blank/usage.js');
    say('параметр проекта знает свои шаблоны', (await templatesUsing(raw, 'P1', { code: 'code', title: 'Код проекта' })).includes(tpl.name) && !(await templatesUsing(raw, 'P1', { code: 'own.none', title: 'Нигде' })).length, await templatesUsing(raw, 'P1', { code: 'code', title: 'Код проекта' }));

    // ── Сделать документы ──
    fs.mkdirSync(path.join(desk, 'Бланки'));
    const folder = { rootId: 'desktop', relativePath: 'Бланки' };
    r = await call('POST', `${B}/${tpl.id}/make`, { keys: ['el:e-cab', 'el:e-cab2'], folder, answers: { Место: 'венткамера' } });
    say('сделан один, второй пропущен с причиной', r.body.rows.map((x: any) => x.status).join() === 'made,skipped' && r.body.rows[1].missing.length === 1, r.body);
    const file = path.join(desk, 'Бланки', 'Паспорт ШУ-01 ПР-07.docx');
    const text = await textOf(fs.readFileSync(file));
    say('в файле данные проекта с ручной правкой инженера', text.includes('венткамера') && text.includes('В-01') && text.includes('11') && !text.includes('7,5'), text);
    r = await call('POST', `${B}/${tpl.id}/make`, { keys: ['el:e-cab2'], folder, onEmpty: 'line' });
    say('пустое линией: документ сделан', r.body.rows[0].status === 'made' && (await textOf(fs.readFileSync(path.join(desk, 'Бланки', 'Паспорт ШУ-02 ПР-07.docx')))).includes('____'));

    // ── Изменилось ──
    const madeList = (await call('GET', `${B}/made`)).body.made;
    const mine = madeList.find((m: any) => m.title === 'ШУ-01');
    say('список сделанного', madeList.length === 2 && mine.here && mine.ref.relativePath.endsWith('Паспорт ШУ-01 ПР-07.docx') && mine.by === 'Анна', madeList);
    const state = async () => (await call('POST', `${B}/made/check`, { ids: [mine.id] })).body.checks[0];
    say('данные те же', (await state()).state === 'ok', await state());
    await raw.componentElement.update({ where: { id: 'e-fan' }, data: { overrides: JSON.stringify({ 'Двигатель||Мощность': '15' }) } });
    let st = await state();
    say('изменилось: было и стало', st.state === 'changed' && JSON.stringify(st.changes) === JSON.stringify([{ label: 'В-01: Мощность', from: '11', to: '15' }]), st);
    // Человек дописал свой текст: обновиться должно только значение
    const zip = await JSZip.loadAsync(fs.readFileSync(file));
    zip.file('word/document.xml', (await zip.file('word/document.xml')!.async('string')).replace('<w:sectPr>', '<w:p><w:r><w:t>Моя приписка</w:t></w:r></w:p><w:sectPr>'));
    fs.writeFileSync(file, await zip.generateAsync({ type: 'nodebuffer' }));
    r = await call('POST', `${B}/made/${mine.id}/update`, {});
    const after = await textOf(fs.readFileSync(file));
    say('обновлено значение, приписка на месте', r.body.ok && after.includes('15') && after.includes('Моя приписка'), [r.body, after]);
    say('после обновления данные те же', (await state()).state === 'ok', await state());
    // Переписанное руками значение не трогаем
    const z2 = await JSZip.loadAsync(fs.readFileSync(file));
    z2.file('word/document.xml', (await z2.file('word/document.xml')!.async('string')).replace('>15<', '>15 (по месту)<'));
    fs.writeFileSync(file, await z2.generateAsync({ type: 'nodebuffer' }));
    await raw.componentElement.update({ where: { id: 'e-fan' }, data: { overrides: JSON.stringify({ 'Двигатель||Мощность': '18' }) } });
    r = await call('POST', `${B}/made/${mine.id}/update`, {});
    say('переписанное человеком осталось', r.body.ok && (await textOf(fs.readFileSync(file))).includes('15 (по месту)'), r.body);
    await call('PUT', `${B}/links`, { from: 'el:e-cab', to: ['el:e-fan'] });
    st = await state();
    say('изменился состав строк', st.reshaped && st.state === 'changed', st);
    r = await call('POST', `${B}/made/${mine.id}/update`, {});
    say('правленый файл с другим составом не затирается', !r.body.ok && r.body.beside, r.body);
    r = await call('POST', `${B}/made/${mine.id}/beside`, {});
    say('новый рядом, прежний цел', r.body.row?.status === 'made' && r.body.row.name === 'Паспорт ШУ-01 ПР-07 (2).docx' && fs.existsSync(file), r.body);
    await call('PUT', `${B}/made/${mine.id}/issued`, { on: true });
    say('выданный не меняется', (await state()).state === 'issued' && !(await call('POST', `${B}/made/${mine.id}/update`, {})).body.ok);
    fs.rmSync(file);
    say('файл убрали', (await state()).state === 'gone');

    // ── Правка шаблона в редакторе ──
    const at = `root=lk-templates&path=${encodeURIComponent(`P1/${tpl.id}/x.docx`)}`;
    const open = await call('GET', `/api/office/disk/open?${at}`);
    const sha = open.headers.get('x-file-sha256')!;
    say('редактор открывает шаблон', open.status === 200 && decodeURIComponent(open.headers.get('x-file-name')!) === 'Паспорт шкафа.docx' && open.bytes.equals(src), open.status);
    const z3 = await JSZip.loadAsync(open.bytes);
    z3.file('word/document.xml', (await z3.file('word/document.xml')!.async('string')).replace('Шкаф ', 'Щит '));
    const edited = await z3.generateAsync({ type: 'nodebuffer' });
    const bin = { 'content-type': 'application/octet-stream', 'x-base-sha256': sha };
    say('без права правка не пишется', (await call('PUT', `/api/office/disk/content?${at}`, edited, { ...bin, 'x-who': 'reader' })).status === 403);
    r = await call('PUT', `/api/office/disk/content?${at}`, edited, bin);
    say('правка легла в базу новой редакцией', r.status === 200 && (await call('GET', `${B}/${tpl.id}`)).body.template.rev === 2 && (await call('GET', `${B}/${tpl.id}/file`)).bytes.equals(edited), r.body);
    say('код ИИ правленому файлу больше не соответствует', (await call('GET', `${B}/${tpl.id}`)).body.template.hasScript === false);
    r = await call('PUT', `/api/office/disk/content?${at}`, src, bin);
    say('правка со старой редакции не затирает новую', r.status === 409 && r.body.code === 'CHANGED', r.body);
    const revs = (await call('GET', `${B}/${tpl.id}/revisions`)).body.revisions;
    say('прежняя редакция на месте', revs.length === 2 && revs[0].current, revs);
    r = await call('POST', `${B}/${tpl.id}/revisions/1`, {});
    say('возврат редакции', r.body.template?.rev === 3 && (await call('GET', `/api/office/disk/open?${at}`)).bytes.equals(src), r.body);

    await call('DELETE', `${B}/${tpl.id}`);
    say('шаблон в корзине не заполняется', (await call('POST', `${B}/${tpl.id}/make`, { keys: ['el:e-cab'], folder })).status === 409 && (await call('POST', `${B}/${tpl.id}/restore`, {})).status === 200);
    say('окна узнают об изменениях', events.includes('blanks:changed'));
    r = await call('POST', `${B}/script`, { text: PASSPORT });
    say('код из чата сразу показывает страницу', !!r.body.script && r.body.sketch?.body.length > 2, r.body.error);
    say('задание для чата без значений проекта', (() => true)() && !(await call('POST', `${B}/prompt`, {})).body.text.match(/ШУ-01|ПР-07|600×400/));

    await deleteProjectData(raw, 'P1', async () => {});
    say('с проектом уходят его шаблоны, записи и связи', (await Promise.all(['blankDocTemplate', 'blankDocBody', 'blankMade', 'positionLink'].map((m) => raw[m].count()))).every((n) => n === 0));
  } finally { server.close(); }
}

(async () => {
  const { bootstrapLocalDatabase } = await import('../server/databaseBootstrap.js');
  const { buildDatabaseClient } = await import('../server/databaseClient.js');
  const { upgradeMysqlSchema } = await import('../server/mysqlSchema.js');
  const { setDialect } = await import('../server/ddl.js');
  const { PrismaClient } = require('../prisma-clients/client-sqlite');
  const { PrismaBetterSqlite3 } = require('@prisma/adapter-better-sqlite3');
  const file = path.join(dir, 'db.sqlite');
  const raw = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: `file:${file}` }) });
  try {
    setDialect('sqlite');
    await bootstrapLocalDatabase(file, raw, fs.readFileSync('prisma/schema.prisma', 'utf8'), () => {});
    await suite('SQLite', raw);
  } finally { await raw.$disconnect(); }
  for (const address of fixtureServers()) {
    const fixture = await makeFixture(address);
    const client = buildDatabaseClient('REMOTE', fixture.url, { load: require, sqliteAdapter: () => { throw Error('SQLite'); }, selectDialect: (d: any) => setDialect(d) } as any) as any;
    try { await upgradeMysqlSchema(client, fs.readFileSync(NEW_DB_FILE, 'utf8')); await suite(fixture.label, client); }
    finally { await client.$disconnect(); await fixture.drop(); }
  }
  fs.rmSync(dir, { recursive: true, force: true });
  console.log(`blank-server: ${total - failed} из ${total}`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
