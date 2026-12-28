/**
 * «Оборудование»: состав проекта в базе. Запись, чтение, спор двух сотрудников,
 * отмена, расчёт поверх спецификации, 10 000 позиций, права, удаление проекта.
 *
 * Настоящие маршруты и база: одноразовая SQLite, а с LKIN_TEST_MYSQL ещё и временная MySQL/MariaDB.
 * Запуск: npx tsx scripts/test-equipment-units.ts
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import express from 'express';
import { applyChanges, Clash, diffState, invert, joinState, patchState, shot, splitState, stamp, toWire, type Change, type ProjectState } from '../equipment/units/docs';
import { posId } from '../equipment/units/ids';
import { positionsOf } from '../equipment/units/positions';
import { pairs } from '../equipment/units/specification.js';
import { unpack } from '../equipment/units/wire';
import { NEW_DB_FILE } from './build-mariadb-sql';
import { addSolo, addUnit, calcUnit, specSolo, specUnit } from './equipmentSeed';
import { fixtureServers, makeFixture } from './mysqlFixture';

const require = createRequire(__filename);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lkin-equip-'));
let total = 0, failed = 0;
const check = (name: string, ok: unknown, got?: unknown) => { total++; if (!ok) { failed++; console.error(`✗ ${name}${got === undefined ? '' : ` — ${JSON.stringify(got)?.slice(0, 700)}`}`); } };
const copy = <T,>(x: T): T => JSON.parse(JSON.stringify(x));
/** Правка так, как её делает окно: снимок, изменение, разница */
const edit = (S: ProjectState, fn: (S: ProjectState) => void): Change[] => { const was = shot(S); fn(S); return diffState(was, S); };
const setValue = (S: ProjectState, id: string, key: string, v: string) => { S.edits[id] = { ...S.edits[id], [key]: v }; };

function pure() {
  const uuid = (p: string, k: string) => createHash('sha1').update(`${p}\n${k}`).digest('hex');
  for (const k of ['10AAA10AH001', 'ж'.repeat(80), 'x'.repeat(55)]) { const got = posId('p', k).replace(/-/g, ''), want = uuid('p', k); check('номер позиции — SHA-1', got.slice(0, 12) === want.slice(0, 12) && got.slice(20) === want.slice(20, 32)); }
  check('отпечаток не зависит от порядка полей и пустых мест', stamp({ a: 1, b: undefined, c: [1] }) === stamp({ c: [1], a: 1 }) && stamp({ a: 1 }) !== stamp({ a: '1' }));

  const S = joinState([{ key: '10AAA10AH001', ord: 1, rev: '', doc: (addUnit('10AAA10AH001', 1, { o: specUnit('10AAA10AH001') }) as any).doc }, { key: '10AAA20AA001', ord: 2, rev: '', doc: (addSolo('10AAA20AA001', 2, { o: specSolo('10AAA20AA001') }) as any).doc }]);
  const first = copy(S), id = '10AAA10AH001/10AAA10AH001_KN01', par = 'По спецификации|Расход воздуха';
  const P = edit(S, (s) => { setValue(s, id, par, '15000'); s.rep[id] = { brand: 'ВР-7' }; s.del['10AAA10AH001/10AAA10AH001_KA10'] = 1; s.add['10AAA10AH001'] = [{ id: '10AAA10AH001/c1', l: 'PDS', name: 'Реле', brand: 'Р', g: [], bpos: '', up: '10AAA10AH001/10AAA10AH001_KT10' }]; });
  check('в разнице только то, что меняли', P.length === 4 && P.every((c) => c.op === 'set'), P);
  const list = positionsOf('p', S), by = (k: string) => list.find((p) => p.key === k)!;
  check('правка видна в позиции', by(id).spec.startsWith('15 000 м³/ч') && by(id).brand === 'ВР-7', by(id));
  check('убранное ушло, добавленное встало на своё место', !by('10AAA10AH001/10AAA10AH001_KA10') && by('10AAA10AH001/c1').parentId === by('10AAA10AH001/10AAA10AH001_KT10').id && by('10AAA10AH001/c1').from === 'cat');
  check('установка сама себе владелец', by('10AAA10AH001').parentId === null && by('10AAA10AH001').unitId === by('10AAA10AH001').id && by('10AAA10AH001').letter === 'U');
  check('отмена возвращает всё как было', stamp(patchState(S, invert(P))) === stamp(first));
  const drop = edit(S, (s) => { s.units = []; });
  check('убранная установка возвращается со всеми правками', stamp([...splitState(patchState(S, drop.length ? invert(drop) : []))]) === stamp([...splitState(patchState(first, P))]));

  // Расчёт ложится на спецификацию: код и состав остаются, характеристики из расчёта
  const T = copy(first), o = T.units[0].o, m = calcUnit('10AAA10AH001');
  T.units[0].calc = { file: m.file, m, pair: pairs(o, m, null) };
  const laid = positionsOf('p', T), fan = laid.find((p) => p.key === id)!;
  check('марка из расчёта, код из спецификации', fan.brand === 'ВСК-6' && fan.kks === '10AAA10AH001_KN01' && fan.from === 'xml', fan);
  check('из расчёта добавился двигатель на вентиляторе', laid.some((p) => p.kind === 'M' && p.parentId === fan.id), laid.map((p) => p.key));
  check('чего нет в расчёте, осталось', laid.some((p) => p.kks === '10AAA10AH001_GH01'));

  const rows = new Map(joinRows(first)); let clash = false;
  const a = edit(copy(first), (s) => setValue(s, id, par, '1')), b = edit(copy(first), (s) => setValue(s, id, par, '2')), c = edit(copy(first), (s) => setValue(s, id, 'По спецификации|Другое', '3'));
  const after = new Map([...rows, ...applyChanges(rows, a)] as any) as any;
  try { applyChanges(after, b); } catch (e) { clash = e instanceof Clash; }
  check('одно и то же значение двоим сразу не записать', clash);
  check('разные значения одной позиции сходятся', !!applyChanges(after, c).size);
  check('повтор той же правки не спорит сам с собой', !!applyChanges(after, a));
}
const joinRows = (S: ProjectState) => [...splitState(S)].map(([key, x]) => [key, { key, rev: '', ...x }] as const);

async function suite(label: string, raw: any) {
  const { setPrisma, setBroadcaster } = await import('../server/context.js');
  const { withVersionBump } = await import('../server/versionBump.js');
  const { registerEquipmentRoutes } = await import('../server/routes/equipment.js');
  const { readPositions } = await import('../server/equipment/positions.js');
  const { deleteProjectData } = await import('../server/projectDelete.js');
  const say = (name: string, ok: unknown, got?: unknown) => check(`${label}: ${name}`, ok, got);
  setPrisma(withVersionBump(raw));
  const events: Array<[string, any]> = [];
  setBroadcaster((e: string, d: any) => { events.push([e, d]); });
  for (const id of ['P1', 'P2']) await raw.project.create({ data: { id, name: id, code: id } });
  const app = express();
  app.use(express.json({ limit: '50mb' }));
  app.use((req, _res, next) => { (req as any).authUser = { id: 'u1', name: req.header('x-who') || 'Анна' }; next(); });
  registerEquipmentRoutes(app, { enforce: async (req, res) => { if (req.header('x-noimport') !== '1') return true; res.status(403).json({ error: 'нет права' }); return false; } });
  const server: any = await new Promise((resolve) => { const l = app.listen(0, '127.0.0.1', () => resolve(l)); });
  const root = `http://127.0.0.1:${server.address().port}/api/projects`;
  const get = async (p = 'P1', q = '') => joinState(unpack(await (await fetch(`${root}/${p}/equipment${q}`)).json()));
  const post = async (changes: Change[], more: any = {}, p = 'P1', headers = {}) => { const r = await fetch(`${root}/${p}/equipment/changes`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify({ changes: toWire(changes), ...more }) }); return { status: r.status, body: await r.json() }; };
  const U = '10AAA10AH001', fan = `${U}/${U}_KN01`, par = 'По спецификации|Расход воздуха';

  say('пустой проект открывается', (await get()).units.length === 0);
  say('загрузка записана', (await post([addUnit(U, 1, { o: specUnit(U) }), addSolo('10AAA20AA001', 2, { o: specSolo('10AAA20AA001') })], { op: 'one' })).status === 200);
  say('соседи узнали, что изменилось', events.some(([e, d]) => e === 'equipment:changed' && d.projectId === 'P1' && d.op === 'one' && d.keys.length === 2) && events.some(([e]) => e === 'tags:changed'));
  say('без права на ввоз файлы не загрузить', (await post([addUnit('x9', 3, { m: calcUnit('П9') })], {}, 'P1', { 'x-noimport': '1' })).status === 403);
  let A = await get(); const B = await get();
  say('прочитано то же, что записано', stamp(A.units[0].o) === stamp(specUnit(U)) && A.eq.length === 1);
  say('другой проект этого не видит', (await get('P2')).units.length === 0);
  say('в чужом проекте тот же код — другая позиция', posId('P1', U) !== posId('P2', U));

  const pa = edit(A, (s) => setValue(s, fan, par, '100')), pb = edit(B, (s) => setValue(s, `${U}/${U}_KN02`, par, '200'));
  const both = await Promise.all([post(pa), post(pb)]);
  say('двое правят одну установку одновременно, обе правки на месте', both.every((r) => r.status === 200) && (await get()).edits[fan][par] === '100' && (await get()).edits[`${U}/${U}_KN02`][par] === '200', both);
  const C = await get(), D = await get();
  const race = await Promise.all([post(edit(C, (s) => setValue(s, fan, par, '1'))), post(edit(D, (s) => setValue(s, fan, par, '2')))]);
  say('одно значение: первый записал, второму сказали', race.map((r) => r.status).sort().join() === '200,409' && /другой сотрудник/.test(race.find((r) => r.status === 409)!.body.error), race);
  say('правка отказанного не записана частью', (await post([...edit(await get(), (s) => setValue(s, `${U}/${U}_KT10`, 'а|б', '1')), { op: 'set', key: U, sec: 'edits', at: `${fan}|${par}`, was: 'нет', now: 'да' }])).status === 409 && !(await get()).edits[`${U}/${U}_KT10`]);
  const list = await readPositions(raw, 'P1');
  say('позиции для соседей', list.length === 8 && list.every((p) => /^[0-9a-f-]{36}$/.test(p.id)) && new Set(list.map((p) => p.id)).size === 8, list.length);
  const undo = edit(C, () => undefined); A = await get();
  const gone = edit(A, (s) => { s.units = []; });
  say('установку убрали и вернули отменой', undo.length === 0 && (await post(gone)).status === 200 && (await get()).units.length === 0 && (await post(invert(gone))).status === 200 && (await readPositions(raw, 'P1')).some((p) => p.id === list[1].id && p.spec === list[1].spec));
  const stale = edit(await get(), (s) => { s.units = []; }); await post(edit(await get(), (s) => { s.ok[U] = 1; }));
  say('не убрать установку, которую коллега только что правил', (await post(stale)).status === 409);
  for (const bad of [[], [{ op: 'new', key: 'a/b', ord: 1, doc: { kind: 'unit', src: { o: { els: [] } }, add: [] } }], [{ op: 'new', key: 'a', doc: {} }], [{ op: 'set', key: 'a', sec: '__proto__', at: 'x' }], [{ op: 'hm', key: 'a' }]]) say('непонятное не принимается', (await post(bad as any)).status === 400, bad);
  say('нет проекта — так и сказано', (await post([addUnit('y', 1, { o: specUnit('10BBB10AH001') })], {}, 'нет')).status === 404);

  const big: Change[] = Array.from({ length: 1430 }, (_, i) => { const code = `20BBB${10 + (i % 80)}AH${String(100 + i)}`; return addUnit(code, 10 + i, { o: specUnit(code, 1000 + i) }); });
  let t = Date.now(); const loaded = await post(big, {}, 'P2'); const tw = Date.now() - t; t = Date.now(); const L = await get('P2'); const tr = Date.now() - t;
  t = Date.now(); const pos = await readPositions(raw, 'P2'); const tp = Date.now() - t;
  t = Date.now(); const one = await post(edit(L, (s) => setValue(s, `${L.units[5].id}/${L.units[5].id}_KN01`, par, '5')), {}, 'P2'); const te = Date.now() - t;
  say('10 000 позиций', loaded.status === 200 && pos.length === 1430 * 7 && one.status === 200, [loaded, pos.length]);
  say('10 000 позиций за разумное время', tw < 15000 && tr < 4000 && te < 1500, { tw, tr, tp, te });
  console.log(`${label}: 10 010 позиций — записать ${tw} мс, открыть ${tr} мс, отдать соседям ${tp} мс, одна правка ${te} мс`);

  await deleteProjectData(raw, 'P2').catch(async () => raw.$transaction((tx: any) => deleteProjectData(tx, 'P2')));
  say('с проектом уходит его оборудование, чужое остаётся', (await raw.equipmentRecord.count({ where: { projectId: 'P2' } })) === 0 && (await raw.equipmentRecord.count({ where: { projectId: 'P1' } })) === 2);
  await new Promise((r) => server.close(r));
}

(async () => {
  pure();
  const { bootstrapLocalDatabase } = await import('../server/databaseBootstrap.js');
  const { buildDatabaseClient } = await import('../server/databaseClient.js');
  const { upgradeMysqlSchema } = await import('../server/mysqlSchema.js');
  const { setDialect } = await import('../server/ddl.js');
  const { PrismaClient } = require('../prisma-clients/client-sqlite');
  const { PrismaBetterSqlite3 } = require('@prisma/adapter-better-sqlite3');
  const file = path.join(dir, 'db.sqlite');
  const raw = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: `file:${file}` }) });
  try { setDialect('sqlite'); await bootstrapLocalDatabase(file, raw, fs.readFileSync('prisma/schema.prisma', 'utf8'), () => {}); await suite('SQLite', raw); } finally { await raw.$disconnect(); }
  for (const address of fixtureServers()) {
    const fixture = await makeFixture(address);
    const client = buildDatabaseClient('REMOTE', fixture.url, { load: require, sqliteAdapter: () => { throw Error('SQLite'); }, selectDialect: (d: any) => setDialect(d) } as any) as any;
    try { await upgradeMysqlSchema(client, fs.readFileSync(NEW_DB_FILE, 'utf8')); await suite(fixture.label, client); } finally { await client.$disconnect(); await fixture.drop(); }
  }
  fs.rmSync(dir, { recursive: true, force: true });
  console.log(`equipment-units: ${total - failed} из ${total}`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
