/**
 * «Теги» в базе: теги появляются вслед за «Оборудованием», действия, настройки, двое сразу,
 * прежние теги и чужие данные в них, код проекта, 10 000 тегов, удаление проекта.
 *
 * Настоящие маршруты и база: одноразовая SQLite, а с LKIN_TEST_MYSQL ещё и временная MySQL/MariaDB.
 * Запуск: npx tsx scripts/test-tags-db.ts
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import express from 'express';
import type { Change } from '../equipment/units/docs';
import { posId } from '../equipment/units/ids';
import { toWire } from '../equipment/units/docs';
import { unpackRow } from '../shared/tags/wire';
import type { TagRow } from '../shared/tags/types';
import { NEW_DB_FILE } from './build-mariadb-sql';
import { addSolo, addUnit, calcUnit, specUnit } from './equipmentSeed';
import { fixtureServers, makeFixture } from './mysqlFixture';

const require = createRequire(__filename);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lkin-tags-'));
let total = 0, failed = 0;

async function suite(label: string, raw: any) {
  const say = (name: string, ok: unknown, got?: unknown) => { total++; if (!ok) { failed++; console.error(`✗ ${label}: ${name}${got === undefined ? '' : ` — ${JSON.stringify(got)?.slice(0, 900)}`}`); } };
  const { setPrisma, setBroadcaster } = await import('../server/context.js');
  const { registerEquipmentRoutes } = await import('../server/routes/equipment.js');
  const { registerProjectTagRoutes } = await import('../server/routes/projectTags.js');
  const { saveProjectCard } = await import('../server/projectCard.js');
  const { deleteProjectData } = await import('../server/projectDelete.js');
  setPrisma(raw);
  const events: Array<[string, any]> = [];
  setBroadcaster((e: string, d: any) => { events.push([e, d]); });
  for (const id of ['P1', 'P2', 'P3']) await raw.project.create({ data: { id, name: id, code: id === 'P1' ? '25017' : id } });
  for (const [id, role] of [['u1', 'ADMIN'], ['u2', 'USER']]) await raw.user.create({ data: { id, name: id === 'u1' ? 'Анна' : 'Борис', symbol: id, password: 'x', role } }).catch(() => undefined);
  const app = express();
  app.use(express.json({ limit: '50mb' }));
  app.use((req, _res, next) => { const id = req.header('x-who') || 'u1'; (req as any).authUser = { id, name: id === 'u1' ? 'Анна' : 'Борис', role: id === 'u1' ? 'ADMIN' : 'USER', isActive: true }; next(); });
  const deps = { enforce: async () => true };
  registerEquipmentRoutes(app, deps); registerProjectTagRoutes(app, deps);
  const server: any = await new Promise((resolve) => { const l = app.listen(0, '127.0.0.1', () => resolve(l)); });
  const root = `http://127.0.0.1:${server.address().port}/api/projects`;
  const call = async (method: string, url: string, body?: unknown, who = 'u1') => { const r = await fetch(root + url, { method, headers: { 'content-type': 'application/json', 'x-who': who }, body: body === undefined ? undefined : JSON.stringify(body) }); return { status: r.status, body: await r.json() }; };
  const board = async (p = 'P1') => { const b = (await call('GET', `/${p}/tag-board`)).body; return { ...b, rows: b.rows.map(unpackRow) as TagRow[] }; };
  const act = (action: unknown, p = 'P1', who = 'u1') => call('POST', `/${p}/tag-board/action`, { op: 'x1', action }, who);
  const put = (changes: Change[], more: any = {}, p = 'P1') => call('POST', `/${p}/equipment/changes`, { changes: toWire(changes), ...more });
  const live = (rows: TagRow[]) => rows.filter((r) => r.state !== 'void'), at = (rows: TagRow[], code: string) => live(rows).find((r) => r.code === code)!;
  const tag = (id: string) => raw.tag.findUnique({ where: { id } });

  say('пустой проект открывается', (await board()).rows.length === 0);
  // Тег, заведённый руками до новой программы, с закупкой и чужими ключами
  const old = await raw.tag.create({ data: { id: 'old1', projectId: 'P1', identifier: '25017-U001-F01', codeKey: '25017-u001-f01', brand: 'ручная', metadata: JSON.stringify({ mainName: 'x', procurement: { stage: 's1' }, x: 5 }) } });
  const free = await raw.tag.create({ data: { id: 'old2', projectId: 'P1', identifier: 'НАСОС-1', codeKey: 'насос-1', metadata: JSON.stringify({ mainName: 'Насос' }) } });
  const one = await put([addUnit('П1', 1, { m: calcUnit('П1') })]);
  let b = await board();
  say('расчёт загружен, черновики есть сразу', one.status === 200 && live(b.rows).map((r) => r.code).sort().join() === 'U001,U001-F01,U001-V01,U001-V01-M01' && b.rows.every((r) => r.state === 'draft'), [one, b.rows]);
  const f = await tag('old1');
  say('прежний тег с тем же кодом занял позицию: закупка и чужие ключи целы, марка из «Оборудования»', at(b.rows, 'U001-F01').id === old.id && f.brand === 'ФВК' && JSON.parse(f.metadata).procurement.stage === 's1' && JSON.parse(f.metadata).x === 5 && JSON.parse(f.metadata).mainName !== 'x', f);
  const f2 = await tag(free.id);
  say('другие прежние теги не тронуты', f2.identifier === 'НАСОС-1' && f2.tagStatus === null && f2.version === 1);
  const fan = await tag(at(b.rows, 'U001-V01').id);
  say('остальные программы видят тег, марку и наименование', fan.identifier === '25017-U001-V01' && fan.brand === 'ВСК-6' && !!JSON.parse(fan.metadata).mainName, fan);

  const ids = b.rows.map((r) => r.id);
  const ok = await act({ kind: 'approve', ids });
  say('утвердить', ok.status === 200 && ok.body.changed.length === 4 && at((await board()).rows, 'U001').state === 'ok', ok);
  say('событие для других окон несёт номер действия', events.some(([e, d]) => e === 'tags:changed' && d.projectId === 'P1' && d.by === 'x1'));
  await put([addUnit('П2', 2, { m: calcUnit('П2', 'ВСК-9') })]);
  b = await board();
  const swap = await act({ kind: 'rename', id: at(b.rows, 'U002').id, number: 1 });
  b = await board();
  say('номера двух установок поменялись местами вместе с деталями', swap.status === 200 && at(b.rows, 'U001').nick === 'П2' && at(b.rows, 'U002-F01').id === old.id && (await tag(old.id)).codeKey === '25017-u002-f01' && at(b.rows, 'U002').state === 'draft', swap);
  const race = await Promise.all([act({ kind: 'rename', id: at(b.rows, 'U001').id, number: 7 }), act({ kind: 'rename', id: at(b.rows, 'U002').id, number: 7 }, 'P1', 'u2')]);
  b = await board();
  say('двое сразу: коды не повторились', race.every((r) => r.status === 200) && new Set(live(b.rows).map((r) => r.code)).size === 8 && !!at(b.rows, 'U007'), live(b.rows).map((r) => r.code));
  say('невозможное отклонено словами', (await act({ kind: 'rename', id: at(b.rows, 'U007').id, number: 5000 })).status === 409 && (await act({ kind: 'rename', id: 'нет', number: 5 })).status === 409 && (await act({ kind: 'hm' })).status === 400);

  // Комментарии и закупка рядом
  const c1 = await call('POST', `/P1/tag-board/tags/${old.id}/comments`, { text: 'Проверить класс', act: 'warning' }, 'u2');
  const m = JSON.parse((await tag(old.id)).metadata);
  say('комментарий записан, закупка цела', c1.status === 200 && c1.body.comments[0].by === 'Борис' && c1.body.row.act === 'warning' && m.procurement.stage === 's1' && m.actuality === 'warning', c1);
  say('чужой комментарий не убрать, свой можно', (await call('DELETE', `/P1/tag-board/tags/${old.id}/comments/${c1.body.comments[0].id}`)).status === 403 && (await call('DELETE', `/P1/tag-board/tags/${old.id}/comments/${c1.body.comments[0].id}`, undefined, 'u2')).body.comments.length === 0);

  // Позиция исчезла
  await act({ kind: 'approve', ids: [at(b.rows, 'U007').id] });
  const unit = at((await board()).rows, 'U007'), key = unit.nick;
  const back = (await call('GET', `/P1/equipment?keys=${encodeURIComponent(key)}`)).body;
  const { unpack } = await import('../equipment/units/wire.js');
  const { stamp } = await import('../equipment/units/docs.js');
  const row = unpack(back)[0], gone = await put([{ op: 'drop', key, ord: 0, mark: stamp(row.doc) } as any]);
  b = await board();
  say('утверждённая установка не исчезла, появился один вопрос', gone.status === 200 && b.rows.filter((r) => r.question === 'gone').length === 1 && at(b.rows, 'U007').question === 'gone', [gone, b.rows.map((r) => [r.code, r.question])]);
  say('с вопросом не выдать', (await act({ kind: 'issue', ids: [unit.id], drafts: true })).status === 409);
  const voided = await act({ kind: 'answer', id: unit.id, answer: 'void' });
  b = await board();
  say('снятый тег остался в истории без места в списке', voided.status === 200 && !at(b.rows, 'U007') && b.rows.some((r) => r.code === 'U007' && r.state === 'void') && (await tag(unit.id)).codeKey === null, voided);

  // Черновик с приложенным: позицию убрали и вернули
  const holder = live(b.rows).find((r) => !r.code.includes('-'))!, key2 = holder.nick, kept = live(b.rows).find((r) => r.id === old.id);
  if (holder.state !== 'draft') await act({ kind: 'draft', ids: live(b.rows).map((r) => r.id) });
  const doc2 = unpack((await call('GET', `/P1/equipment?keys=${encodeURIComponent(key2)}`)).body)[0];
  await put([{ op: 'drop', key: key2, ord: 0, mark: stamp(doc2.doc) } as any]);
  const lost = await tag(old.id);
  await put([{ op: 'new', key: key2, ord: doc2.ord, doc: doc2.doc } as any]);
  b = await board();
  say('черновик ушёл вместе с позицией и вернулся с прежним номером', live(b.rows).some((r) => r.code === holder.code && r.nick === key2), live(b.rows).map((r) => r.code));
  if (kept) say('приложенное к нему не потерялось', !!lost && lost.positionId === null && JSON.parse(lost.metadata).procurement?.stage === 's1' && at(b.rows, kept.code)?.id === old.id, [lost, at(b.rows, kept.code)]);

  // Настройки
  const s1 = await board();
  const rule = { ...s1.settings, project: { ...s1.settings.project, mode: 'rule', unit: 'num' } };
  const set = await call('PUT', '/P1/tag-board/settings', { settings: rule, version: s1.version });
  b = await board();
  const u = live(b.rows).find((r) => !r.code.includes('-'))!;
  say('правило тегов проекта: тег встал первым и виден всем', set.status === 200 && /^25017-[A-Z]{2}-001$/.test(u.proj) && (await tag(u.id)).identifier === u.proj, [set, u]);
  say('устаревшие настройки не записать', (await call('PUT', '/P1/tag-board/settings', { settings: rule, version: s1.version })).status === 409);
  await saveProjectCard(raw, { projectId: 'P1', changes: { code: { was: '25017', value: '26001' } } as any, actor: { id: 'u1', name: 'Анна' } });
  say('код проекта сменили: теги пошли за ним', (await tag(u.id)).identifier === u.proj.replace('25017', '26001') && (await tag(free.id)).identifier === 'НАСОС-1');
  b = await board();
  await act({ kind: 'issue', ids: live(b.rows).map((r) => r.id), drafts: true });
  const locked = await saveProjectCard(raw, { projectId: 'P1', changes: { code: { was: '26001', value: '1' } } as any, actor: { id: 'u1', name: 'Анна' } }).then(() => '', (e) => e.message);
  say('после выдачи код проекта не меняется', /нельзя изменить/.test(locked), locked);
  const log = (await call('GET', '/P1/tag-board/log')).body.lines;
  say('журнал: свежее сверху, с именем, одно действие одной строкой', log.length > 5 && log[0].what === 'Выдан' && log[0].who === 'Анна' && log[0].tag === '4 тега', log.slice(0, 4));

  // Теги из спецификации: проект без тега компании
  await put([addUnit('10AAA10AH001', 1, { o: specUnit('10AAA10AH001') })], {}, 'P3');
  b = await board('P3');
  say('позиции принесли теги: тега компании нет нигде', b.settings.project.company === false && live(b.rows).length === 7 && live(b.rows).every((r) => r.proj.startsWith('10AAA10AH001')) && (await raw.tag.count({ where: { projectId: 'P3', identifier: { contains: 'U0' } } })) === 0, b.rows);

  // Отложенное
  const id = '10AAA20AA001';
  await put([addSolo(id, 5, { o: { ...specUnit(id).els[0], t: id, own: 'K', els: [] } }), { op: 'set', key: id, sec: 'hold', at: id, was: undefined, now: 1 } as any], {}, 'P3');
  b = await board('P3');
  const posK = posId('P3', id), wait = b.waiting;
  const give = await put([{ op: 'set', key: id, sec: 'hold', at: id, was: 1, now: undefined } as any], { give: [id] }, 'P3');
  b = await board('P3');
  say('«позже»: тега нет, пока не попросят', wait === 1 && give.status === 200 && live(b.rows).some((r) => r.pos === posK), [wait, give, b.rows.length]);

  const big: Change[] = Array.from({ length: 1430 }, (_, i) => { const code = `20BBB${10 + (i % 80)}AH${String(100 + i)}`; return addUnit(code, 10 + i, { o: specUnit(code, 1000 + i) }); });
  let t = Date.now(); const loaded = await put(big, {}, 'P2'); const tw = Date.now() - t; t = Date.now(); const B = await board('P2'); const tr = Date.now() - t;
  t = Date.now(); const all = await act({ kind: 'approve', ids: B.rows.map((r) => r.id) }, 'P2'); const ta = Date.now() - t;
  say('10 000 тегов', loaded.status === 200 && B.rows.length === 10010 && all.body.changed?.length === 10010, [loaded, B.rows.length, all.status, all.body.error]);
  t = Date.now(); const small = await act({ kind: 'draft', ids: [B.rows[5].id] }, 'P2'); const t1 = Date.now() - t;
  t = Date.now(); const bigLog = (await call('GET', '/P2/tag-board/log')).body.lines; const tl = Date.now() - t;
  say('журнал: действие над всем проектом посчитано целиком, одной строкой', bigLog.some((l: any) => l.what === 'Утверждён' && l.tag === '10 010 тегов') && bigLog.some((l: any) => l.what === 'Создан' && l.tag === '10 010 тегов') && tl < 3000, [tl, bigLog.slice(0, 4)]);
  say('10 000 тегов за разумное время', tw < 30000 && tr < 3000 && ta < 20000 && t1 < 2500 && small.body.changed.length === 1, { tw, tr, ta, t1 });
  console.log(`${label}: 10 010 тегов — загрузить с оборудованием ${tw} мс, открыть ${tr} мс, утвердить все ${ta} мс, один тег ${t1} мс`);

  await deleteProjectData(raw, 'P2').catch(async () => raw.$transaction((tx: any) => deleteProjectData(tx, 'P2')));
  say('с проектом уходят его теги и настройки', (await raw.tag.count({ where: { projectId: 'P2' } })) === 0 && (await raw.tagBook.count({ where: { projectId: 'P2' } })) === 0 && (await raw.tagBook.count({ where: { projectId: 'P1' } })) === 1);
  await new Promise((r) => server.close(r));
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
  try { setDialect('sqlite'); await bootstrapLocalDatabase(file, raw, fs.readFileSync('prisma/schema.prisma', 'utf8'), () => {}); await suite('SQLite', raw); } finally { await raw.$disconnect(); }
  for (const address of fixtureServers()) {
    const fixture = await makeFixture(address);
    const client = buildDatabaseClient('REMOTE', fixture.url, { load: require, sqliteAdapter: () => { throw Error('SQLite'); }, selectDialect: (d: any) => setDialect(d) } as any) as any;
    try { await upgradeMysqlSchema(client, fs.readFileSync(NEW_DB_FILE, 'utf8')); await suite(fixture.label, client); } finally { await client.$disconnect(); await fixture.drop(); }
  }
  fs.rmSync(dir, { recursive: true, force: true });
  console.log(`tags-db: ${total - failed} из ${total}`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
