/**
 * «Каталог»: библиотека изделий и записи в базе.
 *
 * Библиотека проверяется сама по себе, записи — настоящими маршрутами на одноразовой
 * SQLite, а с LKIN_TEST_MYSQL ещё и на временной MySQL/MariaDB.
 * Запуск: npx tsx scripts/test-products.ts
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import express from 'express';
import data from '../catalog/products/data.json';
import { NEW_DB_FILE } from './build-mariadb-sql';
import { fixtureServers, makeFixture } from './mysqlFixture';
import { ProductLibrary, buildProductBase, allFacts, type ProductData, type ProductRecord } from '../catalog/products/library';
import { SAMPLE, planImport, readTable } from '../catalog/products/table';

const require = createRequire(__filename);
let total = 0, failed = 0;
const check = (name: string, ok: unknown, got?: unknown) => { total++; if (!ok) { failed++; console.error(`✗ ${name}${got === undefined ? '' : ` — ${JSON.stringify(got)?.slice(0, 900)}`}`); } };

const base = buildProductBase(data as unknown as ProductData);
const record = (r: Partial<ProductRecord>): ProductRecord => ({ id: 'r1', version: 1, base: 'common', baseId: '', brand: '', title: '', maker: '', section: '', subsection: '', note: '', url: '', full: false, facts: [], ...r });

function library() {
  const lib = new ProductLibrary(base);
  check('готовых изделий 497', lib.items.length === 497, lib.items.length);
  check('у каждого изделия свой id', lib.byId.size === lib.items.length);
  check('ни одно изделие не осталось без раздела и подраздела', lib.items.every((o) => lib.sections[o.section] && o.groups[0]));
  check('связанные изделия и документы существуют', lib.items.every((o) => o.docs.every((d) => base.docs[d])));

  const full = lib.match('КПУ-1Н-О-В-1000х800-2*ф-ЭПВ24-СН-КК-0-0-0-0-0');
  check('марка клапана разобрана целиком', full?.exact && full.groups[0].title === 'Из марки' && full.values.length > 5, full);
  const like = lib.match('ВЕРОСА-600-333-07-21-УХЛ3');
  check('марка установки узнана как серия', like && like.kind === 'УСТАНОВКА', like);
  check('неизвестная марка не угадывается', lib.match('НЕТ-ТАКОЙ-1') === null);
  const drive = lib.find({ to: 'КЛАПАН', limit: 5 });
  check('клапану предлагают приводы', drive.length === 5 && drive.every((x) => x.kind === 'ПРИВОД'), drive.map((x) => x.kind));
  check('приводу не предлагают вентилятор', lib.find({ to: 'ПРИВОД' }).every((x) => x.kind !== 'ВЕНТИЛЯТОР'));
  check('замена ищет сам вид', lib.find({ kind: 'ФИЛЬТР' }).length > 0 && lib.find({ kind: 'ФИЛЬТР' }).every((x) => x.kind === 'ФИЛЬТР'));
  const byNumbers = lib.search('вентилятор 5000 м³/ч 600 Па');
  check('числа в запросе прочитаны', byNumbers.flow === 5000 && byNumbers.pressure === 600 && byNumbers.items.length > 0, [byNumbers.flow, byNumbers.pressure, byNumbers.items.length]);
  const valve = lib.find({ kind: 'КЛАПАН' })[0], details = lib.product(valve.id)!;
  check('product: группы строк «название, значение, единица» и база', details.base === 'common' && details.groups.every((g) => g.title && g.rows.every((x) => x.length === 3)), details);

  const target = lib.items.find((o) => o.flow && o.pressure)!, id = target.id;
  const own = new ProductLibrary(base, [
    record({ id: 'x1', base: 'project', baseId: id, brand: target.brand, section: 'любой', facts: [['Масса', '777 кг']] }),
    record({ id: 'n1', brand: 'НЦ-25-60', title: 'Насос циркуляционный', maker: 'Завод', section: 'Насосы', facts: [['Расход, м³/ч', '0,5 … 4']] }),
  ]);
  check('исключение проекта закрывает общую запись', own.effective(own.byId.get(id)!).id === 'x1' && own.match(target.brand.split(' / ')[0])?.base === 'project');
  check('в исключении остаётся всё, чего оно не касается', own.byId.get('x1')!.flow?.join() === target.flow!.join() && allFacts(own.byId.get('x1')!).some((f) => f[1] === '777 кг'));
  check('all: запись проекта вместо общей', own.all().length === 498 && !own.all().some((x) => x.id === id) && own.all().find((x) => x.id === 'x1')?.from === id, own.all().length);
  check('готовая база от записей проекта не меняется', lib.exceptions.size === 0 && lib.sections.length === 11 && own.sections.at(-1)!.title === 'Насосы');
  check('число из характеристик участвует в отборе', own.byId.get('n1')!.flow?.join() === '0.5,4');

  const t = readTable(SAMPLE), plan = planImport(lib, t, t.roles, 'common', '');
  check('пример таблицы читается: четыре новых изделия', plan.add.length === 4 && !plan.noSection.length, plan);
  const twice = readTable('Марка\tПроизводитель\tРаздел\nА-1\tЗ\tНасосы\nА-1\tЗ\tНасосы\n\t\tНасосы');
  const p2 = planImport(lib, twice, twice.roles, 'common', '');
  check('повтор и пустая строка пропущены', p2.add.length === 1 && p2.repeated === 1 && p2.nameless === 1, p2);
}

async function routes(label: string, raw: any) {
  const { setPrisma, setBroadcaster } = await import('../server/context.js');
  const { withVersionBump } = await import('../server/versionBump.js');
  const { registerProductRoutes } = await import('../server/routes/products.js');
  const { productLibrary } = await import('../server/products.js');
  const { deleteProjectData } = await import('../server/projectDelete.js');
  const say = (name: string, ok: unknown, got?: unknown) => check(`${label}: ${name}`, ok, got);
  setPrisma(withVersionBump(raw));
  const events: any[] = [];
  setBroadcaster((e: string, p: any) => { events.push([e, p]); });
  for (const id of ['P1', 'P2']) await raw.project.create({ data: { id, name: id, code: id } });
  const app = express();
  app.use(express.json({ limit: '20mb' }));
  app.use((req, _res, next) => { const reader = req.header('x-who') === 'reader'; (req as any).authUser = { id: reader ? 'u2' : 'u1', role: reader ? 'ENGINEER_VENT' : 'ADMIN', isActive: true }; next(); });
  registerProductRoutes(app);
  const server: any = await new Promise((resolve) => { const l = app.listen(0, '127.0.0.1', () => resolve(l)); });
  const call = async (url: string, body?: any, who = 'admin') => {
    const r = await fetch(`http://127.0.0.1:${server.address().port}/api/catalog/products${url}`, { method: body ? 'POST' : 'GET', headers: { 'x-who': who, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body && JSON.stringify(body) });
    return { status: r.status, body: await r.json() };
  };
  const pump = { brand: 'НЦ-25-60', title: 'Насос', maker: 'Завод', section: 'Насосы', facts: [['Напор', '6 м']] };
  const valve = base.items.find((o) => o.letter === 'K')!;
  try {
    let r = await call('?projectId=P1');
    say('сначала записей нет, права администратора есть', r.status === 200 && r.body.records.length === 0 && r.body.can.common && r.body.can.project, r);
    r = await call('/save', { projectId: 'P1', base: 'common', records: [pump] });
    const id = r.body.ids?.[0];
    say('в общую базу записано', r.status === 200 && r.body.records[0]?.id === id && r.body.records[0].base === 'common', r);
    say('событие catalog:changed ушло', events.at(-1)?.[0] === 'catalog:changed' && events.at(-1)[1].projectId === null, events);
    say('другой проект видит общую запись', (await call('?projectId=P2')).body.records.length === 1);
    say('повтор марки в общей базе отклонён', (await call('/save', { base: 'common', records: [{ ...pump, brand: 'нц-25-60' }] })).status === 409);
    say('повтор готового изделия отклонён', (await call('/save', { base: 'common', records: [{ ...pump, brand: valve.brand, maker: valve.maker }] })).status === 409);
    say('без раздела нельзя', (await call('/save', { base: 'common', records: [{ brand: 'X' }] })).status === 400);
    say('сотрудник без права общую базу не меняет', (await call('/save', { base: 'common', records: [{ ...pump, brand: 'Ц' }] }, 'reader')).status === 403);
    say('сотрудник без права читает', (await call('?projectId=P1', undefined, 'reader')).body.can.common === false);

    r = await call('/save', { projectId: 'P1', base: 'common', records: [{ ...pump, id, version: 1, facts: [['Напор', '8 м']] }] });
    say('правка подняла версию', r.body.records[0]?.version === 2 && r.body.records[0].facts[0][1] === '8 м', r);
    r = await call('/save', { projectId: 'P1', base: 'common', records: [{ ...pump, id, version: 1 }] });
    say('правка по старой версии отклонена и ничего не затёрла', r.status === 409 && r.body.code === 'VERSION_CONFLICT' && (await call('')).body.records[0].facts[0][1] === '8 м', r);
    r = await call('/save', { projectId: 'P1', base: 'common', records: [{ ...pump, brand: 'НОВЫЙ-1' }, { ...pump, id, version: 1 }] });
    say('список пишется целиком или никак', r.status === 409 && (await call('')).body.records.length === 1, r);

    const exception = { projectId: 'P1', base: 'project', records: [{ brand: valve.brand, title: valve.title, maker: valve.maker, section: 'Клапаны', baseId: valve.id, full: false, facts: [['Масса', '777 кг']] }] };
    r = await call('/save', exception);
    const own = r.body.ids?.[0];
    say('исключение проекта записано', r.status === 200 && !!own, r);
    say('другой проект исключения не видит', (await call('?projectId=P2')).body.records.every((x: any) => x.base === 'common'));
    say('библиотека сервера отдаёт запись проекта', (await productLibrary(raw, 'P1')).match(valve.brand.split(' / ')[0])?.base === 'project' && (await productLibrary(raw, 'P2')).match(valve.brand.split(' / ')[0])?.base === 'common');
    say('второе исключение на то же изделие отклонено', (await call('/save', exception)).status === 409);
    r = await call('/remove', { projectId: 'P1', base: 'project', records: [{ id: own, version: 1 }] });
    say('исключение убрано', r.status === 200 && r.body.records.length === 1, r);
    r = await call('/save', exception);
    say('заведённое снова исключение — та же строка', r.status === 200 && r.body.ids[0] === own && r.body.records.find((x: any) => x.id === own)?.version === 3, r);
    await call('/remove', { projectId: 'P1', base: 'project', records: [{ id: own, version: 3 }] });
    r = await call('/restore', { projectId: 'P1', base: 'project', records: [{ id: own, version: 4 }] });
    say('отмена возвращает убранное', r.body.records.some((x: any) => x.id === own), r);
    say('исключение в общую базу не переносится', (await call('/to-common', { projectId: 'P1', base: 'project', records: [{ id: own, version: 5 }] })).status === 400);
    r = await call('/save', { projectId: 'P1', base: 'project', records: [{ ...pump, brand: 'СВОЙ-1' }] });
    r = await call('/to-common', { projectId: 'P1', base: 'project', records: [{ id: r.body.ids[0], version: 1 }] });
    say('изделие проекта стало общим', r.status === 200 && r.body.records.find((x: any) => x.brand === 'СВОЙ-1')?.base === 'common', r);
    say('база проекта без проекта не пишется', (await call('/save', { base: 'project', records: [pump] })).status === 400);

    const both = await Promise.all([1, 2].map(() => call('/save', { base: 'common', records: [{ ...pump, brand: 'ГОНКА-1' }] })));
    say('двое добавили одно и то же: запись одна', both.map((x) => x.status).sort().join() === '200,409', both.map((x) => x.status));
    const many = Array.from({ length: 1000 }, (_, i) => ({ ...pump, brand: `М-${i}х` }));
    r = await call('/save', { projectId: 'P1', base: 'project', records: many });
    say('тысяча строк за раз', r.status === 200 && r.body.records.filter((x: any) => x.base === 'project').length === 1001, [r.status, r.body.error]);
    say('больше тысячи нельзя', (await call('/save', { projectId: 'P1', base: 'project', records: [...many, pump] })).status === 400);
    await raw.$transaction((tx: any) => deleteProjectData(tx, 'P1'), { timeout: 60_000 });
    say('с проектом ушла только его база', (await raw.catalogProduct.count({ where: { projectId: 'P1' } })) === 0 && (await call('')).body.records.length === 3, (await call('')).body.records.length);
  } finally { server.close(); }
}

async function main() {
  library();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lkin-products-'));
  const { PrismaClient } = require('../prisma-clients/client-sqlite');
  const { PrismaBetterSqlite3 } = require('@prisma/adapter-better-sqlite3');
  const { bootstrapLocalDatabase } = await import('../server/databaseBootstrap.js');
  const { buildDatabaseClient } = await import('../server/databaseClient.js');
  const { upgradeMysqlSchema } = await import('../server/mysqlSchema.js');
  const { setDialect } = await import('../server/ddl.js');
  const file = path.join(dir, 'db.sqlite'), db = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: `file:${file}` }) });
  try {
    setDialect('sqlite');
    await bootstrapLocalDatabase(file, db, fs.readFileSync('prisma/schema.prisma', 'utf8'), () => {});
    await routes('SQLite', db);
  } finally { await db.$disconnect(); fs.rmSync(dir, { recursive: true, force: true }); }
  for (const address of fixtureServers()) {
    const fixture = await makeFixture(address);
    const client = buildDatabaseClient('REMOTE', fixture.url, { load: require, sqliteAdapter: () => { throw Error('SQLite'); }, selectDialect: (d: any) => setDialect(d) } as any) as any;
    try { await upgradeMysqlSchema(client, fs.readFileSync(NEW_DB_FILE, 'utf8')); await routes(fixture.label, client); }
    finally { await client.$disconnect(); await fixture.drop(); }
  }
  console.log(failed ? `Не прошло: ${failed} из ${total}` : `Все проверки прошли: ${total}`);
  process.exit(failed ? 1 : 0);
}
void main();
