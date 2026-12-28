/**
 * Готовые скрипты общей базы MySQL/MariaDB для администратора.
 *
 *   npx tsx scripts/build-mariadb-sql.ts          # пересобрать файлы в deploy/mariadb
 *   npx tsx scripts/build-mariadb-sql.ts --check  # только сверить: код 1, если файлы устарели
 *
 * Программа при запуске дополняет базу сама. Эти файлы нужны, когда пользователю базы не
 * дали права менять структуру: тогда их один раз выполняет администратор. Одной схемы Prisma мало: часть таблиц и уникальных ключей заводит сам код
 * (server/ddl.ts), а выгрузку Prisma не принимает MySQL 8 — у TEXT там умолчание
 * пишется только выражением: DEFAULT ('').
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createIndexSql, createTableSql, type TableSpec } from '../server/ddl';
import { SHARING_TABLES } from '../server/fileSharing';
import { E3_BRIDGE_TOKEN_TABLE } from '../server/e3bridge/pairing';
import { E3_BRIDGE_JOURNAL_TABLE } from '../server/e3bridge/journal';
import { TABLES as TAG_POLICY_TABLES } from '../server/routes/tagPolicy';

/** Таблица убранного Конструктора: данные остаются в базе, поэтому и ключ «одна ревизия — один выпуск» остаётся */
const KEPT_KEYS: TableSpec[] = [{ table: 'SelectionIssue', cols: [], indexes: [{ name: 'SelectionIssue_listId_rev_key', cols: ['listId', 'rev'], unique: true }] }];

const DEPLOY = path.resolve(__dirname, '../../../deploy/mariadb');
export const NEW_DB_FILE = path.join(DEPLOY, 'lk4-new.sql');
/** Та же схема рядом с программой: по ней сервер при запуске сам дополняет базу (server/mysqlSchema.ts) */
export const RUNTIME_FILE = path.resolve(__dirname, '../prisma/mysql-schema.sql');
export const UPGRADE_FILE = path.join(DEPLOY, 'lk3-to-lk4.sql');
const TAIL_MARK = '-- ==== Таблицы и ключи, которых нет в схеме Prisma (собирает apps/lkin/scripts/build-mariadb-sql.ts) ====';

/** MySQL 8 не принимает DEFAULT 'x' у TEXT (ошибка 1101), а DEFAULT ('x') понимают и он, и MariaDB 10.6+. */
export const textDefaultsForMysql8 = (sql: string): string =>
  sql.replace(/(\b(?:LONG|MEDIUM|TINY)?TEXT\b[^,;\n]*? DEFAULT )('(?:[^']|'')*')/g, '$1($2)');

/** Ключ добавляется, только если такого имени ещё нет: у MySQL нет CREATE INDEX IF NOT EXISTS. */
function guardedIndex(table: string, name: string, cols: string[], unique: boolean): string {
  const create = createIndexSql('mysql', table, name, cols, unique).replace(/'/g, "''");
  return `SET @lk = (SELECT IF(COUNT(*) = 0, '${create}', 'DO 0') FROM information_schema.statistics\n`
    + `  WHERE table_schema = DATABASE() AND LOWER(table_name) = '${table.toLowerCase()}' AND index_name = '${name}');\n`
    + 'PREPARE lk FROM @lk; EXECUTE lk; DEALLOCATE PREPARE lk;';
}

/** Всё, что программа на общей базе создала бы сама, будь у неё права. Повторный запуск безопасен. */
export function codeOnlySql(): string {
  const own: TableSpec[] = [...SHARING_TABLES, E3_BRIDGE_TOKEN_TABLE, E3_BRIDGE_JOURNAL_TABLE];
  const parts = own.flatMap((t) => [`${createTableSql('mysql', t.table, t.cols)};`, ...(t.indexes || []).map((i) => guardedIndex(t.table, i.name, i.cols, !!i.unique))]);
  // В схеме Prisma эти таблицы есть, а уникального ключа, который держит правило данных, нет
  for (const t of [...KEPT_KEYS, ...TAG_POLICY_TABLES]) for (const i of t.indexes || []) if (i.unique) parts.push(guardedIndex(t.table, i.name, i.cols, true));
  return `${TAIL_MARK}\n\n${parts.join('\n\n')}\n`;
}

function prismaSql(): string {
  const root = path.resolve(__dirname, '..');
  const cli = path.join(root, 'node_modules/prisma/build/index.js');
  const r = spawnSync(process.execPath, [cli, 'migrate', 'diff', '--from-empty', '--to-schema', 'prisma/schema.mariadb.prisma', '--script'], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0 || !r.stdout.includes('CREATE TABLE')) throw new Error(`prisma migrate diff: ${r.stderr || r.stdout}`);
  return r.stdout.replace(/\r\n/g, '\n').trimEnd();
}

export function newDatabaseSql(): string {
  return '-- Новая общая база LK_4 для MariaDB 10.6+ или MySQL 8.0.13+. Выполнять один раз на ПУСТОЙ базе (utf8mb4).\n'
    + '-- Файл собран программой, руками не править: apps/lkin/scripts/build-mariadb-sql.ts\n\n'
    + `${textDefaultsForMysql8(prismaSql())}\n\n${codeOnlySql()}`;
}

/** Дополнение базы LK_3 написано руками; собирается только общий хвост после отметки. */
export function upgradeSql(current: string): string {
  const head = textDefaultsForMysql8(current.replace(/\r\n/g, '\n').split(TAIL_MARK)[0].trimEnd());
  return `${head}\n\n${codeOnlySql()}`;
}

if (/build-mariadb-sql\.ts$/.test(process.argv[1] || '')) {
  const check = process.argv.includes('--check');
  const fresh = newDatabaseSql();
  const files: Array<[string, string]> = [[NEW_DB_FILE, fresh], [RUNTIME_FILE, fresh], [UPGRADE_FILE, upgradeSql(readFileSync(UPGRADE_FILE, 'utf8'))]];
  let stale = 0;
  for (const [file, sql] of files) {
    const same = existsSync(file) && readFileSync(file, 'utf8').replace(/\r\n/g, '\n') === sql;
    if (!same && !check) writeFileSync(file, sql);
    if (!same) stale++;
    console.log(`${path.basename(file)}: ${same ? 'совпадает' : check ? 'УСТАРЕЛ' : 'записан'}`);
  }
  process.exit(check && stale ? 1 : 0);
}
