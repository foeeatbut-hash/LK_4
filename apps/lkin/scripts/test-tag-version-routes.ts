/**
 * Список тегов для соседних программ: снятые теги не отдаются, а создать, переписать
 * или удалить тег в обход «Тегов» нельзя (прежних маршрутов записи нет).
 *
 * Настоящая SQLite-база (таблицы из schema.prisma) и настоящий express.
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
import { registerTagRoutes } from '../server/routes/tags.js';
import { ensureOpenTable } from '../server/openRecords.js';

const require = createRequire(import.meta.url);
const { PrismaClient } = require('../prisma-clients/client-sqlite');
const { PrismaBetterSqlite3 } = require('@prisma/adapter-better-sqlite3');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'flux-tag-version-routes-'));
const dbPath = path.join(root, 'fixture.sqlite');
const raw = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: `file:${dbPath}` }) });
let checks = 0;
const check = (label: string, condition: unknown, detail?: unknown) => {
  assert.ok(condition, `${label}${detail === undefined ? '' : `: ${JSON.stringify(detail).slice(0, 900)}`}`);
  checks++;
  console.log(`✓ ${label}`);
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Всё, чего могут коснуться маршруты тегов: сравнение «до и после» ловит любую лишнюю запись. */
async function world() {
  const history = await raw.$queryRawUnsafe('SELECT "id","tagId","kind","field" FROM "TagChange" ORDER BY "id"').catch(() => []);
  return {
    tags: await raw.tag.findMany({ orderBy: { id: 'asc' } }),
    components: await raw.componentElement.findMany({ orderBy: { id: 'asc' }, include: { tags: { select: { id: true }, orderBy: { id: 'asc' } } } }),
    links: await raw.$queryRawUnsafe('SELECT * FROM "_ComponentElementToTag" ORDER BY "A","B"'),
    history,
  };
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const META = (o: unknown) => JSON.stringify(o);

async function seed() {
  await raw.$executeRawUnsafe('DELETE FROM "_ComponentElementToTag"');
  await raw.componentElement.deleteMany({});
  await raw.monoblock.deleteMany({});
  await raw.equipmentSystem.deleteMany({});
  await raw.tag.deleteMany({});
  await raw.$executeRawUnsafe('DELETE FROM "TagChange"').catch(() => null);
  await raw.openRecord.deleteMany({});
  await raw.equipmentSystem.create({ data: { id: 'S1', name: 'SYS-1', projectId: 'p1' } });
  await raw.monoblock.create({ data: { id: 'M1', name: 'M1', systemId: 'S1' } });
  await raw.componentElement.create({ data: { id: 'C1', name: 'Вентилятор', itemCode: 'FAN-1', monoblockId: 'M1', role: 'ВЕНТИЛЯТОР', version: 4 } });
  // Версии тегов разные — случайное совпадение «updatedAt/version» не пройдёт
  const mk = (id: string, identifier: string, version: number, metadata?: unknown) =>
    raw.tag.create({ data: { id, identifier, projectId: 'p1', codeKey: identifier, version, ...(metadata ? { metadata: META(metadata) } : {}) } });
  await mk('T1', 'AHU-1', 3, { descriptions: ['первое'], procurement: { stage: 'draft' }, x: 10, y: 20 });
  await mk('T2', 'AHU-2', 5, { mainName: 'Второй' });
  await mk('T3', 'AHU-3', 2, { mainName: 'Третий' });
  // Дочерний тег: родитель лежит в metadata, а не в связи схемы
  await mk('T4', 'AHU-1.1', 1, { parentId: 'T1', mainName: 'Дочерний' });
  await raw.componentElement.update({ where: { id: 'C1' }, data: { tags: { connect: { id: 'T1' } } } });
  await raw.componentElement.updateMany({ where: { id: 'C1' }, data: { version: 4 } });
  await sleep(5);
}

async function main() {
  let server: any;
  try {
    const schema = fs.readFileSync(path.join(process.cwd(), 'prisma/schema.prisma'), 'utf8');
    await bootstrapLocalDatabase(dbPath, raw, schema, () => {});
    setPrisma(withVersionBump(raw));
    await ensureOpenTable(raw);
    await raw.project.create({ data: { id: 'p1', name: 'P1' } });
    for (const [id, name] of [['u-petrova', 'Петрова А. А.'], ['u-sidorov', 'Сидоров С. С.']]) await raw.user.create({ data: { id, symbol: `s-${id}`, password: 'x', name } });

    const app = express();
    app.use(express.json({ limit: '10mb' }));
    app.use((req, _res, next) => { (req as any).authUser = { id: req.header('x-test-user') || 'fixture-user', name: 'Инженер', role: 'ADMIN', isActive: true }; next(); });
    registerTagRoutes(app);
    server = await new Promise<any>((resolve) => { const l = app.listen(0, '127.0.0.1', () => resolve(l)); });
    const origin = `http://127.0.0.1:${server.address().port}`;
    const send = async (method: string, url: string, body?: unknown, as?: string) => {
      const r = await fetch(`${origin}${url}`, {
        method, headers: { 'content-type': 'application/json', ...(as ? { 'x-test-user': as } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const text = await r.text();
      let json: any = null;
      try { json = JSON.parse(text); } catch { json = { text }; }
      return { status: r.status, body: json };
    };
    {
      await seed();
      await raw.tag.update({ where: { id: 'T3' }, data: { tagStatus: 'void' } });
      await raw.tag.update({ where: { id: 'T2' }, data: { tagStatus: 'ok' } });
      const list = await send('GET', '/api/projects/p1/tags');
      check('снятый тег в списке для соседних программ не показан', same(list.body.tags.map((t: any) => t.id).sort(), ['T1', 'T2', 'T4']), list.body);
      const before = await world();
      const closed = [await send('POST', '/api/projects/p1/tags', { identifier: 'X' }), await send('PUT', '/api/tags/T1', { identifier: 'X' }), await send('DELETE', '/api/tags/T1')];
      check('создать, переписать или удалить тег в обход «Тегов» нельзя', closed.every((r) => r.status === 404) && same(before, await world()), closed.map((r) => r.status));
    }

    console.log(`\nВСЕ ТЕСТЫ ПРОЙДЕНЫ (${checks})`);
  } finally {
    if (server) await new Promise((resolve) => server.close(resolve));
    await raw.$disconnect();
    fs.rmSync(root, { recursive: true, force: true });
  }
}
main().catch((error) => { console.error(error); process.exit(1); });
