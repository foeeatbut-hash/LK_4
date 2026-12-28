/**
 * Загрузка тегов из Excel на настоящих маршрутах и базе: шаблон, проверка, запись одной транзакцией,
 * новые элементы в «Оборудовании», отмена, двое сразу, чужой файл, расчёт и спецификация поверх, 10 000 позиций.
 *
 * Одноразовая SQLite, а с LKIN_TEST_MYSQL ещё и временная MySQL/MariaDB.
 * Запуск: npx tsx scripts/test-tags-excel-db.ts
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import express from 'express';
import ExcelJS from 'exceljs';
import { diffState, joinState, shot, toWire, type Change, type ProjectState } from '../equipment/units/docs';
import { posId } from '../equipment/units/ids';
import { pairs } from '../equipment/units/specification.js';
import { unpack } from '../equipment/units/wire';
import { unpackRow } from '../shared/tags/wire';
import { NO_CHOICE, type LoadChoice, type LoadReply } from '../shared/tags/excel';
import type { TagRow } from '../shared/tags/types';
import { NEW_DB_FILE } from './build-mariadb-sql';
import { addSolo, addUnit, calcUnit, specSolo, specUnit } from './equipmentSeed';
import { fixtureServers, makeFixture } from './mysqlFixture';

const require = createRequire(__filename);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lkin-tags-excel-'));
let total = 0, failed = 0;

/** Правки файла так, как их делает человек в Excel: по скрытому коду строки */
interface Sheet { set: (pos: string, col: 'unit' | 'name' | 'no' | 'tag' | 'id', v: string) => void; add: (unit: string, name: string, tag: string, no?: string) => number; get: (pos: string, col: 'unit' | 'name' | 'no' | 'tag') => string; n: (pos: string) => number; positions: string[] }
const HEAD = { unit: 'Тег установки', name: 'Элемент', no: '№', tag: 'Тег элемента', id: 'Код строки' };
async function editBook(file: string, fn: (s: Sheet) => void): Promise<string> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(Buffer.from(file, 'base64') as any);
  const ws = wb.getWorksheet('Теги')!, col: Record<string, number> = {};
  ws.getRow(1).eachCell((c, i) => { for (const [k, v] of Object.entries(HEAD)) if (c.value === v) col[k] = i; });
  const at = new Map<string, number>();
  let last = 1;
  ws.eachRow((row, n) => { last = Math.max(last, n); if (n > 1) at.set(String(row.getCell(col.id).value ?? ''), n); });
  const row = (pos: string) => { const n = at.get(pos); if (!n) throw new Error(`в файле нет строки позиции ${pos}`); return n; };
  fn({
    set: (pos, c, v) => { ws.getCell(row(pos), col[c]).value = v || null; },
    get: (pos, c) => String(ws.getCell(row(pos), col[c]).value ?? ''),
    add: (unit, name, tag, no = '') => { const n = ++last; ws.getCell(n, col.unit).value = unit; ws.getCell(n, col.name).value = name; ws.getCell(n, col.tag).value = tag; if (no) ws.getCell(n, col.no).value = no; return n; },
    n: row, positions: [...at.keys()],
  });
  return Buffer.from(await wb.xlsx.writeBuffer()).toString('base64');
}

async function suite(label: string, raw: any, ddl: (sql: string) => Promise<unknown>) {
  const say = (name: string, ok: unknown, got?: unknown) => { total++; if (!ok) { failed++; console.error(`✗ ${label}: ${name}${got === undefined ? '' : ` — ${JSON.stringify(got)?.slice(0, 900)}`}`); } };
  /** Один упавший сценарий не прячет остальные */
  const part = async (name: string, fn: () => Promise<void>) => { try { await fn(); } catch (e: any) { say(`${name}: сценарий оборвался`, false, String(e?.stack || e).split('\n').slice(0, 6).join(' | ')); } };
  const { setPrisma, setBroadcaster } = await import('../server/context.js');
  const { registerEquipmentRoutes } = await import('../server/routes/equipment.js');
  const { registerProjectTagRoutes } = await import('../server/routes/projectTags.js');
  const { readSheet } = await import('../server/tags/loadFile.js');
  setPrisma(raw);
  setBroadcaster(() => {});
  for (const id of ['P1', 'P2', 'P3', 'P4', 'P5']) await raw.project.create({ data: { id, name: id, code: id === 'P1' ? '25017' : id } });
  for (const [id, role] of [['u1', 'ADMIN'], ['u2', 'USER']]) await raw.user.create({ data: { id, name: id === 'u1' ? 'Анна' : 'Борис', symbol: id, password: 'x', role } }).catch(() => undefined);
  const app = express();
  app.use(express.json({ limit: '60mb' }));
  // u2 — обычный сотрудник без права «Правка характеристик»
  app.use((req, _res, next) => { const id = req.header('x-who') || 'u1'; (req as any).authUser = { id, name: id === 'u1' ? 'Анна' : 'Борис', role: id === 'u1' ? 'ADMIN' : 'USER', isActive: true }; next(); });
  const deps = { enforce: async (req: express.Request, res: express.Response, feature: string) => {
    if (req.header('x-who') !== 'reader' || feature !== 'tags.manage') return true;
    res.status(403).json({ error: 'Только просмотр' });
    return false;
  } };
  registerEquipmentRoutes(app, deps); registerProjectTagRoutes(app, deps);
  const server: any = await new Promise((resolve) => { const l = app.listen(0, '127.0.0.1', () => resolve(l)); });
  const root = `http://127.0.0.1:${server.address().port}/api/projects`;
  const call = async (method: string, url: string, body?: unknown, who = 'u1') => { const r = await fetch(root + url, { method, headers: { 'content-type': 'application/json', 'x-who': who }, body: body === undefined ? undefined : JSON.stringify(body) }); return { status: r.status, body: await r.json() as any }; };
  const board = async (p: string) => { const b = (await call('GET', `/${p}/tag-board`)).body; return { ...b, rows: b.rows.map(unpackRow) as TagRow[] }; };
  const liveRows = async (p: string) => (await board(p)).rows.filter((r: TagRow) => r.state !== 'void');
  const byPos = async (p: string) => new Map<string, TagRow>((await liveRows(p)).map((r: TagRow) => [r.pos, r]));
  const act = (p: string, action: unknown) => call('POST', `/${p}/tag-board/action`, { op: 'x', action });
  const put = async (p: string, changes: Change[], more: any = {}) => { const r = await call('POST', `/${p}/equipment/changes`, { changes: toWire(changes), ...more }); if (r.status !== 200) throw new Error(`оборудование: ${r.status} ${r.body.error}`); return r; };
  const owners = async (p: string) => unpack((await call('GET', `/${p}/equipment`)).body) as any[];
  const equipment = async (p: string): Promise<ProjectState> => joinState(await owners(p));
  const edit = async (p: string, fn: (s: ProjectState) => void) => { const was = await equipment(p), now = shot(was); fn(now); return put(p, diffState(was, now)); };
  const settings = async (p: string, change: (s: any) => any) => { const b = await board(p); const r = await call('PUT', `/${p}/tag-board/settings`, { settings: change(b.settings), version: b.version }); if (r.status !== 200) throw new Error(`настройки: ${r.status} ${r.body.error}`); };
  const plain = (p: string, project: any = {}) => settings(p, (s) => ({ ...s, project: { ...s.project, code: false, ...project } }));

  const template = async (p: string, scope = 'all', pick?: string[]) => { const r = await call('POST', `/${p}/tag-board/load/template`, { scope, pick }); if (r.status !== 200) throw new Error(`шаблон: ${r.status} ${r.body.error}`); return r.body as { name: string; file: string; rows: number }; };
  const check = async (p: string, file: string, choice: Partial<LoadChoice> = {}, who = 'u1') => { const input = { name: 'Теги.xlsx', file, choice: { ...NO_CHOICE, ...choice } }; const r = await call('POST', `/${p}/tag-board/load/plan`, input, who); return { ...r, input, reply: r.body as LoadReply }; };
  const apply = (p: string, c: Awaited<ReturnType<typeof check>>, who = 'u1', mark = c.reply.mark) => call('POST', `/${p}/tag-board/load/apply`, { ...c.input, mark }, who);
  const load = async (p: string, file: string, choice: Partial<LoadChoice> = {}) => { const c = await check(p, file, choice); if (c.status !== 200) throw new Error(`проверка: ${c.status} ${c.body.error}`); const a = await apply(p, c); if (a.status !== 200) throw new Error(`запись: ${a.status} ${a.body.error}`); return { plan: c.reply.plan, reply: a.body }; };
  const history = async (p: string) => (await call('GET', `/${p}/tag-board/load`)).body.list as any[];
  const undoCount = (p: string, id: string) => call('GET', `/${p}/tag-board/load/${id}/undo`);
  const undo = (p: string, id: string, seen: any, who = 'u1') => call('POST', `/${p}/tag-board/load/${id}/undo`, seen, who);
  const tagOf = (m: Map<string, TagRow>, pos: string) => m.get(pos)?.proj;
  const errs = (l: any) => l.rows.filter((x: any) => x.kind === 'error' || x.kind === 'ask').map((x: any) => `${x.n}: ${x.why}`);
  const dups = async (p: string) => { const tags = (await liveRows(p)).map((r: TagRow) => r.proj).filter(Boolean); return tags.filter((t: string, i: number) => tags.indexOf(t) !== i); };

  // ═════════ P1: расчёты, есть тег компании ═════════
  await put('P1', [addUnit('П1', 1, { m: calcUnit('П1') }), addUnit('П2', 2, { m: calcUnit('П2') })]);
  await plain('P1');
  const id = (key: string) => posId('P1', key);
  const U1 = id('П1'), F1 = id('П1/F01'), V1 = id('П1/V01'), M1 = id('П1/V01-M01'), U2 = id('П2'), F2 = id('П2/F01'), V2 = id('П2/V01'), M2 = id('П2/V01-M01');

  await part('шаблон и первая загрузка', async () => {
    const t = await template('P1');
    say('шаблон: все позиции, имя по коду проекта', t.rows === 8 && t.name === 'Теги 25017.xlsx', [t.rows, t.name]);
    const sheet = await readSheet(Buffer.from(t.file, 'base64'));
    say('шаблон читается обратно: свой, этот проект, восемь строк с кодами и значениями при выгрузке', sheet.ours && sheet.projectId === 'P1' && sheet.rows.length === 8 && sheet.rows.every((r) => !!sheet.base[r.id]), [sheet.ours, sheet.projectId, sheet.rows]);
    const same = await check('P1', t.file);
    say('выгрузили и загрузили без правок: менять нечего', same.status === 200 && same.reply.ours && same.reply.plan.counts.same === 8 && same.reply.plan.counts.change + same.reply.plan.counts.error + same.reply.plan.counts.ask === 0, same.reply.plan?.counts);
    const none = await apply('P1', same);
    say('записывать пустое отказано', none.status === 409, none);
    const file = await editBook(t.file, (s) => { s.set(U1, 'tag', '10ABC01'); s.set(F1, 'tag', '_KT10'); s.set(V1, 'tag', '10abc01_кn01'); s.set(U2, 'tag', '10ABC02'); s.set(V2, 'tag', '10ABC02_KN01'); });
    const c = await check('P1', file);
    const bad = await apply('P1', c, 'u1', 'чужой-отпечаток');
    say('неверный отпечаток: 409 и ничего не записано', bad.status === 409 && (await liveRows('P1')).every((r: TagRow) => !r.proj) && (await history('P1')).length === 0, [bad, await history('P1')]);
    const a = await apply('P1', c);
    const m = await byPos('P1');
    say('теги записаны, _KT10 дополнен новым тегом установки, буквы латинские', a.status === 200 && tagOf(m, U1) === '10ABC01' && tagOf(m, F1) === '10ABC01_KT10' && tagOf(m, V1) === '10ABC01_KN01' && tagOf(m, V2) === '10ABC02_KN01' && !tagOf(m, M1), [a.status, a.body.error, [...m.values()].map((r) => [r.code, r.proj])]);
    say('ответ: остатка нет', a.body.restCount === 0 && a.body.restFile === '' && a.body.changed.length >= 5, [a.body.restCount, a.body.changed?.length]);
    const row = await raw.tag.findFirst({ where: { projectId: 'P1', positionId: F1 } });
    say('тег виден другим программам', row.identifier === '10ABC01_KT10' && row.projectCode === '10ABC01_KT10', row);
    const h = await history('P1');
    say('в списке загрузок: файл, кто, сколько', h.length === 1 && h[0].name === 'Теги.xlsx' && h[0].who === 'Анна' && h[0].changed === 5 && h[0].made === 0 && !h[0].undone, h);
    const again = await check('P1', file);
    say('тот же файл второй раз ничего не меняет', again.reply.plan.counts.change === 0 && again.reply.plan.counts.error === 0, again.reply.plan.counts);
  });

  await part('устаревший файл и коллега', async () => {
    const t = await template('P1');
    await load('P1', await editBook(t.file, (s) => { s.set(V1, 'tag', 'COLL-V'); }));
    const file = await editBook(t.file, (s) => { s.set(F1, 'tag', '10ABC01_KT20'); });
    await load('P1', file);
    let m = await byPos('P1');
    say('нетронутая ячейка не затёрла изменённое коллегой', tagOf(m, V1) === 'COLL-V' && tagOf(m, F1) === '10ABC01_KT20', [tagOf(m, V1), tagOf(m, F1)]);
    const both = await editBook(t.file, (s) => { s.set(V1, 'tag', 'MINE-V'); s.set(M1, 'tag', 'MINE-M'); });
    const c = await check('P1', both), l = c.reply.plan.rows.find((x) => x.pos === V1)!;
    say('изменили оба: вопрос', l.kind === 'ask' && l.ask === 'clash', l);
    const a = await apply('P1', c);
    m = await byPos('P1');
    say('без ответа спорное не пишется, остальное грузится, остаток отдан файлом', a.status === 200 && tagOf(m, V1) === 'COLL-V' && tagOf(m, M1) === 'MINE-M' && a.body.restCount === 1 && !!a.body.restFile, [a.status, a.body.restCount]);
    const rest = await readSheet(Buffer.from(a.body.restFile, 'base64'));
    say('файл «Осталось исправить»: одна строка, свой, с теми же значениями при выгрузке', rest.ours && rest.rows.length === 1 && rest.rows[0].id === V1 && rest.rows[0].tag === 'MINE-V', rest.rows);
    const next = await check('P1', a.body.restFile, { rows: {} });
    say('остаток, загруженный снова, снова спрашивает', next.reply.plan.counts.ask === 1, next.reply.plan.rows);
    await load('P1', a.body.restFile, { rows: { [next.reply.plan.rows[0].n]: 'file' } });
    say('ответ «из файла» записан', tagOf(await byPos('P1'), V1) === 'MINE-V');
  });

  await part('повторы, выданные, утверждённые', async () => {
    let m = await byPos('P1');
    const t = await template('P1');
    await load('P1', await editBook(t.file, (s) => { s.set(V1, 'tag', s.get(V2, 'tag')); s.set(V2, 'tag', s.get(V1, 'tag') === '' ? '' : tagOf(m, V1)!); }));
    let n = await byPos('P1');
    say('две позиции поменялись тегами', tagOf(n, V1) === tagOf(m, V2) && tagOf(n, V2) === tagOf(m, V1), [tagOf(n, V1), tagOf(n, V2)]);
    m = n;
    const t3 = await template('P1');
    await load('P1', await editBook(t3.file, (s) => { s.set(V1, 'tag', tagOf(m, V2)!); s.set(V2, 'tag', tagOf(m, M1)!); s.set(M1, 'tag', tagOf(m, V1)!); }));
    n = await byPos('P1');
    say('круг из трёх', tagOf(n, V1) === tagOf(m, V2) && tagOf(n, V2) === tagOf(m, M1) && tagOf(n, M1) === tagOf(m, V1) && !(await dups('P1')).length, [tagOf(n, V1), tagOf(n, V2), tagOf(n, M1)]);
    const code = n.get(M2)!.code, t4 = await template('P1');
    const c = await check('P1', await editBook(t4.file, (s) => { s.set(F1, 'tag', 'DUP-1'); s.set(F2, 'tag', 'DUP-1'); s.set(V1, 'tag', `25017-${code}`); s.set(M1, 'tag', 'GOOD-M'); }));
    const a = await apply('P1', c);
    const k = await byPos('P1');
    say('повтор и чужой тег компании — ошибки, хорошая строка грузится', c.reply.plan.counts.error === 3 && a.status === 200 && tagOf(k, M1) === 'GOOD-M' && a.body.restCount === 3 && !(await dups('P1')).length, [c.reply.plan.counts, a.status, a.body.error, a.body.restCount]);

    await act('P1', { kind: 'issue', ids: [k.get(V2)!.id], drafts: true });
    await act('P1', { kind: 'approve', ids: [k.get(F2)!.id, k.get(F1)!.id] });
    const t5 = await template('P1');
    const file = await editBook(t5.file, (s) => { s.set(V2, 'tag', 'NEW-ISSUED'); s.set(F1, 'tag', 'NEW-OK'); s.set(F2, 'tag', 'NEW-OK2'); });
    const c5 = await check('P1', file);
    const l = (pos: string) => c5.reply.plan.rows.find((x) => x.pos === pos)!;
    say('выданный — отказ, утверждённый с тегом — вопрос', l(V2).kind === 'error' && l(F1).kind === 'ask' && l(F1).ask === 'approved' && c5.reply.plan.approved >= 1, [l(V2), l(F1), l(F2)]);
    const w = await byPos('P1');
    await load('P1', file, { approved: true });
    const z = await byPos('P1');
    say('выданный не изменился', tagOf(z, V2) === tagOf(w, V2) && z.get(V2)!.state === 'out', z.get(V2));
    say('утверждённый с разрешения изменён и стал черновиком', tagOf(z, F1) === 'NEW-OK' && z.get(F1)!.state === 'draft', z.get(F1));
    const approvedEmpty = [...z.values()].find((r) => !r.proj && r.state === 'draft');
    if (approvedEmpty) {
      await act('P1', { kind: 'approve', ids: [approvedEmpty.id] });
      const t6 = await template('P1', 'pick', [approvedEmpty.pos]);
      say('шаблон по выбранным', t6.rows === 1, t6.rows);
      await load('P1', await editBook(t6.file, (s) => { s.set(approvedEmpty.pos, 'tag', 'OK-NEW'); }));
      const q = (await byPos('P1')).get(approvedEmpty.pos)!;
      say('утверждённый без тега проекта получил его и остался утверждённым', q.proj === 'OK-NEW' && q.state === 'ok', q);
    } else say('есть позиция без тега проекта для проверки', false);
  });

  // ═════════ P2: чужой файл ═════════
  await part('чужой проект', async () => {
    await put('P2', [addUnit('П1', 1, { m: calcUnit('П1') })]);
    const t = await template('P1'), c = await check('P2', t.file), h = await history('P1');
    say('шаблон другого проекта не принят', c.status === 409 && /другого проекта/.test(c.body.error) && (await liveRows('P2')).every((r: TagRow) => !r.proj), c.body);
    say('чужую загрузку не отменить', (await undoCount('P2', h[0].id)).status === 404 && (await history('P2')).length === 0);
    say('битый файл — понятный отказ', (await check('P1', Buffer.from('это не xlsx').toString('base64'))).status === 400);
  });

  await part('перестановка скрытых кодов и остаток', async () => {
    await plain('P2');
    const unit = posId('P2', 'П1'), fan = posId('P2', 'П1/V01'), filter = posId('P2', 'П1/F01');
    await load('P2', await editBook((await template('P2')).file, (s) => { s.set(unit, 'tag', 'UNIT-A'); s.set(fan, 'tag', 'FAN-A'); }));
    const file = (await template('P2')).file;
    await load('P2', await editBook(file, (s) => { s.set(fan, 'tag', 'FAN-B'); }));
    const { reply } = await load('P2', await editBook(file, (s) => {
      s.set(unit, 'tag', 'UNIT-B'); s.set(fan, 'tag', 'FAN-C');
      s.set(fan, 'id', filter); s.set(filter, 'id', fan);
      s.add('UNIT-A', 'Непонятный элемент', '_X99');
    }));
    const rest = await readSheet(Buffer.from(reply.restFile, 'base64'));
    say('в остатке правильный код строки, прежний тег и новая установка', rest.rows.length === 2 && rest.rows.every((r) => r.unit === 'UNIT-B') && rest.base[fan]?.tag === 'FAN-A' && rest.rows.some((r) => r.id === fan && r.tag === 'FAN-C'), rest.rows);
    const again = await check('P2', reply.restFile);
    say('повторная загрузка остатка снова спрашивает о чужой правке', again.reply.plan.rows.some((r) => r.pos === fan && r.ask === 'clash') && tagOf(await byPos('P2'), fan) === 'FAN-B', again.reply.plan.rows);
  });

  await part('правка нового элемента после загрузки', async () => {
    const t = await template('P2');
    const prepare = async (name: string) => check('P2', await editBook(t.file, (s) => { s.add('UNIT-B', name, 'NEW-TS'); }));
    const c = await prepare('Термостат настенный'), d = await prepare('Термостат канальный');
    say('одинаковый тип и тег с другим названием требуют новой проверки', c.reply.plan.counts.new === 1 && d.reply.plan.counts.new === 1 && (await apply('P2', d, 'u1', c.reply.mark)).status === 409);
    const applied = await apply('P2', c), h = (await history('P2'))[0];
    const made = [...(await byPos('P2')).values()].find((r) => r.proj === 'NEW-TS')!;
    const old = await undoCount('P2', h.id);
    await load('P2', await editBook((await template('P2')).file, (s) => { s.set(made.pos, 'tag', 'CHANGED-TS'); }));
    const now = await undoCount('P2', h.id);
    say('отмена не удаляет элемент, тег которого коллега изменил', applied.status === 200 && old.body.back === 1 && now.body.kept === 1 && (await undo('P2', h.id, old.body)).status === 409 && (await undo('P2', h.id, now.body)).status === 409 && tagOf(await byPos('P2'), made.pos) === 'CHANGED-TS', [old.body, now.body]);
  });

  await part('остаток чужого файла', async () => {
    const wb = new ExcelJS.Workbook(), ws = wb.addWorksheet('Список');
    ws.addRows([[HEAD.unit, HEAD.name, HEAD.tag], ['UNIT-B', 'Вентилятор', 'ТЕГ-Я'], ['UNIT-B', 'Фильтр', 'FILTER-B']]);
    const { reply } = await load('P2', Buffer.from(await wb.xlsx.writeBuffer()).toString('base64'));
    const rest = await readSheet(Buffer.from(reply.restFile, 'base64'));
    const fan = posId('P2', 'П1/V01');
    say('из чужого файла получается читаемый остаток с исходным тегом найденной позиции', rest.rows.length === 1 && rest.rows[0].id === fan && rest.base[fan]?.tag === 'FAN-B', rest.rows);
  });

  // ═════════ P5: правило тегов проекта, снятие, отмена, новые элементы в расчёте ═════════
  const id5 = (key: string) => posId('P5', key);
  await part('СНЯТЬ и смена тега установки', async () => {
    await put('P5', [addUnit('П1', 1, { m: calcUnit('П1') })]);
    await plain('P5', { mode: 'rule', parts: { V: { on: true, letters: 'KN' }, F: { on: true, letters: 'KT' }, M: { on: true, letters: 'M' } } });
    let m = await byPos('P5');
    say('правило дало всем теги', [...m.values()].every((r) => !!r.proj), [...m.values()].map((r) => r.proj));
    const F = id5('П1/F01'), V = id5('П1/V01'), M = id5('П1/V01-M01'), U = id5('П1');
    await load('P5', await editBook((await template('P5')).file, (s) => { s.set(F, 'tag', 'СНЯТЬ'); }));
    say('СНЯТЬ: тега нет', !tagOf(await byPos('P5'), F));
    await put('P5', [addUnit('П2', 2, { m: calcUnit('П2') })]);
    await settings('P5', (s) => ({ ...s, project: { ...s.project, parts: { ...s.project.parts, F: { on: true, letters: 'KF' } } } }));
    say('после новой записи «Оборудования» и смены правила снятый тег не вернулся', !tagOf(await byPos('P5'), F) && !!tagOf(await byPos('P5'), id5('П2/F01')), [tagOf(await byPos('P5'), F)]);

    m = await byPos('P5');
    const unit = tagOf(m, U)!;
    await load('P5', await editBook((await template('P5')).file, (s) => { s.set(M, 'tag', 'OWN-MOTOR'); }));
    const before = await byPos('P5');
    const r = await load('P5', await editBook((await template('P5')).file, (s) => { s.set(U, 'tag', '10NEW01'); }));
    m = await byPos('P5');
    say('состав с тегом установки в начале пошёл за ней, чужое начало осталось', r.plan.follows >= 1 && tagOf(m, V) === tagOf(before, V)!.replace(unit, '10NEW01') && tagOf(m, M) === 'OWN-MOTOR' && !tagOf(m, F), [r.plan.follows, unit, tagOf(before, V), tagOf(m, V), tagOf(m, M)]);

    // Тег установки не прошёл проверку: состав не должен переехать под чужое начало
    const other = 'OWN-MOTOR', was = await byPos('P5');
    const c = await check('P5', await editBook((await template('P5')).file, (s) => { s.set(U, 'tag', other); }));
    const lines = c.reply.plan.rows.filter((x) => x.follows);
    say('тег установки не прошёл (повтор): никто не идёт вслед за ней', c.reply.plan.rows.some((x) => x.pos === U && x.kind === 'error') && !lines.length, lines.map((x) => [x.kind, x.was, x.now]));
    if (c.reply.plan.counts.change) await apply('P5', c);
    const after = await byPos('P5');
    say('после записи такого файла теги состава прежние', [...was].every(([pos, row]) => after.get(pos)?.proj === row.proj), [...was].filter(([p, row]) => after.get(p)?.proj !== row.proj).map(([p, row]) => [row.proj, after.get(p)?.proj]));
  });

  await part('новые элементы в установке из расчёта и отмена', async () => {
    const U = id5('П1'), F = id5('П1/F01'), V = id5('П1/V01');
    let m = await byPos('P5');
    const unit = tagOf(m, U)!, count = m.size;
    await act('P5', { kind: 'approve', ids: [m.get(V)!.id] });
    const base = await byPos('P5'), t = await template('P5');
    let rows: number[] = [];
    const file = await editBook(t.file, (s) => { rows = [s.add(unit, 'Термостат', '_TS01'), s.add(unit, 'Шумоглушитель', '_KD10'), s.add(unit, 'Штуковина', 'THING-1')]; s.set(F, 'tag', 'BACK-F'); s.set(V, 'tag', 'NEW-V'); });
    const c = await check('P5', file, { approved: true });
    const line = (n: number) => c.reply.plan.rows.find((x) => x.n === n)!;
    say('две строки станут новыми элементами, неузнанная — вопрос', line(rows[0]).kind === 'new' && line(rows[0]).letter === 'TS' && line(rows[1]).letter === 'G' && line(rows[2]).ask === 'kind', rows.map(line));
    const no = await check('P5', file, { approved: true }, 'u2');
    say('без права на «Оборудование» новые строки — ошибки', no.reply.plan.counts.new === 0 && no.reply.plan.counts.error >= 3, no.reply.plan.counts);
    say('чужая проверка не даёт права завести элементы', (await apply('P5', c, 'u2')).status === 409);
    say('без права на теги нельзя проверить или записать файл', (await check('P5', file, {}, 'reader')).status === 403 && (await apply('P5', c, 'reader')).status === 403);
    const a = await apply('P5', c);
    say('записано', a.status === 200, a.body);
    m = await byPos('P5');
    const ts = [...m.values()].find((r) => r.proj === `${unit}_TS01`), kd = [...m.values()].find((r) => r.proj === `${unit}_KD10`);
    say('элементы заведены вместе с тегами', m.size === count + 2 && !!ts && !!kd && !(await dups('P5')).length, [...m.values()].map((r) => [r.code, r.proj, r.name]));
    let doc = (await owners('P5')).find((o) => o.key === 'П1').doc;
    say('в расчётной установке они в «добавленном»', doc.add.length === 2, doc.add);
    say('остаток — только неузнанная строка', a.body.restCount === 1 && !!a.body.restFile, a.body.restCount);

    await edit('P5', (s) => { s.units.find((u) => u.id === 'П1')!.m = calcUnit('П1', 'ДРУГОЙ-9'); });
    m = await byPos('P5');
    say('новый расчёт: теги заведённых элементов на месте', !!ts && !!kd && m.get(ts.pos)?.proj === `${unit}_TS01` && m.get(kd.pos)?.proj === `${unit}_KD10`, [m.get(ts!.pos)?.proj]);

    // С одним из заведённых поработали
    await call('POST', `/P5/tag-board/tags/${m.get(kd!.pos)!.id}/comments`, { text: 'не трогать', act: 'info' });
    const h = await history('P5'), n = await undoCount('P5', h[0].id);
    say('отмена заранее считает, что вернёт и что оставит', n.status === 200 && n.body.back > 0 && n.body.kept === 1, n.body);
    say('отмену с созданными элементами без права на «Оборудование» не сделать', (await undo('P5', h[0].id, n.body, 'u2')).status === 403);
    say('устаревший расчёт отмены — 409', (await undo('P5', h[0].id, { back: n.body.back + 1, kept: n.body.kept })).status === 409);
    say('тот же счётчик, но чужой отпечаток отмены — 409', (await undo('P5', h[0].id, { ...n.body, mark: 'другая отмена' })).status === 409);
    const u = await undo('P5', h[0].id, n.body);
    m = await byPos('P5');
    say('отмена: теги вернулись, утверждённый снова утверждён с прежним тегом', u.status === 200 && tagOf(m, F) === tagOf(base, F) && tagOf(m, V) === tagOf(base, V) && m.get(V)!.state === 'ok', [u.body.error, m.get(F), m.get(V)]);
    doc = (await owners('P5')).find((o) => o.key === 'П1').doc;
    say('нетронутый элемент убран, тот, с которым работали, остался', !m.has(ts!.pos) && m.has(kd!.pos) && doc.add.length === 1 && doc.add[0].name === 'Шумоглушитель', [doc.add, m.has(ts!.pos)]);
    say('второй раз не отменить, в списке помечено', (await undo('P5', h[0].id, n.body)).status === 409 && (await history('P5'))[0].undone === true);

    // Прежний тег успели отдать другому
    await load('P5', await editBook((await template('P5')).file, (s) => { s.set(V, 'tag', 'MOVED-V'); s.set(F, 'tag', 'MOVED-F'); }), { approved: true });
    const first = (await history('P5'))[0], wasV = tagOf(base, V)!;
    await load('P5', await editBook((await template('P5')).file, (s) => { s.set(id5('П1/V01-M01'), 'tag', wasV); }), { approved: true });
    const k = await undoCount('P5', first.id);
    const z = await undo('P5', first.id, k.body);
    m = await byPos('P5');
    say('тег, отданный другому, не возвращается: позиция остаётся как есть', z.status === 200 && k.body.kept === 1 && tagOf(m, V) === 'MOVED-V' && tagOf(m, id5('П1/V01-M01')) === wasV && !(await dups('P5')).length, [k.body, z.body.error, tagOf(m, V), tagOf(m, F)]);
  });

  await part('одна транзакция', async () => {
    const m = await byPos('P5'), F = id5('П2/F01');
    const c = await check('P5', await editBook((await template('P5')).file, (s) => { s.set(F, 'tag', 'ATOM-F'); s.add(tagOf(m, id5('П2'))!, 'Термостат', 'ATOM-TS'); }));
    const state = async () => JSON.stringify([(await liveRows('P5')).map((r: TagRow) => [r.pos, r.proj, r.code, r.state]), (await owners('P5')).map((o) => [o.key, o.doc]), (await history('P5')).length]);
    const was = await state();
    // Последняя запись транзакции падает: тегов и элементов не должно остаться
    // MySQL 8 не поддерживает CREATE TRIGGER в подготовленном запросе Prisma.
    await ddl(label === 'SQLite' ? `CREATE TRIGGER lk_fail BEFORE INSERT ON "TagImportBatch" BEGIN SELECT RAISE(ABORT, 'нарочно'); END` : "CREATE TRIGGER lk_fail BEFORE INSERT ON TagImportBatch FOR EACH ROW SIGNAL SQLSTATE '45000'");
    const quiet = console.error; console.error = () => {};
    let a: any;
    try { a = await apply('P5', c); } finally { console.error = quiet; await ddl('DROP TRIGGER lk_fail'); }
    say('сбой в конце записи: не записано ничего', a.status >= 400 && await state() === was, [a.status, a.body.error]);
    say('после сбоя тот же файл записывается', (await apply('P5', c)).status === 200);
  });

  await part('двое сразу', async () => {
    const t = await template('P5'), F = id5('П2/F01'), V = id5('П2/V01');
    const a = await check('P5', await editBook(t.file, (s) => { s.set(F, 'tag', 'RACE-1'); }));
    const b = await check('P5', await editBook(t.file, (s) => { s.set(V, 'tag', 'RACE-1'); }), {}, 'u1');
    const [x, y] = await Promise.all([apply('P5', a), apply('P5', b)]);
    const m = await byPos('P5');
    say('двое пишут один тег разным позициям: один получает 409, повторов нет', [x.status, y.status].sort().join() === '200,409' && !(await dups('P5')).length && [tagOf(m, F), tagOf(m, V)].filter((v) => v === 'RACE-1').length === 1, [x.status, x.body.error, y.status, y.body.error]);
    const c = await check('P5', await editBook((await template('P5')).file, (s) => { s.add(tagOf(m, id5('П2'))!, 'Шумоглушитель', 'RACE-TS'); }));
    const [p, q] = await Promise.all([apply('P5', c), apply('P5', c)]);
    say('одна и та же запись дважды: элемент заведён один раз', [p.status, q.status].sort().join() === '200,409' && (await liveRows('P5')).filter((r: TagRow) => r.proj === 'RACE-TS').length === 1, [p.status, p.body.error, q.status, q.body.error]);
  });

  // ═════════ P3: спецификация, только тег проекта ═════════
  const C = '10AAA10AH001', S = '10AAA30AH001', K = '10AAA20AA001', W = '10AAA40AA001';
  const id3 = (key: string) => posId('P3', key);
  await part('спецификация: новые элементы трёх видов, позиция «позже»', async () => {
    const small = { ...specSolo(S), t: S, l: 'AK', own: 'U', name: 'Кондиционер автономный', brand: 'АК-1', els: [] };
    const wait = { ...specSolo(W), t: W };
    await put('P3', [addUnit(C, 1, { o: specUnit(C) }), addSolo(S, 2, { o: small }), addSolo(K, 3, { o: specSolo(K) }), addSolo(W, 4, { o: wait }), { op: 'set', key: W, sec: 'hold', at: W, was: undefined, now: 1 } as any]);
    let m = await byPos('P3');
    say('теги из спецификации на месте, отложенной позиции тега нет', tagOf(m, id3(C)) === C && tagOf(m, id3(S)) === S && tagOf(m, id3(K)) === K && !m.has(id3(W)), [...m.values()].map((r) => [r.code, r.proj]));
    await act('P3', { kind: 'approve', ids: [m.get(id3(S))!.id] });

    const t = await template('P3');
    const file = await editBook(t.file, (s) => {
      s.add(C, 'Термостат', '_TS01');
      s.add(S, 'Вентилятор', `${S}_KN01`);
      s.add(K, 'Электропривод', `${K}_M01`);
      s.set(id3(W), 'tag', 'WAIT-TAG');
    });
    const c = await check('P3', file);
    say('три новых элемента и тег отложенной', c.reply.plan.counts.new === 3 && c.reply.plan.counts.change === 1 && !errs(c.reply.plan).length, [c.reply.plan.counts, errs(c.reply.plan)]);
    const a = await apply('P3', c);
    say('записано', a.status === 200, a.body);
    m = await byPos('P3');
    const has = (tag: string) => [...m.values()].find((r) => r.proj === tag);
    say('все получили свои теги', !!has(`${C}_TS01`) && !!has(`${S}_KN01`) && !!has(`${K}_M01`) && tagOf(m, id3(W)) === 'WAIT-TAG' && !(await dups('P3')).length, [...m.values()].map((r) => [r.code, r.proj]));
    const docs = new Map((await owners('P3')).map((o) => [o.key, o.doc]));
    const unit = docs.get(C)!, grown = docs.get(S)!;
    say('в установке из спецификации элемент в составе с t = тег', unit.src.o.els.some((e: any) => e.t === `${C}_TS01`) && unit.add.length === 0, unit.src.o.els.map((e: any) => e.t));
    say('отдельное изделие стало установкой с составом', grown.kind === 'unit' && grown.src.o.els.map((e: any) => e.t).join() === `${S}_KN01`, grown);
    const top = m.get(id3(S))!;
    say('его тег, состояние и марка прежние, вопроса о марке нет', top.proj === S && top.state === 'ok' && top.question === '' && top.brand === 'АК-1', top);
    const drive = [...docs.values()].find((d) => d.kind === 'solo' && d.src.up === K);
    say('у клапана своего кода элемент стоит отдельной записью с up и upEq', !!drive && drive!.src.upEq === K && docs.get(K)!.kind === 'solo', drive);

    // Расчёт поверх спецификации
    const before = await byPos('P3'), kept = [`${C}_TS01`, `${C}_KN01`, C];
    await edit('P3', (s) => { const u = s.units.find((x) => x.id === C), x = calcUnit(C); u.calc = { file: x.file, m: x, pair: pairs(u.o, x, null) }; });
    m = await byPos('P3');
    say('расчёт лёг поверх: теги заведённого и прежних на месте', kept.every((tag) => [...m.values()].some((r) => r.proj === tag)) && [...before].filter(([, r]) => kept.includes(r.proj)).every(([pos, r]) => m.get(pos)?.proj === r.proj), [...m.values()].map((r) => [r.code, r.proj]));
    // Новая спецификация с тем же кодом элемента
    await edit('P3', (s) => { const u = s.units.find((x) => x.id === C), o = specUnit(C, 15000); u.o = { ...o, els: [...o.els, { ...o.els[0], t: `${C}_TS01`, l: 'TS', name: 'Термостат', brand: 'TS-9' }] }; });
    m = await byPos('P3');
    say('спецификацию загрузили заново: тег заведённого остался на той же позиции', m.get(id3(`${C}/${C}_TS01`))?.proj === `${C}_TS01`, [...m.values()].map((r) => [r.code, r.proj]));

    const h = await history('P3'), n = await undoCount('P3', h[0].id);
    const u = await undo('P3', h[0].id, n.body);
    m = await byPos('P3');
    const left = new Map((await owners('P3')).map((o) => [o.key, o.doc]));
    say('отмена: отложенная снова без строки тега', u.status === 200 && !m.has(id3(W)), [n.body, u.body.error, m.get(id3(W))]);
    say('отмена убрала элементы, с которыми не работали (изделие и клапан)', ![...m.values()].some((r) => r.proj === `${S}_KN01` || r.proj === `${K}_M01`) && ![...left.values()].some((d) => d.src.up === K) && m.get(id3(S))?.proj === S, [n.body, [...m.values()].map((r) => [r.code, r.proj])]);
    say('после отмены отдельное изделие вернулось в прежний вид', left.get(S)?.kind === 'solo' && left.get(S)?.src.o.l === small.l && left.get(S)?.src.o.els.length === 0, left.get(S));
    say('переписанный новой спецификацией элемент отмена не тронула', m.get(id3(`${C}/${C}_TS01`))?.proj === `${C}_TS01`, n.body);
  });

  // ═════════ P4: 10 000 позиций ═════════
  await part('10 000 позиций', async () => {
    const big: Change[] = Array.from({ length: 1430 }, (_, i) => { const code = `20BBB${10 + (i % 80)}AH${String(100 + i)}`; return addUnit(code, 10 + i, { o: specUnit(code, 1000 + i) }); });
    await put('P4', big);
    let t0 = Date.now(); const t = await template('P4'); const tt = Date.now() - t0;
    say('шаблон на 10 010 строк', t.rows === 10010, t.rows);
    // Каждому тегу новый хвост: меняется всё
    const file = await editBook(t.file, (s) => { for (const pos of s.positions) s.set(pos, 'tag', `${s.get(pos, 'tag')}-N`); });
    t0 = Date.now(); const c = await check('P4', file); const tp = Date.now() - t0;
    say('план на 10 010 изменений', c.status === 200 && c.reply.plan.counts.change === 10010, [c.status, c.body.error, c.reply.plan?.counts]);
    t0 = Date.now(); const a = await apply('P4', c); const ta = Date.now() - t0;
    const rows = await liveRows('P4');
    say('записаны все', a.status === 200 && rows.length === 10010 && rows.every((r: TagRow) => r.proj.endsWith('-N')), [a.status, a.body.error]);
    const h = await history('P4');
    const batch = await raw.tagImportBatch.findUnique({ where: { id: h[0].id }, select: { snapshotJson: true } });
    const bytes = Buffer.byteLength(batch.snapshotJson);
    say('снимок отмены помещается в пакет MariaDB с запасом', bytes < 4_000_000, bytes);
    t0 = Date.now(); const n = await undoCount('P4', h[0].id); const u = await undo('P4', h[0].id, n.body); const tu = Date.now() - t0;
    say('и отменены все', u.status === 200 && n.body.back === 10010 && (await liveRows('P4')).every((r: TagRow) => !r.proj.endsWith('-N')), [n.body, u.status, u.body.error]);
    console.log(`${label}: 10 010 позиций — снимок ${bytes} байт, шаблон ${tt} мс, план ${tp} мс, запись ${ta} мс, отмена ${tu} мс`);
    say('10 000 за разумное время', tp < 15000 && ta < 40000, { tt, tp, ta, tu });
  });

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
  try { setDialect('sqlite'); await bootstrapLocalDatabase(file, raw, fs.readFileSync('prisma/schema.prisma', 'utf8'), () => {}); await suite('SQLite', raw, (sql) => raw.$executeRawUnsafe(sql)); } finally { await raw.$disconnect(); }
  for (const address of fixtureServers()) {
    const fixture = await makeFixture(address);
    const client = buildDatabaseClient('REMOTE', fixture.url, { load: require, sqliteAdapter: () => { throw Error('SQLite'); }, selectDialect: (d: any) => setDialect(d) } as any) as any;
    try { await upgradeMysqlSchema(client, fs.readFileSync(NEW_DB_FILE, 'utf8')); await suite(fixture.label, client, fixture.exec); } finally { await client.$disconnect(); await fixture.drop(); }
  }
  fs.rmSync(dir, { recursive: true, force: true });
  console.log(`tags-excel-db: ${total - failed} из ${total}`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
