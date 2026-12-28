/**
 * Загрузка тегов из Excel, чистый расчёт: чья это строка, что в ней изменили, повторы, новые элементы, отмена не нужна.
 * Без базы и без файла. Запуск: npx tsx scripts/test-tags-excel.ts
 */
import assert from 'node:assert/strict';
import { cellTag, nameKey, NO_CHOICE, planLoad, setTags, sheetItems, type LoadChoice, type LoadPlan, type SheetBase, type SheetRow } from '../shared/tags/excel.js';
import { syncTags } from '../shared/tags/sync.js';
import { readSettings, type TagSettings } from '../shared/tags/settings.js';
import type { Position, TagRow } from '../shared/tags/types.js';

let done = 0, failed = 0;
const test = (name: string, fn: () => void) => { try { fn(); done++; console.log(`✓ ${name}`); } catch (e: any) { failed++; console.log(`✗ ${name}\n  ${String(e.message).split('\n').slice(0, 14).join('\n  ')}`); process.exitCode = 1; } };

const PREFIX = '25017-';
/** Код проекта в тег не добавляется: в проверках теги пишутся как есть */
const PLAIN = readSettings({ project: { code: false } });
const WITH_CODE = readSettings({});

// ── проект: две приточные и вытяжная, общее и изделие со своим кодом ──
const unit = (key: string, nick: string, name: string, els: Array<[string, string, string, string?]>): Position[] => {
  const u = `${key}:U`;
  return [{ id: u, parentId: null, unitId: u, letter: 'U', name, nick, order: 0 }, ...els.map(([id, letter, n, parent], i): Position => ({ id: `${key}:${id}`, parentId: parent ? `${key}:${parent}` : u, unitId: u, letter, name: n, order: i + 1 }))];
};
const POS: Position[] = [
  ...unit('A', 'П1', 'Приточная установка', [['f1', 'F', 'Фильтр'], ['f2', 'F', 'Фильтр'], ['v', 'V', 'Вентилятор'], ['m', 'M', 'Электродвигатель', 'v'], ['k', 'K', 'Клапан воздушный'], ['n', 'N', 'Нагреватель']]),
  ...unit('B', 'В1', 'Вытяжная установка', [['f', 'F', 'Фильтр'], ['v', 'V', 'Вентилятор']]),
];
let id = 0;
const BASE_ROWS = syncTags([], POS, { settings: PLAIN, prefix: PREFIX, newId: () => `t${++id}` }).rows;
/** Строки тегов проекта с заданными тегами и состояниями по номеру позиции */
const project = (tags: Record<string, string> = {}, state: Record<string, TagRow['state']> = {}, more: Record<string, Partial<TagRow>> = {}): TagRow[] =>
  BASE_ROWS.map((r) => ({ ...r, proj: tags[r.pos] ?? '', origin: tags[r.pos] ? 'hand' : '', state: state[r.pos] ?? r.state, ...more[r.pos] }) as TagRow);
const TAGS = { 'A:U': '10ABC01', 'A:f1': '10ABC01_KT10', 'A:f2': '10ABC01_KT20', 'A:v': '10ABC01_KN01', 'A:m': '10ABC01_KN01-M01', 'A:k': 'OTHER-1', 'B:U': '10DEF01', 'B:f': '10DEF01_KT10', 'B:v': '10DEF01_KN01' };

type Edit = Partial<Pick<SheetRow, 'unit' | 'name' | 'no' | 'tag' | 'id'>>;
/** Файл, как его выгружают: строки и значения на тот момент */
function sheet(rows: TagRow[], pos: Position[] = POS, s: TagSettings = PLAIN) {
  const items = sheetItems(rows, pos, s, PREFIX);
  const file: SheetRow[] = items.map((i, k) => ({ n: k + 2, unit: i.unit, name: i.name, no: i.no, tag: i.tag, id: i.pos }));
  const base: SheetBase = Object.fromEntries(items.map((i) => [i.pos, { unit: i.unit, name: i.name, no: i.no, tag: i.tag }]));
  const row = (pid: string) => { const r = file.find((x) => x.id === pid); assert(r, `нет строки ${pid}`); return r!; };
  const edit = (pid: string, e: Edit) => Object.assign(row(pid), e);
  let n = file.length + 1;
  const add = (e: Edit): SheetRow => { const r = { n: ++n, unit: '', name: '', no: '', tag: '', id: '', ...e }; file.push(r); return r; };
  return { items, file, base, row, edit, add };
}
type Sheet = ReturnType<typeof sheet>;
const plan = (f: Sheet, rows: TagRow[], c: Partial<LoadChoice> = {}, s: TagSettings = PLAIN, pos: Position[] = POS, may = true): LoadPlan => planLoad(f.file, f.base, rows, pos, s, PREFIX, { ...NO_CHOICE, ...c }, may);
const writes = (p: LoadPlan): Record<string, string> => Object.fromEntries(p.rows.filter((l) => l.kind === 'change' || l.kind === 'clear').map((l) => [l.pos, l.now]));
const line = (p: LoadPlan, n: number) => { const l = p.rows.find((x) => x.n === n && !x.follows); assert(l, `нет ответа по строке ${n}`); return l!; };
const eq = (a: unknown, b: unknown, m?: string) => assert.deepStrictEqual(a, b, m);
/** Что стоит после записи */
const after = (rows: TagRow[], p: LoadPlan) => Object.fromEntries(setTags(rows, p.rows).filter((r) => r.state !== 'void' && r.proj).map((r) => [r.pos, r.proj]));

// ── чья это строка ──
test('порядок выгрузки: установка, за ней состав; у одинаковых есть №', () => {
  const f = sheet(project(TAGS));
  eq(f.items.filter((i) => i.name === 'Фильтр' && i.unit === '10ABC01').map((i) => i.no), ['1', '2']);
  eq(f.row('A:v').no, ''); eq(f.row('A:U').name, 'Установка'); eq(f.row('A:v').unit, '10ABC01');
});
test('файл без правок ничего не меняет', () => {
  const rows = project(TAGS), p = plan(sheet(rows), rows);
  eq(writes(p), {}); eq(p.counts.same, rows.length); eq(p.counts.ask + p.counts.error + p.counts.new, 0);
});
test('перемешанные строки садятся на свои позиции', () => {
  const rows = project(), f = sheet(rows);
  for (const r of f.file) r.tag = `T-${r.id.replace(':', '-').toUpperCase()}`;
  f.file.reverse(); f.file.push(...f.file.splice(0, 4));
  const w = writes(plan(f, rows));
  eq(w, Object.fromEntries(rows.map((r) => [r.pos, `T-${r.pos.replace(':', '-').toUpperCase()}`])));
});
test('скрытые номера съехали на строку: теги всё равно встают по установке, названию и №', () => {
  const rows = project(), f = sheet(rows), want: Record<string, string> = {};
  for (const r of f.file) { r.tag = `T-${r.id.replace(':', '-').toUpperCase()}`; want[r.id] = r.tag; }
  const ids = f.file.map((r) => r.id);
  f.file.forEach((r, i) => { r.id = ids[(i + 1) % ids.length]; });
  eq(writes(plan(f, rows)), want);
});
test('номеров нет вовсе (чужой файл): установка + название + №, без № у двух одинаковых вопрос', () => {
  const rows = project(TAGS), f = sheet(rows);
  f.base = {}; f.file.length = 0;
  const a = f.add({ unit: '10ABC01', name: 'вентилятор', tag: 'NEW-V' }), b = f.add({ unit: '10ABC01', name: 'Фильтр', no: '2', tag: 'NEW-F2' }), c = f.add({ unit: '10ABC01', name: 'Фильтр', tag: 'NEW-F?' });
  const p = plan(f, rows);
  eq([line(p, a.n).pos, line(p, b.n).pos, line(p, c.n).kind, line(p, c.n).ask], ['A:v', 'A:f2', 'ask', 'which']);
  eq(line(p, c.n).pick!.map((x) => x.pos), ['A:f1', 'A:f2']);
});
test('ответ на «который из них» и раскладка по порядку', () => {
  const rows = project(TAGS), f = sheet(rows);
  f.base = {}; f.file.length = 0;
  const a = f.add({ unit: '10ABC01', name: 'Фильтр', tag: 'Q-1' }), b = f.add({ unit: '10ABC01', name: 'Фильтр', tag: 'Q-2' });
  eq(writes(plan(f, rows, { rows: { [a.n]: 'A:f2', [b.n]: 'A:f1' } })), { 'A:f2': 'Q-1', 'A:f1': 'Q-2' });
  eq(writes(plan(f, rows, { order: true })), { 'A:f1': 'Q-1', 'A:f2': 'Q-2' });
  const p = plan(f, rows, { rows: { [a.n]: 'B:f' } });
  eq(line(p, a.n).kind, 'ask', 'ответ не из предложенных не принимается');
});
test('установку узнают по тегу проекта, тегу компании с кодом и без, обозначению и прежнему тегу', () => {
  const rows = project(TAGS, {}, { 'A:U': { old: '10OLD01' } }), code = rows.find((r) => r.pos === 'A:U')!.code;
  for (const what of ['10ABC01', '10abc01', `${PREFIX}${code}`, code, 'П1', 'п1', '10OLD01']) {
    const f = sheet(rows); f.base = {}; f.file.length = 0;
    const r = f.add({ unit: what, name: 'Вентилятор', tag: 'NEW-V' }), p = plan(f, rows);
    eq([what, line(p, r.n).pos], [what, 'A:v']);
  }
  const f = sheet(rows); f.base = {}; f.file.length = 0;
  const r = f.add({ unit: '10ZZZ99', name: 'Вентилятор', tag: 'NEW-V' });
  eq([line(plan(f, rows), r.n).kind, writes(plan(f, rows))], ['error', {}]);
});
test('тег установки с кодом проекта узнают и без кода', () => {
  const rows = project({ 'A:U': `${PREFIX}10ABC01` }), f = sheet(rows, POS, WITH_CODE); f.base = {}; f.file.length = 0;
  const r = f.add({ unit: '10ABC01', name: 'Вентилятор', tag: 'NEW-V' }), p = plan(f, rows, {}, WITH_CODE);
  eq([line(p, r.n).pos, line(p, r.n).now], ['A:v', `${PREFIX}NEW-V`]);
});
test('одно обозначение у двух установок: не угадываем', () => {
  const rows = project(TAGS, {}, { 'B:U': { nick: 'П1' } }), f = sheet(rows); f.base = {}; f.file.length = 0;
  const r = f.add({ unit: 'П1', name: 'Вентилятор', tag: 'NEW-V' }), p = plan(f, rows);
  eq([line(p, r.n).kind, line(p, r.n).pos], ['error', ''], `обозначение «П1» у двух установок, а строка записана на ${line(p, r.n).pos}`);
});
test('одну позицию две строки не получают', () => {
  const rows = project(TAGS), f = sheet(rows);
  const a = f.add({ unit: '10ABC01', name: 'Вентилятор', tag: 'NEW-V' }), p = plan(f, rows);
  eq(line(p, a.n).kind, 'error'); eq(writes(p), {});
});
test('название в строке поправили (опечатка), номер и остальное на месте: та же позиция', () => {
  const rows = project(TAGS), f = sheet(rows);
  f.edit('A:v', { name: 'Вентилятор приточный', tag: 'NEW-V' });
  eq(writes(plan(f, rows))['A:v'], 'NEW-V');
});
test('в строке сменили название на другой элемент: по скрытому номеру не пишем (номер верен только при прежних названии и №)', () => {
  const rows = project(TAGS), f = sheet(rows), r = f.edit('A:v', { name: 'Датчик давления', tag: '10ABC01_CP01' });
  const p = plan(f, rows);
  eq([line(p, r.n).kind, line(p, r.n).pos], ['new', ''], `строка «Датчик давления» записана как ${line(p, r.n).kind} позиции ${line(p, r.n).pos} (это вентилятор)`);
});

// ── значение ячейки ──
test('пустая ячейка не значит ничего', () => {
  const rows = project(TAGS), f = sheet(rows);
  for (const r of f.file) r.tag = '';
  const p = plan(f, rows); eq(writes(p), {}); eq(p.counts.error + p.counts.ask, 0);
});
test('СНЯТЬ снимает тег, и правило его не возвращает', () => {
  const rows = project(TAGS), f = sheet(rows);
  f.edit('A:v', { tag: ' снять ' });
  const p = plan(f, rows);
  eq(writes(p), { 'A:v': '' });
  const s = readSettings({ project: { mode: 'rule', code: false, parts: { V: { on: true, letters: 'KN' }, N: { on: true, letters: 'KC' } } } }), put = setTags(rows, p.rows), again = syncTags(put, POS, { settings: s, prefix: PREFIX, newId: () => 'x' });
  eq(again.rows.find((r) => r.pos === 'A:v')!.proj, '');
  assert(again.rows.find((r) => r.pos === 'A:n')!.proj, 'остальным без тега правило его даёт');
});
test('_KT10 дополняется тегом установки', () => {
  const rows = project({ 'A:U': '10ABC01' }), f = sheet(rows);
  f.edit('A:f1', { tag: '_KT10' });
  eq(writes(plan(f, rows)), { 'A:f1': '10ABC01_KT10' });
});
test('_KT10 берёт НОВЫЙ тег установки из того же файла', () => {
  const rows = project({ 'A:U': '10ABC01' }), f = sheet(rows);
  f.edit('A:U', { tag: '10ABC02' }); f.edit('A:f1', { tag: '_KT10' });
  f.file.reverse();
  eq(writes(plan(f, rows)), { 'A:U': '10ABC02', 'A:f1': '10ABC02_KT10' });
});
test('_KT10 при снятии тега установки тем же файлом: старым тегом не дополняется', () => {
  const rows = project({ 'A:U': '10ABC01' }), f = sheet(rows);
  f.edit('A:U', { tag: 'СНЯТЬ' }); const r = f.edit('A:f1', { tag: '_KT10' });
  const p = plan(f, rows);
  eq([line(p, r.n).kind, writes(p)['A:f1']], ['error', undefined]);
});
test('_KT10 без тега у установки: ошибка', () => {
  const rows = project(), f = sheet(rows), r = f.edit('A:f1', { tag: '_KT10' });
  const p = plan(f, rows, {}, PLAIN);
  if (writes(p)['A:f1'] !== undefined) eq(writes(p)['A:f1'].startsWith(PREFIX), true, 'дополнять можно только тегом установки');
  else eq(line(p, r.n).kind, 'error');
});
test('похожие русские буквы становятся латинскими с пометкой, другие русские — ошибка', () => {
  eq(cellTag('10АВС01 _КТ10', '', PLAIN, PREFIX), { tag: '10ABC01_KT10', note: 'Русские буквы заменены латинскими', bad: '' });
  const rows = project(), f = sheet(rows), a = f.edit('A:v', { tag: '10abc01_kn01' }), b = f.edit('B:v', { tag: '10ЖУК01' }), c = f.edit('A:k', { tag: '10АВС01' });
  const p = plan(f, rows);
  eq([line(p, a.n).now, line(p, a.n).why, line(p, b.n).kind, line(p, c.n).now, line(p, c.n).why], ['10ABC01_KN01', '', 'error', '10ABC01', 'Русские буквы заменены латинскими']);
});
test('недопустимые знаки и слишком длинный тег', () => {
  for (const t of ['A/B', 'A#B', 'A|B', 'A"B', '-AB', 'A'.repeat(101)]) assert(cellTag(t, '', PLAIN, PREFIX).bad, t);
  assert(!cellTag('10ABC01_KN01-M01', '', PLAIN, PREFIX).bad);
});

// ── три значения: при выгрузке, в файле, в программе ──
const later = (tags: Record<string, string>) => project({ ...TAGS, ...tags });
test('нетронутая ячейка ничего не меняет, хотя коллега тег уже изменил', () => {
  const f = sheet(project(TAGS)), now = later({ 'A:v': 'COLLEAGUE-1' });
  const p = plan(f, now); eq(writes(p), {}); eq(line(p, f.row('A:v').n).kind, 'same');
});
test('нетронутая ячейка: коллега снял тег — он не возвращается', () => {
  const f = sheet(project(TAGS)), now = later({ 'A:v': '' });
  eq(writes(plan(f, now)), {});
});
test('нетронутая ячейка не затирает коллегу и тогда, когда скрытые номера съехали', () => {
  const f = sheet(project(TAGS)), ids = f.file.map((r) => r.id);
  f.file.forEach((r, i) => { r.id = ids[(i + 1) % ids.length]; });
  eq(writes(plan(f, later({ 'A:v': 'COLLEAGUE-1' }))), {});
});
test('изменили оба: вопрос, пока не ответят «из файла» или «как в программе»', () => {
  const f = sheet(project(TAGS)), r = f.edit('A:v', { tag: 'MINE-1' }), now = later({ 'A:v': 'COLLEAGUE-1' });
  const p = plan(f, now);
  eq([line(p, r.n).kind, line(p, r.n).ask, writes(p)], ['ask', 'clash', {}]);
  eq(writes(plan(f, now, { rows: { [r.n]: 'file' } })), { 'A:v': 'MINE-1' });
  eq([writes(plan(f, now, { rows: { [r.n]: 'base' } })), line(plan(f, now, { rows: { [r.n]: 'base' } }), r.n).kind], [{}, 'same']);
  eq(writes(plan(f, now, { rows: { [r.n]: 'skip' } })), {});
});
test('коллега поставил то же, что и в файле: писать нечего', () => {
  const f = sheet(project(TAGS)); f.edit('A:v', { tag: 'MINE-1' });
  const p = plan(f, later({ 'A:v': 'MINE-1' })); eq([writes(p), p.counts.ask], [{}, 0]);
});
test('нетронутая ячейка с тегом, который проверка не пропустила бы, не становится ни правкой, ни ошибкой', () => {
  const rows = project({ 'A:v': '10ABC01/1', 'B:v': 'Abc-1' }), p = plan(sheet(rows), rows);
  eq([p.counts.error, writes(p)], [0, {}]);
});

// ── повторы по итогу всего файла ──
test('поменяться тегами и по кругу втроём можно', () => {
  const rows = project(TAGS);
  let f = sheet(rows); f.edit('A:v', { tag: TAGS['B:v'] }); f.edit('B:v', { tag: TAGS['A:v'] });
  eq(writes(plan(f, rows)), { 'A:v': TAGS['B:v'], 'B:v': TAGS['A:v'] });
  f = sheet(rows); f.edit('A:v', { tag: TAGS['B:v'] }); f.edit('B:v', { tag: TAGS['A:k'] }); f.edit('A:k', { tag: TAGS['A:v'] });
  const p = plan(f, rows); eq(p.counts.error, 0); eq(writes(p), { 'A:v': TAGS['B:v'], 'B:v': TAGS['A:k'], 'A:k': TAGS['A:v'] });
});
test('повтор: ошибка в обеих строках, хорошие строки грузятся', () => {
  const rows = project(TAGS), f = sheet(rows);
  const a = f.edit('A:v', { tag: 'DUP-1' }), b = f.edit('B:v', { tag: 'DUP-1' }), c = f.edit('A:n', { tag: 'GOOD-1' }), d = f.edit('A:k', { tag: TAGS['B:f'] });
  const p = plan(f, rows);
  eq([a, b, c, d].map((r) => line(p, r.n).kind), ['error', 'error', 'change', 'error']);
  eq(writes(p), { 'A:n': 'GOOD-1' });
});
test('каскад: хотел тег того, чья правка не прошла, — тоже ошибка', () => {
  const rows = project(TAGS), f = sheet(rows);
  const b = f.edit('B:v', { tag: 'РУССКИЙ-Ж' }), a = f.edit('A:v', { tag: TAGS['B:v'] }), c = f.edit('A:k', { tag: TAGS['A:v'] }), g = f.edit('A:n', { tag: 'GOOD-1' });
  const p = plan(f, rows);
  eq([a, b, c, g].map((r) => line(p, r.n).kind), ['error', 'error', 'error', 'change']);
  eq(writes(p), { 'A:n': 'GOOD-1' });
});
test('тег снятой позиции и тег компании другой позиции занять нельзя', () => {
  const rows: TagRow[] = [...project(TAGS), { ...BASE_ROWS[0], id: 'gone', pos: 'X', code: 'U009', state: 'void', proj: 'DEAD-1' }];
  const other = rows.find((r) => r.pos === 'B:v')!.code, f = sheet(rows), a = f.edit('A:v', { tag: 'DEAD-1' }), b = f.edit('A:k', { tag: PREFIX + other });
  const p = plan(f, rows);
  eq([line(p, a.n).kind, line(p, b.n).kind, writes(p)], ['error', 'error', {}]);
});
test('свой тег компании можно вписать тегом проекта', () => {
  const rows = project(), code = rows.find((r) => r.pos === 'A:v')!.code, f = sheet(rows), r = f.edit('A:v', { tag: PREFIX + code });
  const p = plan(f, rows);
  eq(line(p, r.n).kind, 'change', line(p, r.n).why);
});

// ── выданные и утверждённые ──
test('выданный тег не меняется и не снимается', () => {
  const rows = project(TAGS, { 'A:v': 'out', 'A:k': 'out' }), f = sheet(rows), a = f.edit('A:v', { tag: 'NEW-1' }), b = f.edit('A:k', { tag: 'СНЯТЬ' });
  const p = plan(f, rows, { approved: true });
  eq([line(p, a.n).kind, line(p, b.n).kind, writes(p)], ['error', 'error', {}]);
});
test('утверждённый с тегом проекта: только с разрешения и становится черновиком', () => {
  const rows = project(TAGS, { 'A:v': 'ok' }), f = sheet(rows), r = f.edit('A:v', { tag: 'NEW-1' });
  const p = plan(f, rows);
  eq([line(p, r.n).kind, line(p, r.n).ask, writes(p), p.approved], ['ask', 'approved', {}, 1]);
  const yes = plan(f, rows, { approved: true });
  eq([writes(yes), setTags(rows, yes.rows).find((x) => x.pos === 'A:v')!.state], [{ 'A:v': 'NEW-1' }, 'draft']);
});
test('утверждённый без тега проекта получает его и остаётся утверждённым', () => {
  const rows = project({}, { 'A:v': 'ok' }), f = sheet(rows); f.edit('A:v', { tag: 'NEW-1' });
  const p = plan(f, rows);
  eq([writes(p), setTags(rows, p.rows).find((x) => x.pos === 'A:v')!.state], [{ 'A:v': 'NEW-1' }, 'ok']);
});

// ── состав идёт за установкой ──
test('сменили тег установки: состав с тем же началом идёт следом, чужое начало остаётся', () => {
  const rows = project({ ...TAGS, 'A:n': '10ABC011_KC10' }), f = sheet(rows); f.edit('A:U', { tag: '10ABC02' });
  const p = plan(f, rows);
  eq(writes(p), { 'A:U': '10ABC02', 'A:f1': '10ABC02_KT10', 'A:f2': '10ABC02_KT20', 'A:v': '10ABC02_KN01', 'A:m': '10ABC02_KN01-M01' });
  eq(p.follows, 4);
  const no = plan(f, rows, { follow: false }); eq([writes(no), no.follows], [{ 'A:U': '10ABC02' }, 4]);
});
test('своя строка элемента в файле сильнее, чем «вслед за установкой»', () => {
  const rows = project(TAGS), f = sheet(rows); f.edit('A:U', { tag: '10ABC02' }); f.edit('A:v', { tag: 'OWN-V' }); f.edit('A:f1', { tag: 'СНЯТЬ' });
  const w = writes(plan(f, rows));
  eq([w['A:v'], w['A:f1'], w['A:f2']], ['OWN-V', '', '10ABC02_KT20']);
});
test('строку элемента пропустили: вслед за установкой он не меняется', () => {
  const rows = project(TAGS), f = sheet(rows); f.edit('A:U', { tag: '10ABC02' });
  const b = f.edit('A:f1', { tag: 'MINE-F' });
  eq(writes(plan(f, rows, { rows: { [b.n]: 'skip' } }))['A:f1'], undefined);
});
test('тег установки не прошёл (повтор): состав за ним не идёт', () => {
  const rows = project(TAGS), f = sheet(rows), u = f.edit('A:U', { tag: TAGS['B:U'] });
  const p = plan(f, rows);
  eq(line(p, u.n).kind, 'error');
  eq(writes(p), {}, 'состав переименован по тегу, который не записан');
});
test('тег установки не прошёл: _KT10 не дополняется непринятым тегом', () => {
  const rows = project({ 'A:U': '10ABC01', 'B:U': '10DEF01' }), f = sheet(rows); f.edit('A:U', { tag: '10DEF01' }); f.edit('A:f1', { tag: '_KT10' });
  const w = writes(plan(f, rows));
  assert(w['A:f1'] === undefined || w['A:f1'] === '10ABC01_KT10', `записан ${w['A:f1']}, а установка осталась 10ABC01`);
});
test('выданный и утверждённый состав за установкой сам не идёт', () => {
  const rows = project(TAGS, { 'A:v': 'out', 'A:f1': 'ok' }), f = sheet(rows); f.edit('A:U', { tag: '10ABC02' });
  const p = plan(f, rows), w = writes(p);
  eq([w['A:v'], w['A:f1'], p.approved], [undefined, undefined, 1]);
  eq(writes(plan(f, rows, { approved: true }))['A:f1'], '10ABC02_KT10');
});

// ── новые элементы ──
test('названия нет в установке: новый элемент с буквой типа', () => {
  const rows = project(TAGS), f = sheet(rows);
  const list: Array<[string, string]> = [['Датчик температуры', 'TT'], ['Реле перепада давления', 'PDS'], ['Датчик перепада давления', 'PDT'], ['Термостат', 'TS'], ['Шумоглушитель', 'G'], ['Насос', '?'], ['Электропривод заслонки', 'M'], ['Кнопка аварийная', 'SB']];
  const added = list.map(([name], i) => f.add({ unit: '10ABC01', name, tag: `NEW-${i}` })), p = plan(f, rows);
  list.forEach(([name, letter], i) => { const l = line(p, added[i].n); if (letter === '?') return; eq([name, l.kind, l.letter, l.unitPos], [name, 'new', letter, 'A:U']); });
});
test('тип не узнан: вопрос; ответ принимается', () => {
  const rows = project(TAGS), f = sheet(rows), r = f.add({ unit: '10ABC01', name: 'Штуковина', tag: 'NEW-1' });
  const p = plan(f, rows); eq([line(p, r.n).kind, line(p, r.n).ask], ['ask', 'kind']);
  const q = plan(f, rows, { kinds: { [nameKey('Штуковина')]: 'S' } }), k = plan(f, rows, { kinds: { [nameKey('Штуковина')]: 'ZZ' } });
  eq([line(q, r.n).kind, line(q, r.n).letter, line(k, r.n).kind], ['new', 'S', 'ask']);
});
test('без права «Оборудования» новый элемент — ошибка, остальное грузится', () => {
  const rows = project(TAGS), f = sheet(rows), r = f.add({ unit: '10ABC01', name: 'Термостат', tag: 'NEW-1' }); f.edit('A:v', { tag: 'NEW-2' });
  const p = plan(f, rows, {}, PLAIN, POS, false);
  eq([line(p, r.n).kind, writes(p)], ['error', { 'A:v': 'NEW-2' }]);
});
test('новый без тега и «СНЯТЬ» у несуществующего — ошибки; повтор тега у нового — ошибка', () => {
  const rows = project(TAGS), f = sheet(rows);
  const a = f.add({ unit: '10ABC01', name: 'Термостат' }), b = f.add({ unit: '10ABC01', name: 'Увлажнитель', tag: 'СНЯТЬ' }), c = f.add({ unit: '10ABC01', name: 'Шумоглушитель', tag: TAGS['B:v'] });
  const p = plan(f, rows); eq([a, b, c].map((r) => line(p, r.n).kind), ['error', 'error', 'error']);
});
test('общее для проекта и изделие со своим кодом: элементы не добавляются', () => {
  const pos: Position[] = [...POS, { id: 'C:a', parentId: null, unitId: 'C:a', letter: 'A', name: 'Щит общий', order: 0 }, { id: 'A:own', parentId: null, unitId: 'A:own', insideId: 'A:U', letter: 'K', name: 'Клапан своего кода', order: 9 }];
  const rows = syncTags(project(TAGS), pos, { settings: PLAIN, prefix: PREFIX, newId: () => `t${++id}` }).rows, f = sheet(rows, pos);
  const own = rows.find((r) => r.pos === 'A:own')!.code;
  const a = f.add({ unit: 'Общее для проекта', name: 'Термостат', tag: 'NEW-1' }), b = f.add({ unit: PREFIX + own, name: 'Электродвигатель', tag: 'NEW-2' });
  const p = plan(f, rows, {}, PLAIN, pos);
  eq([line(p, a.n).kind, line(p, b.n).kind, writes(p)], ['error', 'error', {}]);
});
test('клеммная коробка при выключенных тегах коробок', () => {
  const rows = project(TAGS), f = sheet(rows), r = f.add({ unit: '10ABC01', name: 'Клеммная коробка', tag: 'NEW-1' });
  eq(line(plan(f, rows), r.n).kind, 'error');
});

// ── сочетания условий, от которых зависит безопасность записи ──
test('данные удалённого элемента не попадают на замену с тем же названием', () => {
  const rows = project(TAGS), f = sheet(rows), r = f.edit('A:v', { tag: 'MINE' });
  const newer = rows.map((x) => x.pos === 'A:v' ? { ...x, pos: 'new-fan' } : x);
  const p = plan(f, newer);
  eq([line(p, r.n).kind, writes(p)], ['error', {}]);
});
test('в шаблоне стёрли название элемента: его тег не получает установка', () => {
  const rows = project(TAGS), f = sheet(rows);
  const r = f.edit('A:v', { name: '', tag: 'MINE' });
  f.file = [r];
  const p = plan(f, rows);
  eq([line(p, r.n).kind, writes(p)], ['error', {}]);
});
test('сдвиг кодов и две правки одного тега: требуется явный ответ', () => {
  const f = sheet(project(TAGS)), r = f.edit('A:v', { id: 'A:k', tag: 'MINE' });
  const current = later({ 'A:v': 'OTHER' });
  eq(line(plan(f, current), r.n).ask, 'clash');
  eq(writes(plan(f, current, { rows: { [r.n]: 'file' } })), { 'A:v': 'MINE' });
});
test('установка меняется, но правка коллеги с тем же началом и ответ «оставить» сохраняются', () => {
  const f = sheet(project(TAGS));
  f.edit('A:U', { tag: 'CHANGED' });
  const r = f.edit('A:f1', { tag: 'MINE' });
  const current = later({ 'A:v': '10ABC01_OTHER', 'A:f1': '10ABC01_F' });
  const w = writes(plan(f, current, { rows: { [r.n]: 'base' } }));
  eq([w['A:U'], w['A:v'], w['A:f1'], w['A:f2']], ['CHANGED', undefined, undefined, 'CHANGED_KT20']);
});
test('каскад отклоняет установку, короткий тег и желающего занять прежний тег состава', () => {
  const rows = project(TAGS), f = sheet(rows);
  f.edit('A:U', { tag: TAGS['B:U'] });
  f.edit('A:n', { tag: '_NEW' });
  f.edit('B:f', { tag: TAGS['A:v'] });
  const p = plan(f, rows);
  eq([writes(p), p.follows, p.counts.error], [{}, 0, 3]);
});
test('при смене начала длинный дочерний тег не выходит за предел 100 знаков', () => {
  const rows = project(TAGS), f = sheet(rows);
  f.edit('A:U', { tag: 'X'.repeat(99) });
  const p = plan(f, rows);
  eq([p.counts.error, writes(p)], [4, { 'A:U': 'X'.repeat(99) }]);
});
test('точное имя установки сильнее чужого прежнего обозначения при любом порядке', () => {
  const rows = project(TAGS, {}, { 'A:U': { old: TAGS['B:U'] } });
  const f = sheet(rows);
  f.file.length = 0; f.base = {};
  f.add({ unit: TAGS['B:U'], name: 'Вентилятор', tag: 'RIGHT' });
  eq(writes(plan(f, rows)), { 'B:v': 'RIGHT' });
});

// ── позиции «позже» и объём ──
test('позиция «позже» стоит в файле без тега и получает его', () => {
  const pos = [...POS, { id: 'A:h', parentId: 'A:U', unitId: 'A:U', letter: 'G', name: 'Шумоглушитель', order: 20, hold: true }];
  const rows = project(TAGS), f = sheet(rows, pos), r = f.row('A:h');
  eq([r.tag, f.items.find((i) => i.pos === 'A:h')!.state], ['', 'wait']);
  r.tag = 'NEW-G';
  eq(writes(plan(f, rows, {}, PLAIN, pos)), { 'A:h': 'NEW-G' });
});
test('10 000 элементов: расчёт за разумное время', () => {
  const pos: Position[] = [];
  for (let u = 0; u < 1000; u++) pos.push(...unit(`G${u}`, `П${u}`, 'Приточная установка', Array.from({ length: 9 }, (_, i): [string, string, string] => [`e${i}`, 'F', i < 3 ? 'Фильтр' : `Элемент ${i}`])));
  const rows = syncTags([], pos, { settings: PLAIN, prefix: PREFIX, newId: () => `b${++id}` }).rows.map((r) => ({ ...r, proj: `OLD-${r.pos}`, origin: 'hand' as const }));
  let t = Date.now(); const f = sheet(rows, pos); const tb = Date.now() - t;
  for (const r of f.file) r.tag = `NEW-${r.id.replace(':', '-').toUpperCase()}`;
  f.file.reverse();
  t = Date.now(); const p = plan(f, rows, {}, PLAIN, pos); const tp = Date.now() - t;
  t = Date.now(); const set = setTags(rows, p.rows); const ts = Date.now() - t;
  console.log(`  ${f.file.length} строк: выгрузить ${tb} мс, план ${tp} мс, поставить ${ts} мс`);
  eq([p.counts.change, p.counts.error, set.length], [10000, 0, 10000]);
  assert(tp < 5000, `план ${tp} мс`);
});

console.log(`tags-excel: ${done} из ${done + failed}`);
