/**
 * Структура общей базы MySQL/MariaDB: создать с нуля или дополнить.
 *
 * Образец один — deploy/mariadb/lk4-new.sql, собранный из схемы Prisma
 * (scripts/build-mariadb-sql.ts). Сборка кладёт его рядом с программой как
 * prisma/mysql-schema.sql. Пустая база и база прежней версии проходят один и
 * тот же путь: сравнить с образцом и добавить недостающее.
 *
 * Что разрешено: новые таблицы, колонки, ключи; расширение коротких текстов
 * (VARCHAR → длиннее или TEXT); снятие NOT NULL там, где поле стало
 * необязательным. Ничего не удаляется, не сужается и не переименовывается,
 * строки не меняются — прежняя версия программы продолжает работать с той же базой.
 *
 * Выполняется под GET_LOCK (server/schemaRuntime.ts): два компьютера,
 * запущенные одновременно, не мешают друг другу. DDL в MySQL фиксируется сразу,
 * поэтому прерванное дополнение просто продолжается при следующем запуске.
 */
import { randomUUID } from 'node:crypto';
import { isDdlDenied, isDuplicateColumn, isDuplicateIndex } from './ddl.js';
import { withSchemaConnection, type SchemaConnection } from './schemaRuntime.js';
import { SCHEMA_VERSION, SCHEMA_VERSION_KEY } from './schemaVersion.js';
import { backfillTagCodeKeys } from './tagCodeKey.js';

export interface ManifestColumn { name: string; type: string; nullable: boolean; autoIncrement: boolean; ddl: string }
export interface ManifestIndex { name: string; unique: boolean; columns: string[]; parts: string }
export interface ManifestForeignKey { table: string; column: string; refTable: string; ddl: string }
export interface ManifestTable { name: string; createSql: string; columns: ManifestColumn[]; indexes: ManifestIndex[] }
export interface SchemaManifest { tables: ManifestTable[]; foreignKeys: ManifestForeignKey[] }

const COLLATE = 'utf8mb4_unicode_ci';
const id = (name: string) => `\`${name.replace(/`/g, '``')}\``;

/** Разделить список по запятым верхнего уровня: скобки и строки не режутся. */
function splitTop(body: string): string[] {
  const out: string[] = [];
  let depth = 0, quoted = false, start = 0;
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (quoted) {
      if (c === "'") { if (body[i + 1] === "'") i++; else quoted = false; }
    } else if (c === "'") quoted = true;
    else if (c === '(') depth++;
    else if (c === ')') depth--;
    else if (c === ',' && depth === 0) { out.push(body.slice(start, i).trim()); start = i + 1; }
  }
  out.push(body.slice(start).trim());
  return out.filter(Boolean);
}

/** `a`, `b`(191) → имена колонок без длины префикса */
const indexColumns = (parts: string): string[] => [...parts.matchAll(/`([^`]+)`/g)].map((m) => m[1]);

/** Тип в виде, в котором его можно сравнивать: MySQL 8 и MariaDB пишут int и int(11), json и longtext. */
export function normalType(raw: string): string {
  const t = raw.trim().toLowerCase().replace(/\s+/g, ' ');
  if (/^(boolean|bool|tinyint(\(1\))?)$/.test(t)) return 'tinyint';
  if (/^(int|integer)(\(\d+\))?$/.test(t)) return 'int';
  if (/^bigint(\(\d+\))?$/.test(t)) return 'bigint';
  if (/^double( precision)?$/.test(t)) return 'double';
  return t;
}

export function parseManifest(sql: string): SchemaManifest {
  const tables: ManifestTable[] = [];
  const foreignKeys: ManifestForeignKey[] = [];
  const text = sql.replace(/\r\n/g, '\n').replace(/^--.*$/gm, '');
  for (const m of text.matchAll(/CREATE TABLE (?:IF NOT EXISTS )?`(\w+)` \(([\s\S]*?)\)( (?:DEFAULT CHARACTER SET|ENGINE=)[^;]*);/g)) {
    const table: ManifestTable = { name: m[1], createSql: '', columns: [], indexes: [] };
    for (const part of splitTop(m[2])) {
      const index = /^(UNIQUE )?INDEX `([^`]+)`\s*\(([\s\S]*)\)$/.exec(part);
      if (index) { table.indexes.push({ name: index[2], unique: !!index[1], columns: indexColumns(index[3]), parts: index[3] }); continue; }
      if (/^PRIMARY KEY/.test(part)) continue;
      const col = /^`([^`]+)` ((?:DOUBLE PRECISION|\w+)(?:\([^)]*\))?)([\s\S]*)$/.exec(part);
      if (!col) throw new Error(`Образец схемы: не разобрана строка таблицы ${m[1]}: ${part.slice(0, 80)}`);
      table.columns.push({ name: col[1], type: normalType(col[2]), nullable: !/NOT NULL/.test(col[3]), autoIncrement: /AUTO_INCREMENT/.test(col[3]), ddl: part });
    }
    table.createSql = `CREATE TABLE IF NOT EXISTS \`${m[1]}\` (${m[2].trim()}) ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE ${COLLATE}`;
    tables.push(table);
  }
  const byName = new Map(tables.map((t) => [t.name, t]));
  // Хвост файла: ключи, которых нет в схеме Prisma. Внутри PREPARE они лежат строкой
  for (const m of text.matchAll(/CREATE (UNIQUE )?INDEX `([^`]+)` ON `([^`]+)` ?\(([^)]*)\)/g)) {
    byName.get(m[3])?.indexes.push({ name: m[2], unique: !!m[1], columns: indexColumns(m[4]), parts: m[4] });
  }
  for (const m of text.matchAll(/ALTER TABLE `(\w+)` (ADD CONSTRAINT `[^`]+` FOREIGN KEY \(`(\w+)`\) REFERENCES `(\w+)`\([^)]*\)[^;]*);/g)) {
    foreignKeys.push({ table: m[1], column: m[3], refTable: m[4], ddl: m[2] });
  }
  if (!tables.length) throw new Error('Образец схемы пуст.');
  return { tables, foreignKeys };
}

interface LiveColumn { type: string; nullable: boolean }
interface LiveTable { name: string; columns: Map<string, LiveColumn>; indexes: Array<{ name: string; unique: boolean; columns: string[] }>; foreignKeys: Set<string> }
export interface LiveSchema { tables: Map<string, LiveTable>; collation: string }

const low = (v: unknown) => String(v ?? '').toLowerCase();

/** Три запроса к метаданным вместо опроса каждой таблицы: по сети это доли секунды. */
export async function readLiveSchema(db: SchemaConnection): Promise<LiveSchema> {
  const tables = new Map<string, LiveTable>();
  const names = await db.$queryRawUnsafe("SELECT table_name AS t, table_collation AS c FROM information_schema.tables WHERE table_schema = DATABASE() AND table_type = 'BASE TABLE'");
  let collation = '';
  for (const r of names) {
    tables.set(low(r.t), { name: String(r.t), columns: new Map(), indexes: [], foreignKeys: new Set() });
    if (low(r.t) === 'user') collation = String(r.c || '');
  }
  const cols = await db.$queryRawUnsafe('SELECT table_name AS t, column_name AS c, column_type AS ty, is_nullable AS n FROM information_schema.columns WHERE table_schema = DATABASE()');
  for (const r of cols) tables.get(low(r.t))?.columns.set(low(r.c), { type: normalType(String(r.ty)), nullable: low(r.n) === 'yes' });
  const stats = await db.$queryRawUnsafe('SELECT table_name AS t, index_name AS i, column_name AS c, non_unique AS nu FROM information_schema.statistics WHERE table_schema = DATABASE() ORDER BY table_name, index_name, seq_in_index');
  for (const r of stats) {
    const t = tables.get(low(r.t)); if (!t) continue;
    let ix = t.indexes.find((x) => x.name === String(r.i));
    if (!ix) t.indexes.push(ix = { name: String(r.i), unique: Number(r.nu) === 0, columns: [] });
    ix.columns.push(low(r.c));
  }
  const fks = await db.$queryRawUnsafe('SELECT table_name AS t, column_name AS c, referenced_table_name AS r FROM information_schema.key_column_usage WHERE table_schema = DATABASE() AND referenced_table_name IS NOT NULL');
  for (const r of fks) tables.get(low(r.t))?.foreignKeys.add(`${low(r.c)}>${low(r.r)}`);
  return { tables, collation };
}

const TEXT_SIZE: Record<string, number> = { tinytext: 255, text: 65_535, mediumtext: 16_777_215, longtext: 4_294_967_295 };
const BLOB_SIZE: Record<string, number> = { tinyblob: 255, blob: 65_535, mediumblob: 16_777_215, longblob: 4_294_967_295 };
function capacity(type: string, sizes: Record<string, number>): number {
  const v = /^(?:var)?char\((\d+)\)$/.exec(type);
  // VARCHAR считается в символах, TEXT — в байтах: до 4 байт на символ
  if (v && sizes === TEXT_SIZE) return Number(v[1]) / 4;
  return sizes[type] || 0;
}

/** Расширять ли колонку: только тот же род данных и только вверх. */
export function needsWidening(live: string, wanted: string): boolean {
  for (const sizes of [TEXT_SIZE, BLOB_SIZE]) {
    const a = capacity(live, sizes), b = capacity(wanted, sizes);
    if (a && b) return b > a;
  }
  return false;
}

export interface SchemaStep {
  kind: 'table' | 'column' | 'widen' | 'unique' | 'index' | 'foreign';
  table: string;
  title: string;
  sql: string;
  /** Без этого шага программа работать не может */
  required: boolean;
  /** Тот же шаг по частям: одна неудачная колонка не должна мешать остальным */
  parts?: string[];
}

/** Сравнить базу с образцом. Пустой список — база готова. */
export function planSchema(manifest: SchemaManifest, live: LiveSchema): SchemaStep[] {
  const steps: SchemaStep[] = [];
  const collate = (sql: string) => (/^utf8mb4_/.test(live.collation) ? sql.replace(`COLLATE ${COLLATE}`, `COLLATE ${live.collation}`) : sql);
  const created = new Set<string>();
  for (const t of manifest.tables) {
    const now = live.tables.get(t.name.toLowerCase());
    const addIndex = (ix: ManifestIndex): SchemaStep => ({
      kind: ix.unique ? 'unique' : 'index', table: t.name, required: false,
      title: `${ix.unique ? 'уникальный ключ' : 'индекс'} ${t.name}(${ix.columns.join(', ')})`,
      sql: `CREATE ${ix.unique ? 'UNIQUE ' : ''}INDEX ${id(ix.name)} ON ${id(t.name)} (${ix.parts})`,
    });
    if (!now) {
      created.add(t.name.toLowerCase());
      steps.push({ kind: 'table', table: t.name, title: `таблица ${t.name}`, sql: collate(t.createSql), required: true });
      // Ключи из хвоста файла внутри CREATE TABLE не стоят
      for (const ix of t.indexes) if (!t.createSql.includes(`INDEX \`${ix.name}\``)) steps.push(addIndex(ix));
      continue;
    }
    const add: string[] = [], widen: string[] = [], addNames: string[] = [], widenNames: string[] = [];
    for (const c of t.columns) {
      const cur = now.columns.get(c.name.toLowerCase());
      if (!cur) { add.push(`ADD COLUMN ${c.ddl}`); addNames.push(c.name); continue; }
      if (needsWidening(cur.type, c.type) || (c.nullable && !cur.nullable && !c.autoIncrement && cur.type === c.type)) {
        // Пустые значения в колонке, которая в базе необязательная, а в образце обязательная,
        // NOT NULL не пропустил бы: расширяем, не трогая обязательность
        const keepNull = cur.nullable && !c.nullable;
        // TEXT целиком в ключ не помещается: прежний индекс той же командой заменяется индексом по началу текста
        const swap = t.indexes.filter((ix) => !ix.unique && ix.parts.includes(`\`${c.name}\`(`)).flatMap((ix) => now.indexes
          .filter((x) => !x.unique && x.columns.join(',') === ix.columns.map(low).join(','))
          .map((x) => `, DROP INDEX ${id(x.name)}, ADD INDEX ${id(x.name)} (${ix.parts})`));
        widen.push(`MODIFY COLUMN ${keepNull ? c.ddl.replace(' NOT NULL', ' NULL') : c.ddl}${swap.join('')}`); widenNames.push(c.name);
      }
    }
    if (add.length) steps.push({ kind: 'column', table: t.name, title: `колонки ${t.name}: ${addNames.join(', ')}`, sql: `ALTER TABLE ${id(t.name)} ${add.join(', ')}`, required: true });
    if (widen.length) steps.push({ kind: 'widen', table: t.name, title: `длина полей ${t.name}: ${widenNames.join(', ')}`, sql: `ALTER TABLE ${id(t.name)} ${widen.join(', ')}`, required: false, parts: widen.map((w) => `ALTER TABLE ${id(t.name)} ${w}`) });
    for (const ix of t.indexes) {
      const want = ix.columns.map(low).join(',');
      const found = now.indexes.some((x) => (ix.unique ? x.unique : true) && x.columns.join(',') === want);
      if (!found) steps.push(addIndex(now.indexes.some((x) => x.name === ix.name) ? { ...ix, name: `${ix.name.slice(0, 56)}_lk5` } : ix));
    }
  }
  for (const fk of manifest.foreignKeys) {
    if (live.tables.get(fk.table.toLowerCase())?.foreignKeys.has(`${fk.column.toLowerCase()}>${fk.refTable.toLowerCase()}`)) continue;
    steps.push({ kind: 'foreign', table: fk.table, title: `связь ${fk.table}.${fk.column} → ${fk.refTable}`, sql: `ALTER TABLE ${id(fk.table)} ${fk.ddl}`, required: created.has(fk.table.toLowerCase()) });
  }
  return steps;
}

/** Чужая база: таблицы есть, а наших основных нет. Таблицы кабинета (lkout_*) не чужие. */
export function looksForeign(live: LiveSchema): boolean {
  const names = [...live.tables.keys()].filter((n) => !n.startsWith('lkout'));
  return names.length > 0 && !['user', 'project', 'appsetting'].some((n) => live.tables.has(n));
}

export class SchemaError extends Error {
  constructor(readonly code: 'DB_SCHEMA' | 'DB_FOREIGN', message: string) { super(message); this.name = 'SchemaError'; }
}

export interface SchemaResult {
  applied: string[];
  /** Не удалось, но программа работает: например, ключ не лёг из-за повторов в данных */
  warnings: string[];
  /** Хватает ли пользователю базы прав менять структуру */
  canUpgrade: boolean;
  version: number;
}

async function readVersion(db: SchemaConnection): Promise<{ id: string; value: number } | null> {
  const rows = await db.$queryRawUnsafe('SELECT `id`, `value` FROM `AppSetting` WHERE `key` = ? AND `userId` IS NULL LIMIT 1', SCHEMA_VERSION_KEY);
  return rows.length ? { id: String(rows[0].id), value: Number(rows[0].value) || 0 } : null;
}

/** Номер только растёт: программа постарше не должна вернуть его назад. */
async function writeVersion(db: SchemaConnection): Promise<number> {
  const now = await readVersion(db);
  if (now && now.value >= SCHEMA_VERSION) return now.value;
  if (now) await db.$executeRawUnsafe('UPDATE `AppSetting` SET `value` = ? WHERE `id` = ?', String(SCHEMA_VERSION), now.id);
  else await db.$executeRawUnsafe('INSERT INTO `AppSetting` (`id`, `key`, `userId`, `value`) VALUES (?, ?, NULL, ?)', randomUUID(), SCHEMA_VERSION_KEY, String(SCHEMA_VERSION));
  return SCHEMA_VERSION;
}

const brief = (e: any) => String(e?.sqlMessage || e?.message || e).split('\n')[0].slice(0, 200);

/**
 * Привести базу к образцу. Бросает SchemaError, если без недостающего работать нельзя.
 * `prisma` — клиент, зарегистрированный в schemaRuntime (замок держит отдельное соединение).
 */
export async function upgradeMysqlSchema(prisma: any, sql: string, log: (m: string) => void = () => {}): Promise<SchemaResult> {
  const manifest = parseManifest(sql);
  const result: SchemaResult = { applied: [], warnings: [], canUpgrade: true, version: 0 };
  await withSchemaConnection(prisma, async (db) => {
    const live = await readLiveSchema(db);
    if (looksForeign(live)) {
      throw new SchemaError('DB_FOREIGN', 'В этой базе лежат данные другой программы. Укажите базу LK-in или новую пустую базу.');
    }
    const steps = planSchema(manifest, live);
    if (steps.length) log(`[Схема] К дополнению: ${steps.length}. База ${live.tables.size ? 'прежней версии' : 'пустая, создаю таблицы'}.`);
    const missing: string[] = [];
    let denied = false;
    for (const step of steps) {
      // Прав нет — остальные шаги дадут тот же отказ; собираем только список недостающего
      if (denied) { if (step.required) missing.push(step.title); continue; }
      try {
        await db.$executeRawUnsafe(step.sql);
        result.applied.push(step.title);
      } catch (e: any) {
        if ((step.kind === 'column' && isDuplicateColumn(brief(e))) || (step.kind !== 'column' && isDuplicateIndex(brief(e)))) continue;
        if (isDdlDenied(e)) denied = true;
        else if (step.parts && step.parts.length > 1) {
          let done = 0;
          for (const part of step.parts) await db.$executeRawUnsafe(part).then(() => { done++; }, (err) => { result.warnings.push(`${step.title}: ${brief(err)}`); });
          if (done) result.applied.push(`${step.title} (${done} из ${step.parts.length})`);
          continue;
        }
        if (step.required) missing.push(step.title);
        else result.warnings.push(`${step.title}: ${brief(e)}`);
        log(`[Схема] Не выполнено: ${step.title}: ${brief(e)}`);
      }
    }
    result.canUpgrade = !denied;
    if (missing.length) {
      const list = missing.slice(0, 5).join('; ') + (missing.length > 5 ? ` и ещё ${missing.length - 5}` : '');
      throw new SchemaError('DB_SCHEMA', denied
        ? `Базу нужно дополнить под эту версию программы, а у пользователя базы нет на это прав. Попросите администратора один раз войти под учётной записью с полными правами на базу. Не хватает: ${list}.`
        : `База не дополнена под эту версию программы. Не хватает: ${list}. Подробности в журнале запуска.`);
    }
    await backfillTagCodeKeys(db, 'mysql', log).catch((e) => result.warnings.push(`коды тегов: ${brief(e)}`));
    result.version = denied ? (await readVersion(db))?.value ?? 0 : await writeVersion(db);
  });
  log(result.applied.length ? `[Схема] База дополнена: ${result.applied.length} изменений.` : '[Схема] База соответствует программе.');
  return result;
}
