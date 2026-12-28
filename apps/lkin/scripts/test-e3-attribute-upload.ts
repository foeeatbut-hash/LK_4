/**
 * Загрузка заполненной книги атрибутов E3: выгрузил → заполнил → загрузил →
 * значения в группе «КИП» и в следующей выгрузке; ошибки ключей; отмена; права
 * (docs/e3-integration.md, 5.5 и 9.1).
 *
 * Книга выгружается тем же кодом, что и окно (e3Columns, e3Rows,
 * buildAttributeSheets). Маршруты настоящие, база — одноразовая SQLite.
 *
 * Запуск: npx tsx scripts/test-e3-attribute-upload.ts
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import express from 'express';
import * as XLSXlib from 'xlsx';
import { setPrisma } from '../server/context';
import { bootstrapLocalDatabase } from '../server/databaseBootstrap';
import { withVersionBump } from '../server/versionBump';
import { saveChanges } from '../server/equipment/store';
import { readElements } from '../server/equipment/tree';
import { registerEquipmentRoutes } from '../server/routes/equipment';
import { registerE3AttributeUploadRoutes } from '../server/routes/e3AttributeUpload';
import { e3Columns, type E3Attribute } from '../e3/attributes';
import { buildAttributeSheets } from '../e3/attributeWorkbook';
import { kipOf, planUpload, readBook, bookAoaOf } from '../e3/attributeUpload';
import { buildExportSources } from '../src/lib/exportWorkspace';
import { e3Rows } from '../src/lib/e3Table';
import { addUnit, calcUnit } from './equipmentSeed';

const require = createRequire(__filename);

let failed = 0;
const ok = (name: string, cond: boolean, detail?: unknown) =>
  cond ? console.log('  ✓', name) : (failed++, console.error('  ✗', name, detail === undefined ? '' : JSON.stringify(detail).slice(0, 500)));

// ── Справочник: теги, характеристика, два атрибута КИП, атрибуты без «Да» ──
const attr = (name: string, o: Partial<E3Attribute>): E3Attribute => ({
  name, title: `${name} (описание)`, carrier: 'Изделие', attrClass: 'Общий', service: false, fromFlux: true,
  script: '', comment: '', source: { kind: 'none' }, classes: [], conflict: 'ask', ...o,
});
const ALL = ['ВЕНТИЛЯТОР', 'ДВИГАТЕЛЬ', 'КЛАПАН', 'ПРИВОД', 'ФИЛЬТР', 'СЕКЦИЯ'];
const BOOK: E3Attribute[] = [
  attr('GLOBAL_TAG_DEVICE_SHORT', { source: { kind: 'field', key: 'tag' }, classes: ALL }),
  attr('MOTOR_POWER', { source: { kind: 'param', name: 'Номинальная мощность' }, classes: ['ДВИГАТЕЛЬ'] }),
  attr('INST_RANGE_MIN', { attrClass: 'КИП', classes: ALL }),
  attr('SIGNAL_TYPE', { attrClass: 'КИП', classes: ALL }),
  attr('CBL_LEN', { fromFlux: false, classes: ALL }),
];

const U = '10AAA10AH001';
const colOf = (aoa: unknown[][], name: string) => (aoa[0] as string[]).indexOf(name);
const rowOf = (aoa: unknown[][], id: string) => aoa.findIndex((r, i) => i >= 2 && r[0] === id);
const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x));

async function live(raw: any) {
  setPrisma(withVersionBump(raw));
  for (const id of ['p1', 'p2']) await raw.project.create({ data: { id, name: id, code: id } });
  const unit = calcUnit(U);
  const fansOf = unit.lines[0].mono[0].blocks[1].els;
  fansOf.push({ ...clone(fansOf[0]), k: 'V02' });
  await saveChanges('p1', { changes: [addUnit(U, 1, { m: unit })], give: [], drop: [] }, { id: null, name: 'Проверка' });
  const all = () => readElements(raw, 'p1');
  const [fan1, fan2] = (await all()).filter((c) => c.equipClass === 'ВЕНТИЛЯТОР').map((c) => c.id), motor1 = (await all()).find((c) => c.equipClass === 'ДВИГАТЕЛЬ')!.id;
  // Теги новым позициям программа дала сама: здесь им только задаются понятные имена
  for (const [positionId, identifier] of [[fan1, 'ТЕСТ-001'], [fan2, 'ТЕСТ-002'], [motor1, 'ТЕСТ-003']]) await raw.tag.updateMany({ where: { projectId: 'p1', positionId }, data: { identifier, tagStatus: 'ok' } });
  const kip = async (id: string) => kipOf((await all()).find((c) => c.id === id)!.specs);

  /** Кто действует: по умолчанию администратор */
  let actor: any = { id: 'u1', name: 'Анна', role: 'ADMIN' };
  const app = express();
  app.use(express.json({ limit: '20mb' }));
  app.use((req, _res, next) => { (req as any).authUser = actor; next(); });
  registerEquipmentRoutes(app, { enforce: async () => true });
  registerE3AttributeUploadRoutes(app, { loadBook: async () => BOOK });
  const server: any = await new Promise((resolve) => { const l = app.listen(0, '127.0.0.1', () => resolve(l)); });
  const call = async (url: string, body?: unknown) => { const r = await fetch(`http://127.0.0.1:${server.address().port}/api/projects/${url}`, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}); return { status: r.status, body: await r.json() }; };
  const plan = async (sheets: unknown, project = 'p1') => (await call(`${project}/e3-attribute-upload/plan`, { sheets })).body;
  const apply = (sheets: unknown) => call('p1/e3-attribute-upload/apply', { sheets });
  const undo = (changes: unknown) => call('p1/equipment/changes', { changes });
  const systems = async () => (await call('p1/systems')).body.systems;
  const exportBook = async () => {
    const columns = e3Columns(BOOK, [], { header: 'name' });
    const table = e3Rows(buildExportSources(await systems(), []).rows('all'), BOOK, columns, { classes: [], taggedOnly: false });
    return { sheets: buildAttributeSheets({ columns, items: BOOK, rows: table.rows, mode: 'class' }), table, columns };
  };
  const versions = async () => new Map((await systems()).flatMap((s: any) => s.monoblocks.flatMap((m: any) => m.components.map((c: any) => [c.id, c.version]))));

  try {
    console.log('1. Выгрузка: столбцы КИП на листах, пока пустые');
    const out = await exportBook(), kipCol = out.columns.findIndex((c) => c.key === 'e3:INST_RANGE_MIN');
    const fans = out.sheets.find((s) => s.name === 'Вентиляторы')!;
    ok('на листе вентиляторов есть столбцы КИП и тег', colOf(fans.aoa, 'INST_RANGE_MIN') > 0 && colOf(fans.aoa, 'SIGNAL_TYPE') > 0 && colOf(fans.aoa, 'GLOBAL_TAG_DEVICE_SHORT') > 0);
    ok('столбец A — ID позиции', rowOf(fans.aoa, fan1) > 0 && rowOf(fans.aoa, fan2) > 0, fans.aoa);
    ok('данные КИП пока пусты', out.table.rows.every((r) => r.cells[kipCol] === ''));

    console.log('2. Заполнили — загрузили: значения в группе «КИП»');
    const sheets = clone(out.sheets), f = sheets.find((s) => s.name === 'Вентиляторы')!, mot = sheets.find((s) => s.name === 'Двигатели')!;
    const put = (s: any, id: string, name: string, v: string) => { s.aoa[rowOf(s.aoa, id)][colOf(s.aoa, name)] = v; };
    put(f, fan1, 'INST_RANGE_MIN', '0'); put(f, fan1, 'SIGNAL_TYPE', 'AI'); put(f, fan2, 'INST_RANGE_MIN', '-50'); put(mot, motor1, 'INST_RANGE_MIN', '4');
    put(f, fan1, 'CBL_LEN', '12'); // без «Да» — не ведётся
    put(mot, motor1, 'MOTOR_POWER', '999'); // считает программа — не перезаписывается
    const before = await versions(), planned = await plan(sheets);
    ok('план называет три позиции и четыре значения', planned.plan.writes.length === 3 && planned.plan.writes.reduce((n: number, w: any) => n + w.changes.length, 0) === 4, planned.plan);
    ok('план ничего не пишет', JSON.stringify([...before]) === JSON.stringify([...(await versions())]));
    ok('предупреждение: значение считает программа', planned.plan.notes.some((n: any) => n.code === 'flux' && n.names.includes('MOTOR_POWER')), planned.plan.notes);
    ok('предупреждение: атрибут не ведётся', planned.plan.notes.some((n: any) => n.code === 'no-yes' && n.names.includes('CBL_LEN')));
    ok('ошибок ключей нет', planned.plan.errors.length === 0, planned.plan.errors);
    const done = (await apply(sheets)).body, after = await versions();
    ok('записано три позиции', done.ok && done.written === 3 && done.undo.length === 4, done);
    ok('значения лежат в группе «КИП»', (await kip(fan1)).INST_RANGE_MIN === '0' && (await kip(fan1)).SIGNAL_TYPE === 'AI' && (await kip(fan2)).INST_RANGE_MIN === '-50' && (await kip(motor1)).INST_RANGE_MIN === '4');
    ok('прежние характеристики целы', JSON.parse((await all()).find((c) => c.id === motor1)!.specs).groups.some((g: any) => g.params.some((q: any) => q.key === 'Номинальная мощность' && q.value === '7,5')));
    ok('схема E3 видит изменение только у этих позиций', [...after].filter(([id, v]) => before.get(id) !== v).map(([id]) => id).sort().join() === [fan1, fan2, motor1].sort().join());

    console.log('3. Следующая выгрузка несёт значения КИП');
    const next = await exportBook(), nf = next.sheets.find((s) => s.name === 'Вентиляторы')!, nm = next.sheets.find((s) => s.name === 'Двигатели')!;
    ok('КИП вентиляторов в книге', nf.aoa[rowOf(nf.aoa, fan1)][colOf(nf.aoa, 'INST_RANGE_MIN')] === '0' && nf.aoa[rowOf(nf.aoa, fan2)][colOf(nf.aoa, 'INST_RANGE_MIN')] === '-50' && nf.aoa[rowOf(nf.aoa, fan1)][colOf(nf.aoa, 'SIGNAL_TYPE')] === 'AI', nf.aoa);
    ok('двигатель: КИП из группы, мощность из расчёта', nm.aoa[rowOf(nm.aoa, motor1)][colOf(nm.aoa, 'INST_RANGE_MIN')] === '4' && nm.aoa[rowOf(nm.aoa, motor1)][colOf(nm.aoa, 'MOTOR_POWER')] === '7,5', nm.aoa);
    const again = (await plan(next.sheets)).plan;
    ok('та же книга второй раз ничего не меняет', again.writes.length === 0 && again.same >= 3 && again.errors.length === 0, again);
    const empty = clone(next.sheets); put(empty.find((s) => s.name === 'Вентиляторы')!, fan1, 'INST_RANGE_MIN', '');
    ok('пустая ячейка значение не стирает', (await plan(empty)).plan.writes.length === 0);

    console.log('4. Ошибки ключей, отмена, права');
    const bad = clone(next.sheets), b = bad.find((s) => s.name === 'Вентиляторы')!, col = colOf(b.aoa, 'INST_RANGE_MIN');
    const blank = (id: string) => [id, ...Array(b.aoa[0].length - 1).fill('').map((_, j) => (j + 1 === col ? '5' : ''))];
    put(b, fan1, 'INST_RANGE_MIN', '1'); put(b, fan2, 'GLOBAL_TAG_DEVICE_SHORT', 'ТЕСТ-001'); put(b, fan2, 'INST_RANGE_MIN', '77');
    b.aoa.push(blank(''), blank('нет-такой-позиции'), [...b.aoa[rowOf(b.aoa, fan1)]]);
    const p = (await plan(bad)).plan;
    ok('строка без ID, чужой ID, чужой тег, дубль ID — ошибки', [/Нет ID/, /нет в этом проекте/, /Чужой тег/, /уже встречался/].every((re) => p.errors.some((e: any) => re.test(e.message))) && p.errors.every((e: any) => e.sheet && e.line >= 3), p.errors);
    const w = (await apply(bad)).body;
    ok('пишется только годное', w.written === 1 && (await kip(fan1)).INST_RANGE_MIN === '1' && (await kip(fan2)).INST_RANGE_MIN === '-50', w);
    ok('отмена вернула прежнее значение', (await undo(w.undo)).status === 200 && (await kip(fan1)).INST_RANGE_MIN === '0');
    const last = clone(next.sheets); put(last.find((s) => s.name === 'Вентиляторы')!, fan1, 'INST_RANGE_MIN', '10');
    const second = (await apply(last)).body;
    ok('поверх правки коллеги отмена не пишет ничего', (await undo(done.undo)).status === 409 && (await kip(fan2)).INST_RANGE_MIN === '-50');
    await undo(second.undo);
    ok('отмена первой загрузки убирает группу «КИП»', (await undo(done.undo)).status === 200 && Object.keys(await kip(fan1)).length === 0 && (await exportBook()).table.rows.every((r) => r.cells[kipCol] === ''));
    ok('книга другого проекта: каждая строка — ошибка', await plan(next.sheets, 'p2').then((x) => x.plan.errors.length === x.plan.rows && !x.plan.writes.length));
    const foreign = await plan([{ name: 'X', aoa: [['что-то', 'A'], ['', '1'], ['2', '3']] }]);
    ok('посторонний лист не читается', foreign.plan.rows === 0 && foreign.issues.length === 1, foreign);
    actor = { id: 'u2', name: 'Борис', role: 'ENGINEER', isActive: true, permissions: '{}' };
    const denied = await apply(sheets);
    ok('без права запись — 403, план доступен', denied.status === 403 && /Правка характеристик/.test(denied.body.error) && !(await kip(fan1)).INST_RANGE_MIN && !!(await plan(sheets)).plan, denied);
  } finally { await new Promise((r) => server.close(r)); }
}

(async () => {
  console.log('5. Разбор книги отдельно от базы');
  {
    const r = readBook([{ name: 'Л', aoa: [['ID позиции Flux', 'A1', 'A2'], ['Служебный', 'о1', 'о2'], ['id1', '5', ''], ['', '', ''], ['id2', '', '7']] }]);
    ok('пустая строка — хвост листа', r.rows.length === 2 && r.rows[1].line === 5 && r.rows[0].cells.A1 === '5' && !('A2' in r.rows[0].cells), r.rows);
    const p = planUpload(r, [], []);
    ok('нет справочника и позиций — все строки в ошибках, а не в тишине', p.errors.length === 2 && p.writes.length === 0);
  }

  console.log('6. Источник по типу позиции');
  {
    // GLOBAL_DEVICE_TYPE: у клапана значение считает Flux (характеристика), у привода — «нет» (его вводит инженер КИП)
    const byType = attr('GLOBAL_DEVICE_TYPE', { source: { kind: 'none' }, sourceByClass: { 'КЛАПАН': { kind: 'param', name: 'Тип привода' } }, classes: ['КЛАПАН', 'ПРИВОД'] });
    const tagAttr = attr('TAG_X', { source: { kind: 'none' }, sourceByClass: { 'КЛАПАН': { kind: 'field', key: 'tag' } }, classes: ['КЛАПАН', 'ПРИВОД'] });
    const pos = (id: string, cls: string, tag: string) => ({ id, cls, tags: [tag], label: tag, kip: {} as Record<string, string> });
    const r = readBook([{ name: 'Л', aoa: [['ID позиции Flux', 'GLOBAL_DEVICE_TYPE', 'TAG_X'], ['Служебный', 'a', 'b'], ['v1', 'SF', 'V-1'], ['p1', 'SM', 'чужой']] }]);
    const p = planUpload(r, [byType, tagAttr], [pos('v1', 'КЛАПАН', 'V-1'), pos('p1', 'ПРИВОД', 'P-1')]);
    ok('клапан: значение считает Flux — не пишется; привод — «нет», пишется в КИП', p.writes.length === 1 && p.writes[0].id === 'p1' && p.writes[0].changes.some(c => c.attr === 'GLOBAL_DEVICE_TYPE' && c.after === 'SM'), p);
    ok('тег проверяется только у типа, где источник — тег (у привода «чужой» не ошибка)', p.errors.length === 0 && !p.notes.some(n => n.code === 'no-tag'), p);
    ok('замечание «считает Flux» названо', p.notes.some(n => n.code === 'flux' && n.names.includes('GLOBAL_DEVICE_TYPE')), p.notes);
    const bad = planUpload(readBook([{ name: 'Л', aoa: [['ID позиции Flux', 'TAG_X'], ['Служебный', 'b'], ['v1', 'V-9']] }]), [tagAttr], [pos('v1', 'КЛАПАН', 'V-1')]);
    ok('у типа с тегом чужой тег — ошибка', bad.errors.length === 1 && /Чужой тег/.test(bad.errors[0].message), bad);
  }

  console.log('7. Числа книги — сами числа, а не отображаемый текст (R2E-11)');
  {
    const ws: any = XLSXlib.utils.aoa_to_sheet([['ID позиции Flux', 'INST_RANGE_MIN', 'DATE', 'TXT'], ['Служебный', '', '', ''], ['id1', 4.55, new Date(Date.UTC(2026, 11, 20)), 'AI']], { cellDates: false });
    ws['B3'].z = '0.0'; ws['B3'].w = '4.6';
    const wb = XLSXlib.utils.book_new(); XLSXlib.utils.book_append_sheet(wb, ws, 'Л');
    const back = XLSXlib.read(XLSXlib.write(wb, { type: 'array', bookType: 'xlsx' }), { type: 'array', cellNF: true });
    const aoa = bookAoaOf(back.Sheets['Л'], XLSXlib);
    ok('уставка 4,55 в ячейке с форматом «0,0» читается как «4,55», а не «4.6»', aoa[2][1] === '4,55', aoa[2]);
    ok('текст — как в ячейке', aoa[2][3] === 'AI' && aoa[0][0] === 'ID позиции Flux');
    ok('дата — как видно в ячейке, а не числом', typeof aoa[2][2] === 'string' && !/^\d+(,\d+)?$/.test(String(aoa[2][2])), aoa[2][2]);
  }

  const { PrismaClient } = require('../prisma-clients/client-sqlite');
  const { PrismaBetterSqlite3 } = require('@prisma/adapter-better-sqlite3');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lkin-kip-')), file = path.join(dir, 'db.sqlite');
  const raw = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: `file:${file}` }) });
  try { await bootstrapLocalDatabase(file, raw, fs.readFileSync('prisma/schema.prisma', 'utf8'), () => {}); await live(raw); } finally { await raw.$disconnect(); fs.rmSync(dir, { recursive: true, force: true }); }
  console.log(failed === 0 ? '\nВСЕ ТЕСТЫ ПРОЙДЕНЫ' : `\nПРОВАЛОВ: ${failed}`);
  process.exit(failed === 0 ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
