/**
 * Готовые скрипты общей базы (deploy/mariadb): администратор выполняет их сам, а программа
 * работает без права менять структуру. Поэтому всё, что код завёл бы на ходу, обязано быть в файле.
 *
 * Запуск: npx tsx scripts/test-mariadb-sql.ts
 */
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { NEW_DB_FILE, RUNTIME_FILE, UPGRADE_FILE, codeOnlySql, newDatabaseSql, textDefaultsForMysql8, upgradeSql } from './build-mariadb-sql';
import { ensureTables, setDialect, type TableSpec } from '../server/ddl';

let failed = 0; let total = 0;
const check = (name: string, ok: boolean, got?: unknown) => {
  total++;
  if (!ok) { failed++; console.error(`✗ ${name}${got === undefined ? '' : ` — ${JSON.stringify(got)}`}`); }
};
const read = (f: string) => readFileSync(f, 'utf8').replace(/\r\n/g, '\n');

async function main() {
  const fresh = read(NEW_DB_FILE); const upgrade = read(UPGRADE_FILE);
  check('lk4-new.sql соответствует схеме (иначе: npx tsx scripts/build-mariadb-sql.ts)', fresh === newDatabaseSql());
  check('prisma/mysql-schema.sql совпадает с lk4-new.sql', read(RUNTIME_FILE) === fresh);
  check('общий хвост lk3-to-lk4.sql соответствует коду', upgrade === upgradeSql(upgrade));

  check('умолчание TEXT — выражением', textDefaultsForMysql8("`a` TEXT NOT NULL DEFAULT '', `b` VARCHAR(191) DEFAULT 'x'") === "`a` TEXT NOT NULL DEFAULT (''), `b` VARCHAR(191) DEFAULT 'x'");
  for (const [name, sql] of [['новая база', fresh], ['дополнение', upgrade]]) {
    check(`${name}: нет умолчаний TEXT, которые отвергает MySQL 8`, !/TEXT[^,;\n]*DEFAULT '/.test(sql));
    check(`${name}: ничего не удаляет`, !/\b(DROP|TRUNCATE|DELETE FROM)\b/i.test(sql));
  }

  // Каждая таблица и каждый уникальный ключ, которые умеет завести код
  const tables = new Set([...fresh.matchAll(/CREATE TABLE (?:IF NOT EXISTS )?`(\w+)`/g)].map((m) => m[1]));
  const unique = new Map<string, Set<string>>();
  const addKey = (t: string, cols: string) => unique.set(t, (unique.get(t) || new Set()).add(cols.replace(/[`\s]/g, '')));
  for (const block of fresh.matchAll(/CREATE TABLE (?:IF NOT EXISTS )?`(\w+)`([\s\S]*?);\n/g)) for (const k of block[2].matchAll(/UNIQUE INDEX `[^`]+`\(([^)]*)\)/g)) addKey(block[1], k[1]);
  for (const k of fresh.matchAll(/CREATE UNIQUE INDEX `[^`]+` ON `(\w+)` ?\(([^)]*)\)/g)) addKey(k[1], k[2]);
  let seen = 0;
  for (const file of readdirSync('server', { recursive: true }) as string[]) {
    if (!file.endsWith('.ts')) continue;
    const text = readFileSync(path.join('server', file), 'utf8');
    if (!/ddl\.js'/.test(text)) continue;
    for (const part of text.split(/(?=\btable: ')/).slice(1)) {
      const table = /^table: '(\w+)'/.exec(part)?.[1]; if (!table) continue;
      seen++;
      check(`${file}: таблица ${table} есть в скрипте`, tables.has(table));
      for (const k of part.matchAll(/cols: \[((?:'\w+'(?:, )?)+)\], unique: true/g)) {
        const cols = k[1].replace(/[' ]/g, '');
        check(`${file}: уникальный ключ ${table}(${cols}) есть в скрипте`, !!unique.get(table)?.has(cols));
      }
    }
  }
  check('таблицы кода найдены', seen > 40, seen);
  check('дополнение содержит те же таблицы кода', upgrade.endsWith(codeOnlySql()));

  // Сервер с lower_case_table_names=1 отдаёт имена строчными, а прав на структуру у пользователя нет
  setDialect('mysql');
  const spec: TableSpec = { table: 'User', existingOnly: true, cols: [{ name: 'id', kind: 'text', pk: true }], indexes: [{ name: 'User_a_idx', cols: ['id'] }] };
  const ddl: string[] = [];
  const db = (indexes: any[]) => ({
    $queryRawUnsafe: async (sql: string) => (/statistics/.test(sql) ? indexes : [{ t: 'user', c: 'id' }]),
    $executeRawUnsafe: async (sql: string) => { ddl.push(sql); throw Object.assign(new Error("INDEX command denied to user 'lk'@'x'"), { code: 'ER_TABLEACCESS_DENIED_ERROR' }); },
  });
  check('«user» — это таблица User; запрет на обычный индекс раздел не закрывает', (await ensureTables(db([]), [spec], undefined, true)) === '' && ddl.length === 1, ddl);
  ddl.length = 0;
  check('такой же индекс под другим именем второй раз не создаётся', (await ensureTables(db([{ t: 'user', n: 'other', c: 'id', nu: 1 }]), [spec], undefined, true)) === '' && !ddl.length, ddl);
  const strict = { ...spec, indexes: [{ name: 'User_a_key', cols: ['id'], unique: true }] };
  check('без уникального ключа — отказ с причиной', /User_a_key не создан/.test(await ensureTables(db([]), [strict], undefined, true)));

  console.log(`Проверок: ${total}, провалено: ${failed}`);
  if (failed) process.exit(1);
}
void main();
