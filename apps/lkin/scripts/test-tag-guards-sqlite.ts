/**
 * Защиты «Тегов» и «Тегирования» (находки E4–E12 отчёта о проверке LK_3) на отдельной
 * SQLite-базе с настоящими маршрутами. На старом коде набор падает: каждая проверка
 * описывает поведение, которого в LK_3 не было.
 *
 *  E4  отмена захвата: нужно право удаления, версии обязательны, удаляет только заведённое
 *      захватом, привязанный к оборудованию тег не трогает;
 *  E5  ввоз «Обновить» не стирает незаполненные марку, отдел, среду и WBS;
 *  E6  «четыре глаза» выключает только тот, у кого есть «Публикация схем», со сверкой и журналом;
 *  E7  при «четырёх глазах» публикуется только версия на проверке и не тем, кто последним правил;
 *  E8  библиотечные схемы и справочники правит только администратор;
 *  E9  резерв счётчика получает id, снимается по нему и проверяется на пересечения;
 *  E10 замороженная позиция стенда не правится присланным `status`;
 *  E11 правила тегов проекта — с правом «Справочники и шаблоны» и сверкой версии;
 *  E12 тег не привязывается к позиции другого проекта и ко второй позиции.
 *
 * Запуск: npx tsx scripts/test-tag-guards-sqlite.ts
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import express from 'express';
import { bootstrapLocalDatabase } from '../server/databaseBootstrap.js';
import { setPrisma, setBroadcaster } from '../server/context.js';
import { withVersionBump } from '../server/versionBump.js';
import { registerTagRoutes } from '../server/routes/tags.js';
import { registerTaggingRoutes } from '../server/routes/tagging.js';
import { registerTaggingExtraRoutes } from '../server/routes/taggingExtra.js';
import { registerTaggingItemRoutes } from '../server/routes/taggingItems.js';
import { registerTagPolicyRoutes } from '../server/routes/tagPolicy.js';
import { emptyScheme } from '../src/tagging/engine/index.js';

const require = createRequire(import.meta.url);
const { PrismaClient } = require('../prisma-clients/client-sqlite');
const { PrismaBetterSqlite3 } = require('@prisma/adapter-better-sqlite3');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'flux-tag-guards-'));
const dbPath = path.join(root, 'fixture.sqlite');
const raw = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: `file:${dbPath}` }) });
const db = withVersionBump(raw);
let checks = 0;
const check = (label: string, condition: unknown, detail?: unknown) => {
  assert.ok(condition, `${label}${detail === undefined ? '' : `: ${JSON.stringify(detail).slice(0, 700)}`}`);
  checks++;
  console.log(`✓ ${label}`);
};

const perms = (list: string[]) => JSON.stringify(Object.fromEntries(list.map((p) => [p, { enabled: true, until: null }])));
const USERS: Record<string, any> = {
  admin: { id: 'u-admin', name: 'Админ', role: 'ADMIN', isActive: true },
  editor: { id: 'u-ed', name: 'Инженер 1', role: 'ENGINEER', isActive: true, permissions: perms(['tags.manage', 'tagging.edit', 'tagging.scheme', 'equipment.manage']) },
  boss: { id: 'u-boss', name: 'Инженер 2', role: 'ENGINEER', isActive: true, permissions: perms(['tags.manage', 'tags.delete', 'tagging.edit', 'tagging.scheme', 'tagging.publish', 'dictionaries.manage']) },
  viewer: { id: 'u-view', name: 'Зритель', role: 'ENGINEER', isActive: true, permissions: perms([]) },
};

async function main() {
  let server: any;
  try {
    const schema = fs.readFileSync(path.join(process.cwd(), 'prisma/schema.prisma'), 'utf8');
    await bootstrapLocalDatabase(dbPath, raw, schema, () => {});
    setPrisma(db);
    setBroadcaster(() => {});
    await raw.project.create({ data: { id: 'p1', name: 'P1', code: '25017' } });
    await raw.project.create({ data: { id: 'p2', name: 'P2', code: '25018' } });

    const app = express();
    app.use(express.json({ limit: '10mb' }));
    app.use((req, _res, next) => { (req as any).authUser = USERS[String(req.headers['x-user'] || 'admin')]; next(); });
    registerTagRoutes(app, { io: {} as any, notifyAll: async () => {} });
    registerTaggingRoutes(app);
    registerTaggingExtraRoutes(app);
    registerTaggingItemRoutes(app);
    registerTagPolicyRoutes(app);
    server = await new Promise<any>((resolve) => { const l = app.listen(0, '127.0.0.1', () => resolve(l)); });
    const origin = `http://127.0.0.1:${server.address().port}`;
    const send = async (who: string, method: string, url: string, body?: unknown) => {
      const r = await fetch(`${origin}${url}`, { method, headers: { 'content-type': 'application/json', 'x-user': who }, body: body === undefined ? undefined : JSON.stringify(body) });
      const text = await r.text();
      let json: any = null;
      try { json = JSON.parse(text); } catch { json = { text }; }
      return { status: r.status, body: json };
    };

    // ── E4 ──
    {
      const made = await send('admin', 'POST', '/api/projects/p1/tags/capture-apply', { rows: [{ identifier: 'CAP-1', action: 'create' }, { identifier: 'CAP-2', action: 'create' }] });
      assert.equal(made.status, 200, JSON.stringify(made.body));
      const ids = made.body.created.map((c: any) => c.id);
      const manual = await send('admin', 'POST', '/api/projects/p1/tags', { identifier: 'HAND-1' });
      const manualId = manual.body.tag.id;
      const noDel = await send('editor', 'POST', '/api/projects/p1/tags/capture-undo', { deleteIds: ids, restore: [], seen: made.body.versions });
      check('E4 отмена захвата без права удаления — 403', noDel.status === 403 && noDel.body.permission === 'tags.delete', noDel);
      const noSeen = await send('boss', 'POST', '/api/projects/p1/tags/capture-undo', { deleteIds: ids, restore: [] });
      check('E4 отмена без версий — 400', noSeen.status === 400, noSeen);
      const foreign = await send('boss', 'POST', '/api/projects/p1/tags/capture-undo', { deleteIds: [manualId], restore: [], seen: { [manualId]: manual.body.tag.version } });
      check('E4 тег, заведённый не захватом, отмена не удаляет — 409', foreign.status === 409 && !!(await raw.tag.findUnique({ where: { id: manualId } })), foreign);
      // Привязанный к оборудованию тег
      await raw.equipmentSystem.create({ data: { id: 's1', name: 'у1', projectId: 'p1' } });
      await raw.monoblock.create({ data: { id: 'm1', name: 'мн1', systemId: 's1' } });
      await raw.componentElement.create({ data: { id: 'c1', name: 'бл1.1', itemCode: 'бл1.1', monoblockId: 'm1' } });
      await raw.componentElement.update({ where: { id: 'c1' }, data: { tags: { connect: { id: ids[0] } } } });
      const vers = Object.fromEntries((await raw.tag.findMany({ where: { id: { in: ids } } })).map((t: any) => [t.id, t.version]));
      const bound = await send('boss', 'POST', '/api/projects/p1/tags/capture-undo', { deleteIds: ids, restore: [], seen: vers });
      check('E4 тег, привязанный к оборудованию, отмена не удаляет — 409, ничего не удалено', bound.status === 409 && (await raw.tag.count({ where: { id: { in: ids } } })) === 2, bound);
      await raw.componentElement.update({ where: { id: 'c1' }, data: { tags: { disconnect: { id: ids[0] } } } });
      const ok = await send('boss', 'POST', '/api/projects/p1/tags/capture-undo', { deleteIds: ids, restore: [], seen: vers });
      check('E4 с правом и версиями отмена удаляет заведённое захватом', ok.status === 200 && ok.body.deleted === 2, ok);
    }

    // ── E5 ──
    {
      await send('admin', 'POST', '/api/projects/p1/tags', { identifier: 'UPD-1', brand: 'КЦКП', department: 'ОВ', fluid: 'Воздух', wbs: '01' });
      const r = await send('admin', 'POST', '/api/projects/p1/tags/bulk-import', { mode: 'update', rows: [{ identifier: 'UPD-1', name: 'Новое имя' }] });
      const t = await raw.tag.findFirst({ where: { projectId: 'p1', identifier: 'UPD-1' } });
      check('E5 «Обновить» без столбцов марки/отдела/среды/WBS их не стирает', r.status === 200 && t.brand === 'КЦКП' && t.department === 'ОВ' && t.fluid === 'Воздух' && t.wbs === '01' && JSON.parse(t.metadata).mainName === 'Новое имя', t);
      await send('admin', 'POST', '/api/projects/p1/tags/bulk-import', { mode: 'update', rows: [{ identifier: 'UPD-1', brand: 'ВЕРОСА' }] });
      const t2 = await raw.tag.findFirst({ where: { projectId: 'p1', identifier: 'UPD-1' } });
      check('E5 заполненное в файле поле записывается', t2.brand === 'ВЕРОСА' && t2.department === 'ОВ', t2);
    }

    // ── E6 ──
    const T = '/api/projects/p1/tagging';
    {
      const off = await send('editor', 'PUT', `${T}/settings`, { fourEyes: true });
      check('E6 без права «Публикация схем» настройку не изменить — 403', off.status === 403, off);
      const on = await send('boss', 'PUT', `${T}/settings`, { fourEyes: true, rev: 0 });
      check('E6 с правом — записано', on.status === 200 && on.body.fourEyes === true, on);
      const stale = await send('boss', 'PUT', `${T}/settings`, { fourEyes: false, rev: 0 });
      check('E6 устаревшая версия настройки — 409', stale.status === 409, stale);
      const hist = await raw.tagHistory.findMany({ where: { projectId: 'p1', kind: 'settings' } });
      check('E6 смена настройки записана в журнал', hist.length === 1 && hist[0].userName === 'Инженер 2', hist);
    }

    // ── E7 ── (четыре глаза включены выше)
    {
      const def = emptyScheme('equipment', 'Оборудование');
      def.segments = [{ key: 'eq', label: 'Код', kind: 'fixed', literal: 'P', sep: '' } as any];
      const made = await send('editor', 'POST', `${T}/schemes`, { code: 'E7S', name: 'Схема', def });
      check('схема создана', made.status === 200, made);
      const sid = made.body.scheme.id, vid = made.body.versionId;
      // Второй человек (boss) переписывает черновик, созданный editor, и пытается сам опубликовать
      const ed = await send('boss', 'PUT', `${T}/schemes/${sid}/versions/${vid}`, { def, changelog: 'правка' });
      check('черновик переписан', ed.status === 200, ed);
      const fromDraft = await send('boss', 'POST', `${T}/schemes/${sid}/versions/${vid}/publish`, { changelog: 'первая' });
      check('E7 при «четырёх глазах» черновик не публикуется мимо проверки — 409', fromDraft.status === 409, fromDraft);
      const sub = await send('editor', 'POST', `${T}/schemes/${sid}/versions/${vid}/submit`, {});
      check('отправлено на проверку', sub.status === 200, sub);
      const self = await send('boss', 'POST', `${T}/schemes/${sid}/versions/${vid}/publish`, { changelog: 'первая' });
      check('E7 последний правивший не публикует — 403', self.status === 403, self);
      const other = await send('admin', 'POST', `${T}/schemes/${sid}/versions/${vid}/publish`, { changelog: 'первая' });
      check('E7 третий человек публикует', other.status === 200, other);
    }

    // ── E8 ──
    {
      const lib = await send('boss', 'POST', `${T}/dictionaries`, { code: 'LIBD', name: 'Библиотека', library: true });
      check('E8 библиотечный справочник не заводит не-администратор — 403', lib.status === 403, lib);
      const libA = await send('admin', 'POST', `${T}/dictionaries`, { code: 'LIBD', name: 'Библиотека', library: true });
      check('администратор заводит библиотечный справочник', libA.status === 200, libA);
      const put = await send('boss', 'PUT', `${T}/dictionaries/${libA.body.id}`, { items: [{ code: 'X', name: 'Икс' }] });
      check('E8 правка библиотечного справочника из проекта — 403', put.status === 403, put);
      const del = await send('boss', 'DELETE', `${T}/dictionaries/${libA.body.id}`);
      check('E8 удаление библиотечного справочника из проекта — 403', del.status === 403 && !!(await raw.tagDict.findUnique({ where: { id: libA.body.id } })), del);
      const read = await send('viewer', 'GET', `${T}/dictionaries/${libA.body.id}`);
      check('читать библиотеку можно', read.status === 200, read);
    }

    // ── E9 ──
    {
      await raw.tagCounter.create({ data: { projectId: 'p1', scopeKey: 'OLD|seq', next: 1, reservedJson: JSON.stringify([{ from: 50, to: 55, owner: 'Давно' }]) } });
      const r1 = await send('editor', 'POST', `${T}/counters/reserve`, { scopeKey: 'NONE|seq', from: 10, to: 12 });
      check('E9 резерв получает id', r1.status === 200 && typeof r1.body.reserve?.id === 'string' && r1.body.reserve.id.length > 10, r1);
      const r2 = await send('editor', 'POST', `${T}/counters/reserve`, { scopeKey: 'NONE|seq', from: 12, to: 14 });
      check('E9 пересекающийся резерв не принимается — 422', r2.status === 422, r2);
      const list = await send('editor', 'GET', `${T}/counters`);
      const legacy = list.body.counters.find((c: any) => c.scopeKey === 'OLD|seq').reserved[0];
      check('E9 старому резерву без id дан заменитель', /^legacy-/.test(legacy.id), legacy);
      const d1 = await send('editor', 'DELETE', `${T}/counters/reserve/${r1.body.reserve.id}`);
      const d2 = await send('editor', 'DELETE', `${T}/counters/reserve/${encodeURIComponent(legacy.id)}`);
      const after = await raw.tagCounter.findMany({ where: { projectId: 'p1' } });
      check('E9 резервы снимаются по id (и старый — по заменителю)', d1.status === 200 && d2.status === 200 && after.every((c: any) => JSON.parse(c.reservedJson || '[]').length === 0), { d1, d2 });
    }

    // ── E10 ──
    {
      const s = await raw.tagScheme.findFirst({ where: { code: 'E7S' } });
      await raw.tagSandboxItem.create({ data: { id: 'it1', projectId: 'p1', objectType: 'equipment', schemeId: s.id, schemeVersion: '1.0.0', tag: 'P', tagKey: 'P', status: 'frozen', valuesJson: '{}', attrsJson: '{}' } });
      const r = await send('editor', 'PATCH', `${T}/items/it1`, { status: 'active', attrs: { name: 'Правка' } });
      check('E10 замороженная позиция не правится с присланным status — 409', r.status === 409 && JSON.parse((await raw.tagSandboxItem.findUnique({ where: { id: 'it1' } })).attrsJson).name === undefined, r);
    }

    // ── E11 ──
    {
      const no = await send('editor', 'PUT', '/api/projects/p1/tag-policy', { policy: { allowCyrillic: true } });
      check('E11 без права «Справочники и шаблоны» правила тегов не изменить — 403', no.status === 403, no);
      const first = await send('boss', 'GET', '/api/projects/p1/tag-policy');
      const v = first.body.policy.version;
      const a = await send('boss', 'PUT', '/api/projects/p1/tag-policy', { policy: first.body.policy, expectedVersion: v });
      const b = await send('boss', 'PUT', '/api/projects/p1/tag-policy', { policy: first.body.policy, expectedVersion: v });
      check('E11 первая правка проходит, вторая по той же версии — 409', a.status === 200 && b.status === 409 && b.body.code === 'VERSION_CONFLICT', { a, b });
    }

    // ── E12 ──
    {
      const t1 = (await send('admin', 'POST', '/api/projects/p1/tags', { identifier: 'BIND-1' })).body.tag;
      const t2 = (await send('admin', 'POST', '/api/projects/p2/tags', { identifier: 'BIND-2' })).body.tag;
      await raw.componentElement.create({ data: { id: 'c2', name: 'бл1.2', itemCode: 'бл1.2', monoblockId: 'm1' } });
      const cross = await send('admin', 'POST', `/api/components/c1/tags/${t2.id}`, {});
      check('E12 тег другого проекта к позиции не привязывается — 409', cross.status === 409 && (await raw.componentElement.findUnique({ where: { id: 'c1' }, include: { tags: true } })).tags.length === 0, cross);
      const [x, y] = await Promise.all([
        send('admin', 'POST', `/api/components/c1/tags/${t1.id}`, {}),
        send('admin', 'POST', `/api/components/c2/tags/${t1.id}`, {}),
      ]);
      const holders = (await raw.tag.findUnique({ where: { id: t1.id }, include: { componentElements: true } })).componentElements;
      check('E12 два одновременных запроса — тег держит одна позиция', holders.length === 1 && [x.status, y.status].sort().join() === '200,409', { x: x.status, y: y.status, holders: holders.length });
    }

    console.log(`\nВСЕ ПРОВЕРКИ ПРОЙДЕНЫ (${checks})`);
  } finally {
    if (server) await new Promise<void>((r) => server.close(() => r()));
    await raw.$disconnect().catch(() => {});
    fs.rmSync(root, { recursive: true, force: true });
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
