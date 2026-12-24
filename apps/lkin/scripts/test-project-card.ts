/**
 * Карточка проекта на сервере: поля по постоянным именам, сверка по полям, параметры администратора, история.
 *
 * Настоящие маршруты и база: одноразовая SQLite, а с LKIN_TEST_MYSQL ещё и временная MySQL/MariaDB
 * (два клиента базы, как два компьютера).
 * Запуск: npx tsx scripts/test-project-card.ts
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import express from 'express';
import { bootstrapLocalDatabase } from '../server/databaseBootstrap.js';
import { buildDatabaseClient } from '../server/databaseClient.js';
import { upgradeMysqlSchema } from '../server/mysqlSchema.js';
import { setPrisma, setBroadcaster } from '../server/context.js';
import { setDialect } from '../server/ddl.js';
import { withVersionBump } from '../server/versionBump.js';
import { registerProjectRoutes } from '../server/routes/projects.js';
import { deleteProjectData } from '../server/projectDelete.js';
import { resolveKeys } from '../server/projectFields.js';
import { createParam, saveProjectCard } from '../server/projectCard.js';
import { parseKey } from '../office/fieldKeys.js';
import { PROJECT_CARD, cleanProjectValue, ownCodeFrom, parseProjectPath } from '../shared/projectCard.js';
import { NEW_DB_FILE } from './build-mariadb-sql';
import { fixtureServers, makeFixture } from './mysqlFixture';

const require = createRequire(import.meta.url);
let total = 0, failed = 0;
const check = (name: string, ok: unknown, got?: unknown) => { total++; if (!ok) { failed++; console.error(`✗ ${name}${got === undefined ? '' : ` — ${JSON.stringify(got)}`}`); } };
const same = (name: string, got: unknown, want: unknown) => check(name, JSON.stringify(got) === JSON.stringify(want), got);

function pure() {
  // Имена записаны внутри документов: пропавшее или переименованное имя рвёт их. Список только дополняют
  const forever = ['name', 'shortName', 'code', 'status', 'stage', 'docLanguage', 'description', 'info', 'siteName', 'siteTitle', 'siteCity', 'siteAddress',
    'contractNo', 'contractDate', 'orderNo', 'deliveryDate', ...['customer', 'contractor', 'designer', 'supplier'].flatMap((p) => ['', 'Address', 'Contact', 'Phone', 'Email'].map((d) => p + d)),
    'gip', 'prepared', 'checked', 'approved', 'tempMin', 'tempMax', 'climate', 'seismic', 'explosionZone', 'powerSupply'];
  same('постоянные имена на месте', forever.filter((c) => !PROJECT_CARD.some((f) => f.code === c)), []);
  check('имена не повторяются', new Set(PROJECT_CARD.map((f) => f.code)).size === PROJECT_CARD.length);
  same('ключ поля, единицы и своего поля', [parseKey('project.contractNo'), parseProjectPath('tempMin.unit'), parseProjectPath('own.moschnost')],
    [{ kind: 'project', path: 'contractNo' }, { code: 'tempMin', part: 'unit' }, { code: 'own.moschnost', part: 'value' }]);
  same('чужое не поле', ['project.password', 'project.name.unit', 'project.own.Плохо', 'project.toString'].map(parseKey), [null, null, null, null]);
  same('код из подписи', [ownCodeFrom('Мощность ввода', []), ownCodeFrom('Мощность ввода', ['own.moschnostVvoda']), ownCodeFrom('№ 5', []), ownCodeFrom('—', [])],
    ['own.moschnostVvoda', 'own.moschnostVvoda2', 'own.f5', 'own.f']);
  const clean = (code: string, raw: unknown) => cleanProjectValue(PROJECT_CARD.find((f) => f.code === code)!, raw);
  same('число: запятая, длинный минус, ноль, пусто', ['1 200,5', '−40', '0', ''].map((v) => clean('tempMin', v)), [{ value: '1200.5' }, { value: '-40' }, { value: '0' }, { value: '' }]);
  check('не число, несуществующая дата, чужой статус и пустое имя не проходят', [clean('tempMin', '40 °C'), clean('contractDate', '2026-02-30'), clean('status', 'X'), clean('name', ' ')].every((r) => 'error' in r));
}

async function suite(label: string, raw: any, second: any) {
  const say = (name: string, ok: unknown, got?: unknown) => check(`${label}: ${name}`, ok, got);
  const prisma = withVersionBump(raw);
  setPrisma(prisma);
  const events: any[] = [];
  setBroadcaster((event: string, payload: any) => { if (event === 'project:changed') events.push(payload); });
  await raw.user.create({ data: { id: 'u1', symbol: 'anna', password: 'x', name: 'Анна Белова', lastName: 'Белова', firstName: 'Анна', middleName: 'Игоревна' } });
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { (req as any).authUser = { id: 'u1', name: req.header('x-name') ? decodeURIComponent(req.header('x-name')!) : 'Анна', role: decodeURIComponent(req.header('x-name') || '') === 'Инженер' ? 'ENGINEER_VENT' : 'ADMIN', isActive: true }; next(); });
  registerProjectRoutes(app, { enforce: async () => true, notifyAll: async () => {} });
  const server: any = await new Promise((resolve) => { const l = app.listen(0, '127.0.0.1', () => resolve(l)); });
  const send = async (method: string, url: string, body?: unknown, name = 'Анна') => {
    const r = await fetch(`http://127.0.0.1:${server.address().port}${url}`, { method, headers: { 'content-type': 'application/json', 'x-name': encodeURIComponent(name) }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, body: (await r.json()) as any };
  };
  const put = (id: string, changes: any, name?: string, more = {}) => send('PUT', `/api/projects/${id}/card`, { changes, ...more }, name);
  const at = (r: any, code: string) => r.body.fields.find((f: any) => f.code === code);
  try {
    await raw.project.create({ data: { id: 'P1', name: 'Блок 1', code: '25017', customer: 'АЭС' } });
    await raw.project.create({ data: { id: 'P2', name: 'Блок 2', code: '25018' } });
    await raw.project.create({ data: { id: 'LK', name: 'Из кабинета', origin: 'designer' } });
    await raw.project.create({ data: { id: 'SYS', name: 'Общий диск', system: true } });

    let r = await send('GET', '/api/projects/P1/card');
    say('пустая карточка отдаёт все поля', r.body.fields.length === PROJECT_CARD.length && at(r, 'tempMin').value === '' && at(r, 'customer').text === 'АЭС', r.body.fields?.length);
    say('у общего диска карточки нет', (await send('GET', '/api/projects/SYS/card')).status === 404 && (await put('SYS', { name: { was: 'Общий диск', value: 'x' } })).status === 400);

    r = await put('P1', { contractNo: { was: '', value: ' Д-1 ' }, contractDate: { was: '', value: '2026-03-09' }, tempMin: { was: '', value: '-40,5' }, tempMax: { was: '', value: '0' }, gip: { was: '', value: 'user:u1' }, customer: { was: 'АЭС', value: 'Концерн' } });
    say('записано и колонкой, и значениями', r.status === 200 && r.body.project.customer === 'Концерн' && r.body.project.version === 2 && at(r, 'contractNo').value === 'Д-1', r.body);
    say('тексты для печати', at(r, 'contractDate').text === '09.03.2026' && at(r, 'tempMin').text === '-40,5' && at(r, 'gip').text === 'Белова А.И.', [at(r, 'contractDate'), at(r, 'gip')]);
    say('видно, кто изменил', at(r, 'contractNo').changed?.by === 'Анна' && at(r, 'stage').changed === null);
    say('событие ушло', events.at(-1)?.projectId === 'P1');

    const keys = await resolveKeys(['project.contractNo', 'project.tempMin', 'project.tempMin.unit', 'project.tempMax', 'project.stage', 'project.status', 'project.own.net', 'project.gip'], { projectId: 'P1' });
    say('документы берут значения по ключам', JSON.stringify(keys) === JSON.stringify({ 'project.contractNo': 'Д-1', 'project.tempMin': '-40,5', 'project.tempMin.unit': '°C', 'project.tempMax': '0', 'project.stage': '—', 'project.status': 'В работе', 'project.gip': 'Белова А.И.' }), keys);

    // Двое правят одну карточку
    say('разные поля складываются', (await put('P1', { stage: { was: '', value: 'Р' } }, 'Пётр')).status === 200 && (await put('P1', { orderNo: { was: '', value: '77' } })).status === 200);
    r = await put('P1', { stage: { was: '', value: 'П' }, siteCity: { was: '', value: 'Братск' } });
    say('одно поле: отказ с именем и значениями', r.status === 409 && r.body.code === 'PROJECT_FIELDS_CHANGED' && r.body.error.includes('Пётр') && JSON.stringify(r.body.conflicts) === JSON.stringify([{ code: 'stage', title: 'Стадия', was: '', now: 'Р', by: 'Пётр' }]), r.body);
    say('при отказе не записано ничего', !(await raw.projectValue.findFirst({ where: { projectId: 'P1', code: 'siteCity' } })));
    const version = (await raw.project.findUnique({ where: { id: 'P1' } })).version;
    say('повтор того же не поднимает версию', (await put('P1', { stage: { was: 'x', value: 'Р' } })).status === 200 && (await raw.project.findUnique({ where: { id: 'P1' } })).version === version);
    say('очистить поле можно', at(await put('P1', { orderNo: { was: '77', value: '' } }), 'orderNo').value === '');
    r = await put('P1', { orderNo: { was: '', value: 'К' }, contractNo: { was: 'д-1', value: 'Z' } });
    say('регистр букв для сверки важен', r.status === 409, r.body);

    // Одновременно с двух клиентов базы: сохраняется всё либо один получает отказ
    const other = withVersionBump(second);
    const actor = { id: 'u1', name: 'Анна' };
    const race = await Promise.allSettled(Array.from({ length: 6 }, (_, i) => saveProjectCard(i % 2 ? other : prisma, { projectId: 'P2', actor, changes: { [['siteName', 'siteTitle', 'siteCity', 'siteAddress', 'climate', 'stage'][i]]: { was: '', value: String(i) } } })));
    const wrote = await raw.projectValue.count({ where: { projectId: 'P2' } });
    say('гонка: каждая принятая правка в базе, непринятая получила отказ', wrote === race.filter((x) => x.status === 'fulfilled').length && wrote > 0, race.map((x) => x.status === 'rejected' ? String(x.reason?.message).slice(0, 80) : 'ok'));
    const duel = await Promise.allSettled([prisma, other].map((db, i) => saveProjectCard(db, { projectId: 'P2', actor, changes: { orderNo: { was: '', value: `№${i}` } } })));
    say('гонка за одно поле: победил один', duel.filter((x) => x.status === 'fulfilled').length === 1 && await raw.projectValue.count({ where: { projectId: 'P2', code: 'orderNo' } }) === 1, duel);

    // Код проекта
    r = await put('P2', { code: { was: '25018', value: '25017' } });
    say('занятый код: вопрос, с согласием записан', r.status === 409 && r.body.code === 'PROJECT_CODE_TAKEN' && r.body.error.includes('Блок 1') && (await put('P2', { code: { was: '25018', value: '25017' } }, undefined, { duplicateCode: 'allow' })).status === 200, r.body);
    say('проект проектировщика: его поля закрыты, наши открыты', (await put('LK', { name: { was: 'Из кабинета', value: 'x' } })).status === 403 && (await put('LK', { contractNo: { was: '', value: '5' } })).status === 200);
    say('плохое значение названо', /нужно число/.test((await put('P1', { seismic: { was: '', value: 'семь' } })).body.error) && (await put('P1', { zzz: { was: '', value: '1' } })).status === 400 && (await put('P1', { gip: { was: 'user:u1', value: 'user:nobody' } })).status === 400);

    // Параметры администратора: у каждого проекта свои
    const P1 = '/api/projects/P1/params';
    r = await send('POST', P1, { title: 'Мощность ввода', type: 'number', unit: 'кВт', value: { was: '', value: '7,5' } });
    const own = r.body.param;
    say('параметр заведён сразу со значением', own?.code === 'own.moschnostVvoda' && events.at(-1)?.projectId === 'P1' && at(await send('GET', '/api/projects/P1/card'), own.code).text === '7,5', r.body);
    say('в другом проекте его нет', !at(await send('GET', '/api/projects/P2/card'), own.code) && (await send('GET', '/api/projects/P2/params')).body.params.length === 0 && (await put('P2', { [own.code]: { was: '', value: '1' } })).status === 400);
    say('чужой проект в адресе — отказ', (await send('PUT', `/api/projects/P2/params/${own.ownId}`, { rev: 1, title: 'X' })).status === 404);
    say('второй с тем же названием — отказ', (await send('POST', P1, { title: 'мощность ВВОДА', type: 'text' })).status === 409 && (await send('POST', P1, { title: 'Заказчик' })).status === 409);
    const twin = (await send('POST', '/api/projects/P2/params', { title: 'Мощность ввода', type: 'text', value: { was: '', value: 'нет' } })).body.param;
    say('одно название в двух проектах — одно имя, значения раздельные', twin?.code === own.code && at(await send('GET', '/api/projects/P1/card'), own.code).value === '7.5' && at(await send('GET', '/api/projects/P2/card'), own.code).value === 'нет', twin);
    const before = (await send('GET', P1)).body.params.length;
    say('плохое значение: параметр не заводится', (await send('POST', P1, { title: 'Расход', type: 'number', value: { was: '', value: 'много' } })).status === 400 && (await send('GET', P1)).body.params.length === before);
    say('не администратору — отказ', (await send('POST', P1, { title: 'Цех' }, 'Инженер')).status === 403);
    const twins = await Promise.all([createParam(prisma, 'P1', { title: 'Цех один', type: 'text' }, actor), createParam(other, 'P1', { title: 'Цех, один', type: 'text' }, actor)]);
    say('одновременно созданные получили разные коды', twins[0].code !== twins[1].code, twins.map((t) => t.code));
    r = await send('PUT', `${P1}/${own.ownId}`, { rev: 1, title: 'Мощность на вводе', value: { was: '7.5', value: '0' } });
    say('переименовали и сменили значение: код прежний', r.body.param?.code === own.code && r.body.param?.title === 'Мощность на вводе' && r.body.param?.unit === 'кВт' && at(await send('GET', '/api/projects/P1/card'), own.code).value === '0', r.body);
    say('чужая правка параметра замечена', (await send('PUT', `${P1}/${own.ownId}`, { rev: 1, title: 'X' })).status === 409);
    r = await send('PUT', `${P1}/${own.ownId}`, { rev: 2, value: { was: '7.5', value: '9' } });
    say('чужая правка значения замечена', r.status === 409 && r.body.code === 'PROJECT_FIELDS_CHANGED', r.body);
    const rev = (await send('GET', P1)).body.params.find((p: any) => p.ownId === own.ownId).rev;
    await send('PUT', `${P1}/${own.ownId}`, { rev, archived: true });
    say('убранный виден, пока заполнен, а документ значение не теряет', at(await send('GET', '/api/projects/P1/card'), own.code)?.archived === true && (await resolveKeys([`project.${own.code}`], { projectId: 'P1' }))[`project.${own.code}`] === '0');
    say('убранный не отдаёт своё имя новому', (await send('POST', P1, { title: 'Мощность, ввода' })).body.param?.code === 'own.moschnostVvoda2');
    const empty = await resolveKeys(['project.own.tsehOdin', 'project.own.net'], { projectId: 'P1' });
    say('«параметра нет» отличается от «не заполнен»', empty['project.own.tsehOdin'] === '—' && !('project.own.net' in empty), empty);

    // История и прежний адрес записи
    say('прежний PUT тоже пишет историю', (await send('PUT', '/api/projects/P1', { description: 'Новое' }, 'Пётр')).status === 200);
    const log = (await send('GET', '/api/projects/P1/card/history')).body.changes;
    say('история: новое первым, люди именами', log[0]?.title === 'Краткое описание' && log[0].by === 'Пётр' && log.some((c: any) => c.title === 'ГИП' && c.became === 'Белова А.И.'), log.slice(0, 2));

    await deleteProjectData(raw, 'P1', async () => {});
    say('удаление проекта убирает его данные и не трогает чужие', await raw.projectValue.count({ where: { projectId: 'P1' } }) === 0 && await raw.projectFieldChange.count({ where: { projectId: 'P1' } }) === 0 && await raw.projectValue.count({ where: { projectId: 'P2' } }) > 0);
  } finally { server.close(); }
}

(async () => {
  pure();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lkin-card-'));
  const { PrismaClient } = require('../prisma-clients/client-sqlite');
  const { PrismaBetterSqlite3 } = require('@prisma/adapter-better-sqlite3');
  const file = path.join(dir, 'db.sqlite');
  const raw = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: `file:${file}` }) });
  try {
    setDialect('sqlite');
    await bootstrapLocalDatabase(file, raw, fs.readFileSync('prisma/schema.prisma', 'utf8'), () => {});
    await suite('SQLite', raw, raw);
  } finally { await raw.$disconnect(); fs.rmSync(dir, { recursive: true, force: true }); }
  for (const address of fixtureServers()) {
    const fixture = await makeFixture(address);
    const open = () => buildDatabaseClient('REMOTE', fixture.url, { load: require, sqliteAdapter: () => { throw Error('SQLite'); }, selectDialect: (d: any) => setDialect(d) } as any);
    const clients = [open(), open()] as any[];
    try {
      await upgradeMysqlSchema(clients[0], fs.readFileSync(NEW_DB_FILE, 'utf8'));
      await suite(fixture.label, clients[0], clients[1]);
    } finally { for (const c of clients) await c.$disconnect(); await fixture.drop(); }
  }
  console.log(`project-card: ${total - failed} из ${total}`);
  if (failed) process.exitCode = 1;
})().catch((e) => { console.error(e); process.exitCode = 1; });
