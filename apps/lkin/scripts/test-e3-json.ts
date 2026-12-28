/**
 * «Выгрузка» в E3: из чего собираются файлы установок (src/lib/e3Scheme.ts), настройки за проектом
 * (e3/jsonSettings.ts) и маршрут записи (server/routes/e3Json.ts): права, правки двоих сразу, отметка о выгрузке.
 *
 * Запуск: npx tsx scripts/test-e3-json.ts
 */
import assert from 'node:assert/strict';
import express from 'express';
import { applyJsonPatch, emptyJsonDoc, JSON_DEFAULTS, readJsonDoc, type JsonDoc } from '../e3/jsonSettings';
import type { E3Solution, E3SolutionBook } from '../e3/solutionTypes';
import { buildScheme, optionsFor } from '../src/lib/e3Scheme';
import { tagListText } from '../src/lib/e3Files';
import { setBroadcaster, setPrisma } from '../server/context';
import { registerE3JsonRoutes } from '../server/routes/e3Json';
import { WRITE_EXEMPTIONS } from '../server/permRoutes';

let n = 0;
const ok = (name: string, value: unknown, detail?: unknown) => { n++; assert.ok(value, `${name}${detail === undefined ? '' : `: ${JSON.stringify(detail)}`}`); };
const eq = (name: string, got: unknown, want: unknown) => { n++; assert.deepStrictEqual(got, want, name); };

const sol = (id: string, mainClass: string, name: string, more: Partial<E3Solution> = {}): E3Solution => ({ id, mainClass, subclass: '', short: '', name, description: '', pdf: '', e3p: '', twoLevel: false, inCad: false, items: '', symbols: '', note: '', features: {}, featuresConfirmed: true, ...more }) as E3Solution;
const book = {
  version: 1, dictionary: {}, features: [], rules: [], ioTable: [], ioRules: [],
  solutions: [sol('1', 'Фильтры', 'Фильтр_А'), sol('2', 'Вентилятор', 'Вент_ПП'), sol('3', 'Вентилятор', 'Вент_ПЧ'), sol('4', 'Клапаны', 'Клапан_А')],
  classMap: { ФИЛЬТР: ['Фильтры'], ВЕНТИЛЯТОР: ['Вентилятор'], КЛАПАН: ['Клапаны'] },
} as unknown as E3SolutionBook;
const c = (id: string, equipClass: string, sourceOrder: number, more: any = {}) => ({ id, itemCode: id, name: `Имя ${id}`, equipType: equipClass, equipClass, role: equipClass, tags: [{ identifier: `T-${id}` }], parentElementId: null, sourceOrder, line: '', specs: '{}', ...more });
const unit = (id: string, name: string, components: any[]) => ({ id, name, category: 'Установка', monoblocks: [{ name: '', components: [{ ...c(`${id}u`, 'УСТАНОВКА', 0), itemCode: '__unit__' }] }, { name: '1', components }] }) as any;
const systems = [
  unit('s2', 'A-10', [c('v2', 'ВЕНТИЛЯТОР', 1), c('f2', 'ФИЛЬТР', 2)]),
  unit('s1', 'A-2', [c('f1', 'ФИЛЬТР', 2, { line: 'supply' }), c('k1', 'КЛАПАН', 1, { line: 'supply' }), c('v1', 'ВЕНТИЛЯТОР', 3, { line: 'supply' }), c('f3', 'ФИЛЬТР', 4, { line: 'exhaust' }), c('g1', 'ШУМОГЛУШИТЕЛЬ', 5)]),
  { id: 'solo', name: 'Вентилятор отдельный', category: '', monoblocks: [{ name: '', components: [c('x', 'ВЕНТИЛЯТОР', 0)] }] } as any,
];
const build = (doc: JsonDoc, list = systems, b = book) => buildScheme(list, b, {}, doc);
const doc = (change: any): JsonDoc => { const r = applyJsonPatch(emptyJsonDoc(), change, { by: 'К', at: 'сейчас' }); if ('error' in r) throw new Error(r.error); return r.doc; };

// ── Сборка ──
{
  const s = build(emptyJsonDoc()), u = s.units[0];
  eq('Только установки, по обозначению с учётом чисел', s.units.map((x) => x.name), ['A-2', 'A-10']);
  eq('Шумоглушитель в схему не идёт', s.skipped, 1);
  eq('Две линии из расчёта', [u.result!.install.UseLine2, u.result!.columns.line1.filter(Boolean), u.result!.columns.line2.filter(Boolean)], [true, ['k1', 'f1'], ['f3']]);
  eq('Вентилятор с двумя подходящими решениями остаётся вопросом', u.missing.map((x) => [x.id, x.state]), [['v1', 'many']]);
  eq('Номер листа по порядку', s.units.map((x) => x.result!.install.SheetName), ['1', '2']);
  eq('Описание', u.result!.install.Description, 'Установка - A-2');
  ok('Служебного в файле нет', !u.text.includes('node') && JSON.parse(u.text).Line1.length === u.result!.columns.line1.length);
}
{
  const s = build(doc({ pick: { v1: '3' } })), u = s.units[0], at = u.result!.columns.line1.indexOf('v1');
  ok('Выбранное руками стоит в файле', at > 0 && u.result!.install.Line1[at].SchemaName === 'Вент_ПЧ' && u.nodes.find((x) => x.id === 'v1')!.state === 'picked' && !u.missing.length);
  const gone = { ...book, solutions: book.solutions.map((x) => (x.id === '3' ? { ...x, removed: true } : x)) } as E3SolutionBook;
  const v = build(doc({ pick: { v1: '3' } }), systems, gone).byNode.get('v1')!;
  eq('Снятое из каталога решение не уходит молча', [v.solution?.id, v.state, !!v.note], ['2', 'one', true]);
}
{
  const u = build(doc({ off: { f3: true } })).units[0];
  eq('Снятый узел не идёт, вытяжки больше нет', [u.result!.install.UseLine2, u.nodes.find((x) => x.id === 'f3')!.state], [false, 'off']);
  ok('Все сняты: файла не будет', build(doc({ off: { v2: true, f2: true } })).units[1].problem);
}
{
  const u = build(emptyJsonDoc()).units[0];
  const same = build(doc({ done: { s1: u.mark } })).units[0], moved = build(doc({ done: { s1: u.mark }, settings: { sheetFrom: 5 } })).units[0], other = build(doc({ done: { s1: u.mark }, pick: { v1: '2' } })).units[0];
  eq('Изменилась после выгрузки: только если изменилась сама установка', [same.changed, moved.changed, other.changed], [false, false, true]);
  eq('Номер листа из настроек', moved.result!.install.SheetName, '5');
}
{
  const twins = build(emptyJsonDoc(), [unit('a', 'П-1', [c('f', 'ФИЛЬТР', 1)]), unit('b', 'п-1', [c('g', 'ФИЛЬТР', 1)]), unit('c', '', [c('h', 'ФИЛЬТР', 1)]), unit('d', 'П-2', [c('i', 'ФИЛЬТР', 1)])]).units;
  eq('Повтор и пустое обозначение не выгружаются, остальные идут', twins.map((x) => [x.id, !!x.problem]), [['c', true], ['b', true], ['a', true], ['d', false]]);
}
{
  const none = build(emptyJsonDoc(), [unit('a', 'П-1', [c('v', 'ВЕНТИЛЯТОР', 1)])]).units[0];
  ok('Файл из одних начала и конца не выгружается', none.problem);
  const code = build(doc({ settings: { description: 'Схема {код}, {код}', template: 'A3_последующий', tagsInDescription: false } })).units[0].result!.install;
  eq('Описание и шаблон из настроек', [code.Description, code.Template, code.Line1.some((e) => e.Description.includes('T-'))], ['Схема A-2, A-2', 'A3_последующий', false]);
  ok('Теги узлов в описании по умолчанию', build(emptyJsonDoc()).units[0].text.includes('Тег: T-f1'));
}

{
  // Вариант «Влево» не делает выбор неоднозначным и не предлагается руками, а на вытяжке встаёт сам
  const turn = { ...book, features: [{ id: 'filter.turn', mainClass: 'Фильтры', title: 'Поворот', values: ['нет', 'да'], kind: 'layout', hint: '' }],
    solutions: [...book.solutions.map((x) => (x.id === '1' ? { ...x, features: { 'filter.turn': 'нет' } } : x)), sol('9', 'Фильтры', 'Фильтр_А_влево', { features: { 'filter.turn': 'да' } })] } as unknown as E3SolutionBook;
  const u = build(emptyJsonDoc(), systems, turn).units[0], named = (line: any[]) => line.map((e) => e.SchemaName).filter((x) => x.startsWith('Фильтр'));
  eq('Влево: приток обычный, вытяжка повёрнута', [named(u.result!.install.Line1), named(u.result!.install.Line2)], [['Фильтр_А'], ['Фильтр_А_влево']]);
  eq('Влево: руками предлагается только обычный', optionsFor(turn, 'ФИЛЬТР').map((x) => x.id), ['1']);
}

// ── Настройки ──
const bad = (change: unknown) => 'error' in applyJsonPatch(emptyJsonDoc(), change, { by: '', at: '' });
for (const x of [null, [], {}, { чужое: 1 }, { settings: { stepX: 0 } }, { settings: { stepX: '50' } }, { settings: { startX: NaN } }, { settings: { sheetFrom: 1.5 } }, { settings: { template: ' ' } }, { settings: { нет: 1 } }, { pick: { a: 5 } }, { pick: [] }, { off: { a: 'да' } }, { done: { a: null } }, { pick: { ['x'.repeat(200)]: '1' } }]) ok('Негодная правка отклонена', bad(x), x);
eq('Старая запись получает новые настройки', readJsonDoc({ version: 4, settings: { stepX: 70 } }).settings, { ...JSON_DEFAULTS, stepX: 70 });

// ── Список тегов ──
{
  const row = (code: string, state: string) => ({ code, state, brand: 'Б', spec: 'С' });
  const model: any = { rows: [row('B', 'draft'), row('A', 'ok'), row('C', 'void')], solo: false, prefix: 'П-', main: (r: any) => `М${r.code}`, own: (code: string) => `П-${code}`, name: () => 'Имя', value: (_r: any, k: string) => (k === 'type' ? 'Тип' : '') };
  eq('Теги по порядку, без снятых, черновик помечен', JSON.parse(tagListText(model)), [
    { tag: 'МA', companyTag: 'П-A', parent: null, name: 'Имя', type: 'Тип', brand: 'Б', spec: 'С', draft: false }, { tag: 'МB', companyTag: 'П-B', parent: null, name: 'Имя', type: 'Тип', brand: 'Б', spec: 'С', draft: true }]);
}

// ── Маршрут ──
async function route() {
  const rows = new Map<string, any>();
  const db: any = { appSetting: {
    findUnique: async ({ where }: any) => { await new Promise((r) => setTimeout(r, 5)); return structuredClone(rows.get(where.id) ?? null); },
    create: async ({ data }: any) => { if (rows.has(data.id)) throw Object.assign(new Error('duplicate'), { code: 'P2002' }); rows.set(data.id, { ...data }); return data; },
    updateMany: async ({ where, data }: any) => { const r = rows.get(where.id); if (!r || Object.entries(where).some(([k, v]) => r[k] !== v)) return { count: 0 }; Object.assign(r, data); return { count: 1 }; },
  } };
  db.$transaction = async (fn: any) => fn(db);
  setPrisma(db);
  const events: any[] = [];
  setBroadcaster((name: string, data: any) => { events.push([name, data]); });
  const app = express(); app.use(express.json());
  app.use((req, _res, next) => { const who = String(req.headers['x-who'] || ''); if (who) (req as any).authUser = { id: who, name: `Имя ${who}`, perms: who === 'reader' ? [] : ['e3.export'] }; next(); });
  registerE3JsonRoutes(app, (u, f) => u.perms.includes(f), { canUseProject: async (u, p) => p === 'p1' || u.id === 'boss' });
  const server = app.listen(0, '127.0.0.1'); await new Promise((r) => server.once('listening', r));
  const call = async (who: string, method = 'GET', body?: unknown, project = 'p1') => {
    const res = await fetch(`http://127.0.0.1:${(server.address() as any).port}/api/projects/${project}/e3-json`, { method, headers: { 'Content-Type': 'application/json', ...(who ? { 'x-who': who } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, body: await res.json() as any };
  };
  try {
    eq('Пустой проект: начальные настройки', (await call('kip')).body, emptyJsonDoc());
    eq('Без входа, без права, чужой проект, негодная правка', [(await call('')).status, (await call('reader')).status, (await call('reader', 'PATCH', { off: { a: true } })).status, (await call('kip', 'GET', undefined, 'p2')).status, (await call('kip', 'PATCH', { settings: { stepX: -1 } })).status], [401, 200, 403, 403, 400]);
    eq('Отказы ничего не записали', [rows.size, events.length], [0, 0]);
    const answers = await Promise.all([call('kip', 'PATCH', { pick: { a: '1' } }), call('boss', 'PATCH', { pick: { b: '2' } }), call('kip', 'PATCH', { off: { c: true } }), call('boss', 'PATCH', { settings: { stepX: 60 } })]);
    const now = (await call('kip')).body;
    eq('Четыре правки сразу: ни одна не потеряна', [answers.map((a) => a.status), now.version, now.pick, now.off, now.settings.stepX], [[200, 200, 200, 200], 4, { a: '1', b: '2' }, { c: true }, 60]);
    await call('kip', 'PATCH', { done: { s1: 'м' }, pick: { a: null }, off: { c: false } });
    const after = (await call('kip')).body;
    eq('Кто выгрузил, ставит сервер; отмена убирает запись', [after.done.s1.by, after.done.s1.mark, Number.isNaN(Date.parse(after.done.s1.at)), after.pick, after.off], ['Имя kip', 'м', false, { b: '2' }, {}]);
    eq('Другим окнам сообщено', [events.length, events[0]], [5, ['e3:changed', { entity: 'json', projectId: 'p1' }]]);
    ok('Маршрут записи внесён в таблицу прав', WRITE_EXEMPTIONS.some((r: any) => r.path.test('/api/projects/p1/e3-json') && r.method.test('PATCH')));
  } finally { server.close(); }
}
route().then(() => console.log(`✓ test-e3-json: ${n} проверок пройдено`)).catch((e) => { console.error('✗', e.message || e); process.exit(1); });
