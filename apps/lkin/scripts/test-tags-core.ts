/** Правила «Тегов»: позиции → теги, теги проекта, пересчёт, изменение номера, проверка. Без базы. */
import assert from 'node:assert/strict';
import { syncTags, type SyncOptions } from '../shared/tags/sync.js';
import { readSettings, PROJECT_ONLY, type TagSettings } from '../shared/tags/settings.js';
import { cellsOf, fillProjectTags, matchList, mergeList, readListTable } from '../shared/tags/projectTags.js';
import { TagModel } from '../shared/tags/model.js';
import { planRename, nextFree } from '../shared/tags/rename.js';
import { renumberUnit } from '../shared/tags/renumber.js';
import { checkTags } from '../shared/tags/checks.js';
import { applyAction } from '../shared/tags/actions.js';
import type { Position, TagRow } from '../shared/tags/types.js';

let done = 0;
const test = (name: string, fn: () => void) => { try { fn(); done++; console.log(`✓ ${name}`); } catch (e: any) { console.log(`✗ ${name}\n  ${e.message}`); process.exitCode = 1; } };
let id = 0;
const S = (o: any = {}): TagSettings => readSettings(o);
const run = (rows: TagRow[], pos: Position[], o: Partial<SyncOptions> = {}) => syncTags(rows, pos, { settings: S(), prefix: '25017-', newId: () => `t${++id}`, ...o });
const unit = (key: string, letters: string, o: Partial<Position> = {}): Position[] => {
  const u = `${key}:U`, out: Position[] = [{ id: u, parentId: null, unitId: u, letter: 'U', name: 'Приточная установка', nick: key, order: 0, brand: 'ВЕРОСА-500', ...o }];
  let head = u;
  letters.split(' ').forEach((l, i) => {
    const kid = l[0] === '.', p: Position = { id: `${key}:${i}${l}`, parentId: kid ? head : u, unitId: u, letter: l.replace('.', ''), order: i + 1, brand: `${l} марка` };
    if (!kid) head = p.id;
    out.push(p);
  });
  return out;
};
const codes = (rows: TagRow[]) => rows.filter((r) => r.state !== 'void').map((r) => r.code).sort();
const by = (rows: TagRow[], code: string) => { const r = rows.find((x) => x.code === code && x.state !== 'void'); assert(r, `нет ${code}`); return r!; };
const set = (rows: TagRow[], state: TagRow['state']) => rows.map((r) => ({ ...r, state }));

const P1 = unit('П1', 'K .M F .PDS F .PDS N V .M .UZ TT');
test('позиции сразу получают черновики деревом установка → агрегат → деталь', () => {
  const r = run([], P1);
  assert.deepEqual(codes(r.rows), ['U001', 'U001-F01', 'U001-F01-PDS01', 'U001-F02', 'U001-F02-PDS01', 'U001-K01', 'U001-K01-M01', 'U001-N01', 'U001-TT01', 'U001-V01', 'U001-V01-M01', 'U001-V01-UZ01']);
  assert(r.rows.every((x) => x.state === 'draft' && !x.proj)); assert.equal(r.made, 12);
});
test('повторная загрузка ничего не меняет', () => { const a = run([], P1), b = run(a.rows, P1); assert.deepEqual(b.rows, a.rows); assert.equal(b.made + b.removed + b.asked, 0); });
test('отдельные единицы, общее для проекта и отложенное', () => {
  const pos: Position[] = [
    { id: 'v', parentId: null, unitId: 'v', letter: 'V' }, { id: 'vm', parentId: 'v', unitId: 'v', letter: 'M' }, { id: 'k', parentId: null, unitId: 'k', letter: 'K' },
    { id: 'a', parentId: null, unitId: 'a', letter: 'A' }, { id: 'h', parentId: null, unitId: 'h', letter: 'Z', hold: true }, { id: 'hm', parentId: 'h', unitId: 'h', letter: 'M' },
    { id: 'q', parentId: null, unitId: 'q', letter: '?' },
  ];
  const a = run([], pos); assert.deepEqual(codes(a.rows), ['K0001', 'U000-A01', 'V0001', 'V0001-M01']);
  const b = run(a.rows, pos, { give: ['h'] }); assert(codes(b.rows).includes('Z0001-M01'));
  assert.deepEqual(codes(run(b.rows, pos).rows), codes(b.rows), 'данный тег не пропадает, хотя у позиции стоит «позже»');
});
test('секция без тега: реле и двигатель ставятся к соседу, термостат к нагревателю', () => {
  const u = 's:U', p = (i: string, parentId: string | null, letter: string, order: number): Position => ({ id: i, parentId, unitId: u, letter, order });
  const r = run([], [p(u, null, 'U', 0), p('c1', u, '?', 1), p('pds', 'c1', 'PDS', 2), p('f', 'c1', 'F', 3), p('c2', u, '?', 4), p('ts', 'c2', 'TS', 5), p('x', 'c2', 'X', 6), p('n', 'c2', 'N', 7)]);
  assert.deepEqual(codes(r.rows), ['U001', 'U001-F01', 'U001-F01-PDS01', 'U001-N01', 'U001-N01-TS01', 'U001-X01']);
});
test('новый фильтр в черновой установке: номера заново по ходу, реле датчика за своим фильтром', () => {
  const a = run([], P1), more = [...P1, { id: 'n1', parentId: 'П1:U', unitId: 'П1:U', letter: 'F', order: 0.5 }], b = run(a.rows, more);
  assert.equal(by(b.rows, 'U001-F01').pos, 'n1'); assert.equal(by(b.rows, 'U001-F02').old, 'U001-F01'); assert.equal(by(b.rows, 'U001-F02-PDS01').pos, by(a.rows, 'U001-F01-PDS01').pos);
});
test('в утверждённой и выданной новый элемент получает следующий номер', () => {
  for (const st of ['ok', 'out'] as const) {
    const a = set(run([], P1).rows, st), b = run(a, [...P1, { id: 'n2', parentId: 'П1:U', unitId: 'П1:U', letter: 'F', order: 0.5 }]);
    assert.equal(by(b.rows, 'U001-F03').pos, 'n2'); assert.equal(by(b.rows, 'U001-F01').state, st);
  }
});
test('исчез черновик: уходит сам и возвращается с прежним номером; утверждённый ждёт решения', () => {
  const less = P1.filter((p) => !p.id.includes('N')), a = run([], P1), b = run(a.rows, less);
  assert.equal(b.removed, 1); assert(!codes(b.rows).includes('U001-N01'));
  const c = run(b.rows, P1, { dropped: b.dropped }); assert.equal(by(c.rows, 'U001-N01').state, 'draft');
  const d = run(set(a.rows, 'ok'), less); assert.equal(by(d.rows, 'U001-N01').question, 'gone'); assert.equal(d.asked, 1);
  assert.equal(by(run(d.rows, P1).rows, 'U001-N01').question, '', 'позиция вернулась, вопроса больше нет');
});
test('исчезла вся установка: вопрос один, а не по каждой детали', () => {
  const a = set(run([], P1).rows, 'ok'), b = run(a, []); assert.equal(b.rows.filter((r) => r.question === 'gone').length, 1); assert.equal(by(b.rows, 'U001').question, 'gone');
});
test('снятый номер никому не отдаётся, пока так велит правило', () => {
  const a = run([], unit('А', 'V')).rows.map((r) => (r.code === 'U001-V01' ? { ...r, state: 'void' as const } : { ...r, state: 'ok' as const }));
  const pos = [...unit('А', ''), ...[{ id: 'v2', parentId: 'А:U', unitId: 'А:U', letter: 'V', order: 1 }]].filter((p) => p.letter);
  assert(codes(run(a, pos).rows).includes('U001-V02'));
  assert(codes(run(a, pos, { settings: S({ changes: { gone: 'free' } }) }).rows).includes('U001-V01'));
});
test('другая марка у утверждённого: вопрос, у черновика просто меняется', () => {
  const a = run([], P1), pos = P1.map((p) => (p.letter === 'V' ? { ...p, brand: 'ВОСК-71' } : p));
  assert.equal(by(run(a.rows, pos).rows, 'U001-V01').brand, 'ВОСК-71');
  const q = by(run(set(a.rows, 'ok'), pos).rows, 'U001-V01'); assert.deepEqual([q.question, q.questionTo, q.brand], ['brand', 'ВОСК-71', 'V марка']);
  assert.equal(by(run(set(a.rows, 'ok'), pos, { settings: S({ changes: { brand: 'keep' } }) }).rows, 'U001-V01').brand, 'ВОСК-71');
});
test('тип уточнили в «Оборудовании»: черновик меняет буквы вместе с деталями', () => {
  const a = run([], unit('Б', 'X .M')), pos = unit('Б', 'X .M').map((p) => (p.letter === 'X' ? { ...p, letter: 'N' } : p));
  assert.deepEqual(codes(run(a.rows, pos).rows), ['U001', 'U001-N01', 'U001-N01-M01']);
});
test('больше 999 установок: четыре цифры', () => {
  const many = Array.from({ length: 1000 }, (_, i): Position => ({ id: `u${i}`, parentId: null, unitId: `u${i}`, letter: 'U', order: i }));
  assert(codes(run([], many).rows).includes('U1000')); assert(codes(run([], many).rows).includes('U0001'));
});

test('тег проекта по правилу стоит первым, тег компании остаётся под ним', () => {
  const s = S({ project: { mode: 'rule', parts: { V: { on: true } } } }), r = run([], P1, { settings: s }), m = new TagModel(r.rows, s, '25017-');
  assert.equal(m.main(by(r.rows, 'U001')), '25017-AS-001'); assert.equal(m.main(by(r.rows, 'U001-V01')), '25017-AS-001-V01'); assert.equal(m.own('U001-V01'), '25017-U001-V01');
  assert.equal(m.main(by(r.rows, 'U001-F01')), '25017-U001-F01');
});
const SOLO = S({ project: PROJECT_ONLY }), kks = unit('10SAD60AH001', 'K F F N V .M .UZ V .M');
test('только тег проекта: части тега, детали через дефис, шаг 10', () => {
  const r = run([], kks, { settings: SOLO }), m = new TagModel(r.rows, SOLO, '25017-');
  assert.deepEqual(r.rows.map((x) => x.proj).sort(), ['10SAD60AH001', '10SAD60AH001_KA10', '10SAD60AH001_KC10', '10SAD60AH001_KN01', '10SAD60AH001_KN01-M01', '10SAD60AH001_KN01-UZ01', '10SAD60AH001_KN02', '10SAD60AH001_KN02-M01', '10SAD60AH001_KT10', '10SAD60AH001_KT20']);
  assert.deepEqual(m.parts(by(r.rows, 'U001-V01-M01')).map((p) => p.text), ['10', 'SAD60', 'AH001', 'KN01', 'M01']);
  assert(!r.rows.some((x) => m.value(x, 'main').includes('U001')));
});
test('тег, принесённый позицией, стоит сразу; русская буква в нём латинизируется', () => {
  const pos = kks.map((p) => (p.letter === 'K' ? { ...p, kks: '10SАD60AH001_KA30', name: 'Клапан' } : p)), r = run([], pos, { settings: SOLO });
  assert.equal(by(r.rows, 'U001-K01').proj, '10SAD60AH001_KA30'); assert.equal(by(r.rows, 'U001-K01').origin, 'src');
});
test('обозначение кириллицей тегом не становится, проверка говорит об этом', () => {
  const r = run([], unit('П9', 'V'), { settings: SOLO }); assert.equal(by(r.rows, 'U001').proj, '');
  assert(checkTags(new TagModel(r.rows, SOLO, '')).some((b) => /Нет тега/.test(b.text)));
});
test('настройку поменяли: черновики пересчитаны, утверждённое нет', () => {
  const a = run([], P1, { settings: S({ project: { mode: 'rule' } }) }).rows.map((r) => (r.code === 'U001' ? { ...r, state: 'ok' as const } : r));
  const b = fillProjectTags(a, S({ project: { mode: 'rule', parts: { Up: { letters: 'ZZ' } } } }), '25017-', true); assert.equal(by(b, 'U001').proj, '25017-AS-001');
});
test('список: таблица, вставка из Excel, сопоставление по порядку, несошедшееся число', () => {
  const L = readListTable([['№ п/п', 'KKS', 'Наименование'], ['1', '10SAD60AH001', 'Кондиционер'], ['1.1', '10SAD60AH001_KT10', 'Фильтр'], ['1.2', '10SAD60AH001_KT20', 'Фильтр'], ['1.3', '10SAD60AH001_KN01', 'Вентилятор'], ['1.4', '10SAD60GH101', 'Шкаф управления']]);
  assert.equal(L[1].parent, '10SAD60AH001'); assert.equal(L[4].letter, 'A');
  const s = S({ project: { ...PROJECT_ONLY, mode: 'list', list: L } }), r = run([], kks, { settings: s });
  assert.equal(by(r.rows, 'U001-F02').proj, '10SAD60AH001_KT20'); assert.equal(by(r.rows, 'U001-F02').origin, 'list');
  assert.match([...matchList(r.rows, s, '').values()][3].problem ?? '', /В расчёте 2, в списке 1/);
  assert.deepEqual(cellsOf('A;"б\nв"\nC;d'), [['A', 'б\nв'], ['C', 'd']]);
  assert.equal(mergeList([{ tag: 'A1', unit: 'П1', part: '', name: '' }], [{ tag: 'A1', unit: '', part: '', name: 'x' }])[0].unit, 'П1');
});

test('пересчёт установки: номера по ходу, выданное на месте', () => {
  const a = run([], P1).rows.map((r) => (r.code === 'U001-F01' ? { ...r, order: 99 } : r)), p = renumberUnit(a, 'U001', S().changes);
  assert.equal(by(p.rows, 'U001-F01').old, 'U001-F02'); assert(p.lines.length >= 2);
  assert.equal(renumberUnit(set(a, 'out'), 'U001', S().changes).changed, 0);
});
test('номер: обмен вместе с деталями, занятый выданным и снятым не отдаётся', () => {
  const rows = run([], P1).rows, ctx = (r: TagRow[]) => ({ rows: r, solo: false, show: (c: string) => c });
  const p = planRename(by(rows, 'U001-F01'), 2, ctx(rows)); assert(p.swap && !p.stop); assert.equal(p.rows.length, 4); assert.equal(new Set(p.rows.map((r) => r.code)).size, 4);
  const out = rows.map((r) => (r.code === 'U001-F02' ? { ...r, state: 'out' as const } : r)); assert.match(planRename(by(out, 'U001-F01'), 2, ctx(out)).stop, /уже выдан/);
  const dead = rows.map((r) => (r.code === 'U001-F02' ? { ...r, state: 'void' as const } : r)); assert.match(planRename(by(dead, 'U001-F01'), 2, ctx(dead)).stop, /снятым/);
  assert.equal(nextFree(by(rows, 'U001-F01'), ctx(rows)), 3); assert.match(planRename(by(rows, 'U001-F01'), 100, ctx(rows)).stop, /от 1 до 99/);
  const solo = run([], kks, { settings: SOLO }).rows, q = planRename(by(solo, 'U001-V01'), 2, { rows: solo, solo: true, show: (c) => c });
  assert.deepEqual(q.rows.map((r) => r.proj).sort(), ['10SAD60AH001_KN01', '10SAD60AH001_KN01-M01', '10SAD60AH001_KN02', '10SAD60AH001_KN02-M01', '10SAD60AH001_KN02-UZ01']);
});
test('настройки из чужих рук: мусор отбрасывается', () => {
  const s = S({ letters: { V: 'K' }, project: { mode: 'x', parts: { V: { letters: '<b>', digits: 99 }, QQ: {} }, list: [{ tag: 5 }] }, names: { '__proto__': 'x' } });
  assert.deepEqual(s.letters, { V: 'V', K: 'K', Z: 'Z' }); assert.equal(s.project.mode, 'late'); assert.equal(s.project.parts.V.letters, undefined); assert(!s.project.parts.QQ);
});
test('случайные изменения состава: коды не повторяются, у каждой детали есть агрегат', () => {
  let seed = 7; const rnd = (n: number) => (seed = (seed * 16807) % 2147483647) % n;
  for (const settings of [S(), S({ changes: { ok: 'flow', gone: 'free', kip: 'flow' }, project: { mode: 'rule', parts: { F: { on: true } } } }), SOLO]) {
    let pos = [...unit('A1', 'K .M F .PDS N V .M'), ...unit('A2', 'F F V .M V .M')], rows = run([], pos, { settings }).rows, dropped = {};
    for (let i = 0; i < 400; i++) {
      const k = rnd(6);
      if (k === 0) pos = pos.filter((p) => !p.parentId || rnd(9) > 0);
      if (k === 1) { const heads = pos.filter((p) => !p.parentId), u = heads[rnd(heads.length)]; pos = [...pos, { id: `r${i}`, parentId: u.id, unitId: u.id, letter: 'FKVNX'[rnd(5)], order: rnd(20), brand: 'b' }]; }
      if (k === 2) pos = pos.map((p) => (rnd(8) ? p : { ...p, order: rnd(20), brand: `m${rnd(3)}` }));
      if (k === 3) rows = rows.map((r) => (rnd(5) || r.question || r.state === 'void' ? r : { ...r, state: (['ok', 'out', 'draft'] as const)[r.state === 'out' ? 1 : rnd(3)] }));
      if (k === 4) { const r = rows[rnd(rows.length)]; if (r?.question === 'gone') { const f = new Set(new TagModel(rows, settings, '').family(r)); rows = rows.map((x) => (f.has(x) ? { ...x, state: 'void', question: '' } : x)); } }
      if (k === 5) { const r = rows[rnd(rows.length)]; if (r && r.state !== 'void' && r.state !== 'out') { const p = planRename(r, 1 + rnd(5), { rows, solo: !settings.project.company, show: (c) => c }); if (!p.stop) { const m = new Map(p.rows.map((x) => [x.id, x])); rows = rows.map((x) => m.get(x.id) ?? x); } } }
      const before = new Map(rows.map((r) => [r.id, r])), out = run(rows, pos, { settings, dropped }); rows = out.rows; dropped = out.dropped;
      const live = rows.filter((r) => r.state !== 'void'), c = live.map((r) => r.code), t = rows.map((r) => r.proj).filter(Boolean);
      assert.equal(new Set(c).size, c.length, `шаг ${i}: повтор кода`); assert.equal(new Set(t).size, t.length, `шаг ${i}: повтор тега проекта`);
      for (const r of live) { const up = r.code.split('-').slice(0, -1).join('-'); assert(!up || up === 'U000' || c.includes(up), `шаг ${i}: ${r.code} без агрегата`); }
      for (const r of live) { const w = before.get(r.id); if (w?.state === 'out') assert(r.code === w.code && r.proj === w.proj, `шаг ${i}: выданный ${w.code} изменился`); }
    }
  }
});
test('отметка актуальности ставится взятым тегам и не трогает номер и состояние', () => {
  const { rows } = run([], P1), fan = by(rows, 'U001-V01'), out = applyAction(rows, { kind: 'mark', ids: [fan.id], act: 'warning' }, S()).rows;
  assert.deepEqual(out.filter((r, i) => r !== rows[i]).map((r) => [r.code, r.state, r.act]), [['U001-V01', 'draft', 'warning']]);
});
console.log(`\nПроверок прошло: ${done}`);
