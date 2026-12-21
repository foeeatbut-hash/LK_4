/**
 * Права Оборудования в самих обработчиках — вторая защита после таблицы прав
 * (находки E-new1, E2, E3, E-new2, R2S-2, R2S-13; server/equipmentPermission.ts).
 *
 * Таблица прав (server/permRoutes.ts) здесь НЕ подключена нарочно: набор
 * проверяет, что маршрут сам отказывает, даже если правила для него в таблице
 * нет. Именно так в LK_3 оказались открыты правка характеристик, удаление
 * позиции, ручные позиции, теги, общий список категорий и очередь импорта.
 *
 * Настоящая SQLite-база (таблицы из schema.prisma), настоящие маршруты на
 * настоящем express (порт из диапазона 3280–3299). На каждый маршрут записи:
 *  • инженер без права → 403 с кодом PERMISSION_REQUIRED и названием права,
 *    а в базе не изменилось ничего;
 *  • с правом → маршрут работает (не 403).
 * Отдельно: старый parse-and-import удалён (404); список категорий проверяется
 * поштучно; очередь импорта: постановка без права, отмена чужой партии, список
 * партий без закрытых проектов. И E13: родство тегов при привязке тега к
 * позиции не стирает ключи metadata, которые коллега записал в тот же момент.
 *
 * Запуск: npx tsx scripts/test-equipment-perm-guards.ts
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import express from 'express';
import { bootstrapLocalDatabase } from '../server/databaseBootstrap.js';
import { setPrisma } from '../server/context.js';
import { withVersionBump } from '../server/versionBump.js';
import { ensureCatalog } from '../server/routes/catalog.js';
import { registerEquipmentEditRoutes } from '../server/routes/equipmentEdit.js';
import { registerEquipmentCoreRoutes, cleanCategories } from '../server/routes/equipmentCore.js';
import { registerTagRoutes } from '../server/routes/tags.js';
import { registerImportJobRoutes } from '../server/routes/importJobs.js';
import { ensureImportTables } from '../server/importJobs.js';
import { ensureOpenTable } from '../server/openRecords.js';

const require = createRequire(import.meta.url);
const { PrismaClient } = require('../prisma-clients/client-sqlite');
const { PrismaBetterSqlite3 } = require('@prisma/adapter-better-sqlite3');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'flux-equipment-perm-guards-'));
const dbPath = path.join(root, 'fixture.sqlite');
const raw = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: `file:${dbPath}` }) });
let checks = 0;
const check = (label: string, condition: unknown, detail?: unknown) => {
  assert.ok(condition, `${label}${detail === undefined ? '' : `: ${JSON.stringify(detail).slice(0, 700)}`}`);
  checks++;
  console.log(`✓ ${label}`);
};

/** Люди набора: кто действует — заголовком x-test-user */
const PEOPLE: Record<string, any> = {
  nobody: { id: 'u-nobody', name: 'Без прав', role: 'ENGINEER', isActive: true, permissions: '{}' },
  manager: { id: 'u-manager', name: 'Правит оборудование', role: 'ENGINEER', isActive: true, permissions: JSON.stringify({ 'equipment.manage': { enabled: true } }) },
  full: { id: 'u-full', name: 'Правит и теги', role: 'ENGINEER', isActive: true, permissions: JSON.stringify({ 'equipment.manage': { enabled: true }, 'tags.manage': { enabled: true }, 'equipment.import': { enabled: true } }) },
  importer: { id: 'u-importer', name: 'Импортирует', role: 'ENGINEER', isActive: true, permissions: JSON.stringify({ 'equipment.import': { enabled: true } }) },
  author: { id: 'u-author', name: 'Автор партии', role: 'ENGINEER', isActive: true, permissions: '{}' },
};

async function world() {
  return JSON.stringify({
    systems: await raw.equipmentSystem.findMany({ orderBy: { id: 'asc' } }),
    monoblocks: await raw.monoblock.findMany({ orderBy: { id: 'asc' } }),
    components: await raw.componentElement.findMany({ orderBy: { id: 'asc' }, include: { tags: { select: { id: true }, orderBy: { id: 'asc' } } } }),
    tags: await raw.tag.findMany({ orderBy: { id: 'asc' } }),
    settings: await raw.appSetting.findMany({ where: { key: 'equip_categories' } }),
    batches: await raw.importBatch.findMany({ orderBy: { id: 'asc' } }),
    jobs: await raw.importJob.findMany({ orderBy: { id: 'asc' } }),
  });
}

async function seed() {
  await raw.$executeRawUnsafe('DELETE FROM "_ComponentElementToTag"');
  await raw.componentElement.deleteMany({});
  await raw.monoblock.deleteMany({});
  await raw.equipmentSystem.deleteMany({});
  await raw.tag.deleteMany({});
  await raw.importJob.deleteMany({});
  await raw.importBatch.deleteMany({});
  await raw.appSetting.deleteMany({ where: { key: 'equip_categories' } });
  await raw.equipmentSystem.create({ data: { id: 'S1', name: 'SYS-1', projectId: 'p1' } });
  await raw.monoblock.create({ data: { id: 'M1', name: 'M1', systemId: 'S1' } });
  const specs = JSON.stringify({ groups: [{ title: 'Параметры', params: [{ key: 'Давление', value: '1', unit: 'Па' }] }], Расход: '1' });
  await raw.componentElement.create({
    data: {
      id: 'C1', name: 'Вентилятор', itemCode: 'FAN-1', monoblockId: 'M1', role: 'ВЕНТИЛЯТОР', specs,
      hasConflict: true, conflictType: 'PARAM', status: 'CONFLICT',
      paramConflicts: JSON.stringify([{ group: 'Параметры', key: 'Давление', oldValue: '1', newValue: '2', unit: 'Па' }]),
      conflictLog: JSON.stringify({ Расход: { old: '1', new: '2' } }),
    },
  });
  await raw.componentElement.create({ data: { id: 'C3', name: 'Клапан', itemCode: 'VLV-1', monoblockId: 'M1', role: 'КЛАПАН' } });
  await raw.tag.create({ data: { id: 'T1', identifier: 'AHU-1', projectId: 'p1', codeKey: 'AHU-1' } });
  await raw.tag.create({ data: { id: 'T2', identifier: 'AHU-2', projectId: 'p1', codeKey: 'AHU-2' } });
  await raw.componentElement.update({ where: { id: 'C3' }, data: { tags: { connect: { id: 'T2' } } } });
  // Партии очереди: в открытом p1 (автор — u-author) и в закрытом p2
  await raw.importBatch.create({ data: { id: 'B1', projectId: 'p1', category: 'AHU', title: 'Расчёт p1', createdById: 'u-author' } });
  await raw.importJob.create({ data: { id: 'J1', batchId: 'B1', projectId: 'p1', category: 'AHU', fileName: 'a.xml', idemKey: 'k1', payloadJson: '{}' } });
  await raw.importBatch.create({ data: { id: 'B2', projectId: 'p2', category: 'AHU', title: 'Расчёт закрытого p2', createdById: 'u-stranger' } });
}

interface Case { name: string; method: 'POST' | 'PUT' | 'DELETE'; url: string; body?: any; perm: string }

const CASES: Case[] = [
  // E-new1: главная правка характеристик
  { name: 'принять расчёт (resolve)', method: 'POST', url: '/api/equipment/component/C1/resolve', body: { group: 'Параметры', key: 'Давление', action: 'accept' }, perm: 'equipment.manage' },
  { name: 'ручное значение (override)', method: 'POST', url: '/api/equipment/component/C1/override', body: { group: 'Параметры', key: 'Давление', value: '5' }, perm: 'equipment.manage' },
  { name: 'принять поле (accept-field)', method: 'POST', url: '/api/components/C1/accept-field', body: { fieldName: 'Расход' }, perm: 'equipment.manage' },
  { name: 'ручная правка поля (manual-edit-field)', method: 'POST', url: '/api/components/C1/manual-edit-field', body: { fieldName: 'Расход', newValue: '7' }, perm: 'equipment.manage' },
  // E2: удаление позиции, класс, ручные позиции, теги
  { name: 'удалить позицию', method: 'DELETE', url: '/api/equipment/component/C3', perm: 'equipment.manage' },
  { name: 'сменить класс позиции', method: 'PUT', url: '/api/equipment/component/C3/class', body: { equipClass: '', equipKind: 'x' }, perm: 'equipment.manage' },
  { name: 'ручная позиция в позиции', method: 'POST', url: '/api/equipment/component/C1/position', body: { name: 'Датчик' }, perm: 'equipment.manage' },
  { name: 'ручная позиция в блоке', method: 'POST', url: '/api/equipment/monoblock/M1/position', body: { name: 'Датчик' }, perm: 'equipment.manage' },
  { name: 'тег позиции (может завести тег)', method: 'POST', url: '/api/equipment/component/C1/tag', body: { identifier: 'NEW-1' }, perm: 'equipment.manage' },
  { name: 'привязать тег к позиции', method: 'POST', url: '/api/components/C1/tags/T1', perm: 'equipment.manage' },
  { name: 'отвязать тег от позиции', method: 'DELETE', url: '/api/components/C3/tags/T2', perm: 'equipment.manage' },
  { name: 'удалить установку целиком', method: 'DELETE', url: '/api/systems/S1', perm: 'equipment.manage' },
  // E-new2: общий список категорий
  { name: 'перезаписать категории', method: 'POST', url: '/api/equipment/categories', body: { categories: [{ id: 'AHU', label: 'Установки' }] }, perm: 'equipment.manage' },
  // R2S-2: очередь импорта
  { name: 'поставить файл в очередь импорта', method: 'POST', url: '/api/import-jobs', body: { projectId: 'p1', category: 'AHU', files: [{ fileId: 'F1' }] }, perm: 'equipment.import' },
  { name: 'импорт в категорию', method: 'POST', url: '/api/equipment/import-to-category', body: { fileId: 'F1', category: 'AHU', projectId: 'p1' }, perm: 'equipment.import' },
];

async function main() {
  let server: any;
  try {
    const schema = fs.readFileSync(path.join(process.cwd(), 'prisma/schema.prisma'), 'utf8');
    await bootstrapLocalDatabase(dbPath, raw, schema, () => {});
    setPrisma(withVersionBump(raw));
    await ensureCatalog(withVersionBump(raw));
    await ensureImportTables();
    await ensureOpenTable(raw).catch(() => null);
    await raw.project.create({ data: { id: 'p1', name: 'P1' } });
    await raw.project.create({ data: { id: 'p2', name: 'P2 закрытый' } });
    // p2 закрыт: в составе только u-stranger
    await raw.projectMember.create({ data: { id: 'pm1', projectId: 'p2', userId: 'u-stranger', addedBy: 'admin' } });

    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => { (req as any).authUser = PEOPLE[req.header('x-test-user') || 'nobody']; next(); });
    registerEquipmentEditRoutes(app);
    registerEquipmentCoreRoutes(app);
    registerTagRoutes(app, { io: {} as any, notifyAll: async () => {} });
    registerImportJobRoutes(app);
    server = await new Promise<any>((resolve, reject) => {
      const tryPort = (port: number) => {
        const s = app.listen(port, '127.0.0.1', () => resolve(s));
        s.on('error', (e: any) => (e.code === 'EADDRINUSE' && port < 3299 ? tryPort(port + 1) : reject(e)));
      };
      tryPort(3280);
    });
    const origin = `http://127.0.0.1:${server.address().port}`;
    const send = async (who: string, method: string, url: string, body?: any) => {
      const r = await fetch(`${origin}${url}`, {
        method, headers: { 'content-type': 'application/json', 'x-test-user': who },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      const text = await r.text();
      let json: any = null;
      try { json = JSON.parse(text); } catch { json = { text }; }
      return { status: r.status, body: json };
    };

    // ── Без права: отказ и ни одной записи ──
    for (const c of CASES) {
      await seed();
      const before = await world();
      const r = await send('nobody', c.method, c.url, c.body);
      check(`${c.name}: без права — 403 «${c.perm}»`, r.status === 403 && r.body?.code === 'PERMISSION_REQUIRED' && r.body?.permission === c.perm && /Нужно право «/.test(r.body?.error || ''), r);
      check(`${c.name}: без права в базе ничего не изменилось`, (await world()) === before);
    }

    // ── С правом: маршрут работает (не 403) ──
    for (const c of CASES) {
      await seed();
      const r = await send('full', c.method, c.url, c.body);
      check(`${c.name}: с правом не 403`, r.status !== 403, r);
    }

    // Тег позиции требует ещё и права на теги: маршрут может завести новый тег
    await seed();
    {
      const before = await world();
      const r = await send('manager', 'POST', '/api/equipment/component/C1/tag', { identifier: 'NEW-1' });
      check('тег позиции: одной правки оборудования мало — 403 «tags.manage»', r.status === 403 && r.body?.permission === 'tags.manage', r);
      const rp = await send('manager', 'POST', '/api/equipment/component/C1/position', { name: 'Датчик', tag: 'NEW-2' });
      check('ручная позиция с тегом без права на теги — 403 «tags.manage»', rp.status === 403 && rp.body?.permission === 'tags.manage', rp);
      check('и новых тегов нет', (await world()) === before);
      const ok = await send('manager', 'POST', '/api/equipment/component/C1/position', { name: 'Датчик' });
      check('ручная позиция без тега — хватает правки оборудования', ok.status !== 403, ok);
    }

    // ── E3: старого импорта больше нет ──
    {
      await seed();
      const before = await world();
      const r = await send('full', 'POST', '/api/projects/p1/excel/parse-and-import', { fileContent: Buffer.from('<x/>').toString('base64'), fileName: 'a.xml' });
      check('parse-and-import удалён — 404', r.status === 404, r);
      check('и ничего не записал', (await world()) === before);
    }

    // ── E-new2: элементы списка категорий проверяются ──
    {
      check('[null] — отказ словами', typeof cleanCategories([null]) === 'string');
      check('не список — отказ', typeof cleanCategories({ id: 'A' }) === 'string');
      check('повтор кода — отказ', typeof cleanCategories([{ id: 'A', label: 'a' }, { id: 'A', label: 'b' }]) === 'string');
      check('пустое название — отказ', typeof cleanCategories([{ id: 'A', label: '  ' }]) === 'string');
      check('код с пробелом или скобкой — отказ', typeof cleanCategories([{ id: 'A B', label: 'a' }]) === 'string' && typeof cleanCategories([{ id: '<x>', label: 'a' }]) === 'string');
      check('годный список — чистый, лишние поля отброшены', JSON.stringify(cleanCategories([{ id: 'C17', label: ' Насосы ', composite: true, x: 1 }])) === JSON.stringify([{ id: 'C17', label: 'Насосы', composite: true }]));
      await seed();
      const bad = await send('full', 'POST', '/api/equipment/categories', { categories: [null] });
      check('сервер: [null] с правом — 400, а не запись', bad.status === 400 && (await raw.appSetting.count({ where: { key: 'equip_categories' } })) === 0, bad);
      // Мусор, записанный раньше (до проверки), не ломает чтение
      await raw.appSetting.create({ data: { key: 'equip_categories', userId: null, value: JSON.stringify([null, { id: 'AHU', label: 'Установки' }, 7]) } });
      const got = await send('nobody', 'GET' as any, '/api/equipment/categories');
      check('чтение старого мусора отдаёт только годное', got.status === 200 && got.body.categories.length === 1 && got.body.categories[0].id === 'AHU', got);
    }

    // ── R2S-2 и R2S-13: очередь импорта ──
    {
      await seed();
      const list = await send('nobody', 'GET' as any, '/api/import-jobs');
      check('список партий без проекта: закрытый p2 не виден', list.status === 200 && list.body.batches.some((b: any) => b.id === 'B1') && !list.body.batches.some((b: any) => b.id === 'B2'), list.body);
      const named = await send('nobody', 'GET' as any, '/api/import-jobs?projectId=p2');
      check('и названный закрытый проект — пусто', named.status === 200 && named.body.batches.length === 0, named.body);
      const stranger = await send('nobody', 'POST', '/api/import-jobs/B1/cancel');
      check('отмена чужой партии без права импорта — 403', stranger.status === 403 && (await raw.importBatch.findUnique({ where: { id: 'B1' } })).state === 'RUNNING', stranger);
      const hidden = await send('full', 'POST', '/api/import-jobs/B2/cancel');
      check('партия закрытого проекта — 404, как будто её нет', hidden.status === 404 && (await raw.importBatch.findUnique({ where: { id: 'B2' } })).state === 'RUNNING', hidden);
      const mine = await send('author', 'POST', '/api/import-jobs/B1/cancel');
      check('автор отменяет свою партию без права импорта', mine.status === 200 && mine.body.ok === true, mine);
      await seed();
      const importer = await send('importer', 'POST', '/api/import-jobs/B1/cancel');
      check('обладатель права импорта отменяет чужую партию', importer.status === 200 && importer.body.ok === true, importer);
    }

    // ── E13: родство тегов пишет только свои ключи, слиянием со свежей записью ──
    {
      await seed();
      // C1 — владелец с тегом T1 (тег установки), C2 внутри него; тег T3 ставим на C2
      await raw.tag.update({ where: { id: 'T1' }, data: { metadata: JSON.stringify({ note: 'старое' }) } });
      await raw.componentElement.create({ data: { id: 'C2', name: 'Двигатель', itemCode: 'FAN-1/м', monoblockId: 'M1', role: 'ДВИГАТЕЛЬ', parentElementId: 'C1' } });
      await raw.componentElement.update({ where: { id: 'C1' }, data: { tags: { connect: { id: 'T1' } } } });
      await raw.tag.create({ data: { id: 'T3', identifier: 'M-1', projectId: 'p1', codeKey: 'M-1' } });
      // Коллега пишет комментарий в T1 ровно между чтением тегов проекта и записью родства
      const base = withVersionBump(raw);
      let raced = false;
      const tagApi = new Proxy(base.tag, {
        get(t: any, prop) {
          const v = t[prop];
          if (prop !== 'findMany') return typeof v === 'function' ? v.bind(t) : v;
          return async (args: any) => {
            const out = await v.call(t, args);
            if (!raced && args?.select?.metadata && args?.where?.projectId === 'p1') {
              raced = true;
              await raw.tag.update({ where: { id: 'T1' }, data: { metadata: JSON.stringify({ note: 'старое', comment: 'коллега' }) } });
            }
            return out;
          };
        },
      });
      setPrisma(new Proxy(base, { get: (t: any, prop) => (prop === 'tag' ? tagApi : (typeof t[prop] === 'function' ? t[prop].bind(t) : t[prop])) }));
      const r = await send('full', 'POST', '/api/equipment/component/C2/tag', { identifier: 'M-1' });
      setPrisma(base);
      const t1 = JSON.parse((await raw.tag.findUnique({ where: { id: 'T1' } })).metadata || '{}');
      const t3 = JSON.parse((await raw.tag.findUnique({ where: { id: 'T3' } })).metadata || '{}');
      check('E13: привязка прошла и гонка случилась', r.status === 200 && raced, r);
      check('E13: комментарий коллеги в теге владельца цел', t1.comment === 'коллега' && t1.note === 'старое', t1);
      check('E13: родство записано (связь у владельца, родитель у тега позиции)', Array.isArray(t1.connections) && t1.connections.includes('T3') && t3.parentId === 'T1', { t1, t3 });
    }

    console.log(`\nВСЕ ТЕСТЫ ПРОЙДЕНЫ (${checks})`);
  } finally {
    if (server) await new Promise((r) => server.close(r));
    await raw.$disconnect().catch(() => null);
    fs.rmSync(root, { recursive: true, force: true });
  }
}

main().catch((e) => { console.error('✗', e?.message || e); process.exit(1); });
