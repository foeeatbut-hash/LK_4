/**
 * Структура базы на живых MySQL и MariaDB: пустая база, база LK_4, обрывок,
 * одновременный запуск с двух компьютеров, пользователь без прав на структуру.
 * Запуск: LKIN_TEST_MYSQL="mysql://…@127.0.0.1:3401" npx tsx scripts/test-mysql-schema.ts
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { buildDatabaseClient } from '../server/databaseClient';
import { needsWidening, parseManifest, planSchema, readLiveSchema, upgradeMysqlSchema } from '../server/mysqlSchema';
import { SCHEMA_VERSION } from '../server/schemaVersion';
import { NEW_DB_FILE } from './build-mariadb-sql';
import { fixtureServers, makeFixture, skipWithoutMysql, type Fixture } from './mysqlFixture';

const require = createRequire(__filename);
let total = 0, failed = 0;
const check = (name: string, ok: boolean, got?: unknown) => { total++; if (!ok) { failed++; console.error(`✗ ${name}${got === undefined ? '' : ` — ${JSON.stringify(got)}`}`); } };
const sql = readFileSync(NEW_DB_FILE, 'utf8');
const old = readFileSync('scripts/fixtures/lk4-schema-2.1.0.sql', 'utf8');
const client = (url: string) => buildDatabaseClient('REMOTE', url, { load: require, sqliteAdapter: () => { throw Error('SQLite'); }, selectDialect: () => {} });
const wrap = (f: Fixture) => ({ $queryRawUnsafe: (s: string, ...v: any[]) => f.admin.query(s, v), $executeRawUnsafe: async (s: string, ...v: any[]) => (await f.admin.query(s, v)).affectedRows });
const rejected = async (p: Promise<any>) => p.then(() => null, (e: any) => e);

function pure() {
  const m = parseManifest(sql);
  check('в образце все таблицы', m.tables.length === (sql.match(/CREATE TABLE/g) || []).length, m.tables.length);
  check('связи разобраны', m.foreignKeys.length === (sql.match(/ADD CONSTRAINT/g) || []).length, m.foreignKeys.length);
  check('у каждой таблицы есть колонки и ключ', m.tables.every((t) => t.columns.length > 0 && /PRIMARY KEY|UNIQUE INDEX/.test(t.createSql)));
  check('расширяем только вверх', needsWidening('varchar(191)', 'text') && needsWidening('varchar(191)', 'varchar(500)') && !needsWidening('text', 'varchar(191)') && !needsWidening('longtext', 'text') && !needsWidening('int', 'text') && !needsWidening('text', 'text'));
}

async function onServer(server: string) {
  const made: Fixture[] = [];
  const make = async (charset?: string) => { const f = await makeFixture(server, { charset }); made.push(f); return f; };
  const manifest = parseManifest(sql);
  const clients: any[] = [];
  const open = (url: string) => { const c = client(url); clients.push(c); return c; };
  try {
    const empty = await make();
    const say = (name: string, ok: boolean, got?: unknown) => check(`${empty.label}: ${name}`, ok, got);
    // Два компьютера впервые подключаются к пустой базе одновременно
    const both = await Promise.all([upgradeMysqlSchema(open(empty.url), sql), upgradeMysqlSchema(open(empty.url), sql)]);
    say('таблицы создал один, второй нашёл готовые', both.filter((r) => r.applied.length === 0).length === 1, both.map((r) => r.applied.length));
    say('предупреждений нет', both.every((r) => !r.warnings.length), both.flatMap((r) => r.warnings));
    say('номер схемы записан', both.every((r) => r.version === SCHEMA_VERSION) && Number((await empty.exec("SELECT COUNT(*) n FROM AppSetting WHERE `key`='lk.schema.version'"))[0].n) === 1);
    say('повторное сравнение пустое', planSchema(manifest, await readLiveSchema(wrap(empty))).length === 0, planSchema(manifest, await readLiveSchema(wrap(empty))).map((s) => s.title).slice(0, 5));

    // База LK_4 2.1.0 с данными
    const prev = await make();
    await prev.exec(old);
    await prev.exec("INSERT INTO Project (id,name) VALUES ('p1','Проект Ёлка'); INSERT INTO Tag (id,projectId,identifier) VALUES ('t1','p1','K-001'),('t2','p1','K-001')").catch((e: any) => { throw Error(`данные LK_4: ${e.message}`); });
    const up = await upgradeMysqlSchema(open(prev.url), sql);
    say('база LK_4 дополнена', up.applied.length > 0 && !up.warnings.length, up.warnings);
    say('после дополнения отличий нет', planSchema(manifest, await readLiveSchema(wrap(prev))).length === 0);
    say('данные целы, код тега заполнен один раз', (await prev.exec('SELECT name FROM Project'))[0].name === 'Проект Ёлка' && Number((await prev.exec('SELECT COUNT(codeKey) n FROM Tag'))[0].n) === 1);
    const long = 'Очень длинное название '.repeat(60);
    const db = open(prev.url);
    await db.project.update({ where: { id: 'p1' }, data: { name: long } });
    say('название длиннее 191 знака сохраняется', (await db.project.findUnique({ where: { id: 'p1' } })).name === long);

    // Обрывок: прерванное дополнение и потерянные колонки
    const part = await make('CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci');
    await part.exec(old.replace(/utf8mb4_unicode_ci/g, 'utf8mb4_general_ci'));
    await part.exec('SET FOREIGN_KEY_CHECKS=0; DROP TABLE ChatMention; DROP TABLE Notification; DROP TABLE DocRemark; DROP TABLE DocRegisterItemTag; SET FOREIGN_KEY_CHECKS=1; ALTER TABLE `User` DROP COLUMN extraPositions; ALTER TABLE `Project` DROP COLUMN origin');
    const mend = await upgradeMysqlSchema(open(part.url), sql);
    say('обрывок восстановлен, сортировка строк прежняя', !mend.warnings.length && planSchema(manifest, await readLiveSchema(wrap(part))).length === 0, mend.warnings);

    // Пользователь без прав на структуру
    const u = `lkfix_${prev.name.slice(-8)}`;
    const u2 = new URL(prev.url); u2.username = u; u2.password = 'fixture';
    await prev.exec(`CREATE USER '${u}'@'%' IDENTIFIED BY 'fixture'`);
    try {
      await prev.exec(`GRANT SELECT, INSERT, UPDATE, DELETE ON \`${prev.name}\`.* TO '${u}'@'%'`);
      const plain = (url: string) => { const x = new URL(url); if (/^MySQL/.test(prev.label)) x.search = '?ssl=trust'; return x.toString(); };
      const same = await upgradeMysqlSchema(open(plain(u2.toString())), sql);
      say('без прав на структуру готовая база работает', same.applied.length === 0 && same.version === SCHEMA_VERSION);
      await prev.exec('DROP TABLE ChatDraft');
      const no = await rejected(upgradeMysqlSchema(open(plain(u2.toString())), sql));
      say('без прав и без таблицы — понятный отказ', no?.code === 'DB_SCHEMA' && /администратора/.test(no.message) && /ChatDraft/.test(no.message), no?.message);
    } finally { await prev.exec(`DROP USER '${u}'@'%'`); }

    // Чужая база
    const other = await make();
    await other.exec('CREATE TABLE wp_posts (id INT PRIMARY KEY)');
    const foreign = await rejected(upgradeMysqlSchema(open(other.url), sql));
    say('чужую базу не трогаем', foreign?.code === 'DB_FOREIGN' && Number((await other.exec('SELECT COUNT(*) n FROM information_schema.tables WHERE table_schema=DATABASE()'))[0].n) === 1, foreign?.message);
    console.log(`  ${empty.label}: готово`);
  } finally {
    for (const c of clients) await c.$disconnect().catch(() => {});
    for (const f of made) await f.drop().catch(() => {});
  }
}

async function main() {
  pure();
  if (!skipWithoutMysql()) await Promise.all(fixtureServers().map(onServer));
  console.log(`Проверок: ${total}, провалено: ${failed}`);
  if (failed) process.exitCode = 1;
}
void main().catch((e) => { console.error('✗', e); process.exit(1); });
