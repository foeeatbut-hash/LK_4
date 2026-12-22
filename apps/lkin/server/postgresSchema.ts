/**
 * Схема PostgreSQL из адреса базы: postgresql://…/veza_lk?schema=lkin
 *
 * Параметр `schema` — соглашение Prisma, сам драйвер pg его не знает и молча
 * пропускает: все таблицы ложились в public, а резервная копия схемы lkin
 * (deploy/backup.sh) получалась пустой. Здесь он превращается в search_path
 * каждого соединения, и сырой SQL видит те же таблицы, что и Prisma.
 */
const DEFAULT_SCHEMA = 'public';

export function schemaOfUrl(url: string): string {
  let schema = '';
  try { schema = (new URL(url).searchParams.get('schema') || '').trim(); } catch { return DEFAULT_SCHEMA; }
  if (!schema) return DEFAULT_SCHEMA;
  if (!/^[A-Za-z_][A-Za-z0-9_]{0,62}$/.test(schema)) throw new Error('В адресе базы недопустимое имя схемы (?schema=…): только латиница, цифры и подчёркивание.');
  return schema;
}

/** Настройки соединения pg: без ?schema= остаётся один адрес, как раньше. */
export function postgresOptions(url: string): { connectionString: string; options?: string } {
  const schema = schemaOfUrl(url);
  return schema === DEFAULT_SCHEMA ? { connectionString: url } : { connectionString: url, options: `-c search_path="${schema}"` };
}

/**
 * Перед первым обращением к таблицам: схема есть (или заводится), а данные LKIN не
 * остались в public от версии, которая параметр не читала. Во втором случае работать
 * нельзя: программа увидела бы пустую базу и завела бы второй набор таблиц.
 */
export async function preparePostgresSchema(prisma: any, url: string): Promise<void> {
  const schema = schemaOfUrl(url);
  if (schema === DEFAULT_SCHEMA) return;
  const [state] = await prisma.$queryRawUnsafe(
    `SELECT to_regnamespace('"${schema}"') IS NOT NULL AS ready, to_regclass('"${schema}"."User"') IS NOT NULL AS mine, `
    + `(to_regclass('public."User"') IS NOT NULL AND to_regclass('public."DocRegister"') IS NOT NULL) AS old`);
  if (!state.mine && state.old) {
    throw new Error(`В адресе базы указана схема ${schema}, но таблицы LKIN лежат в схеме public (прежняя версия не читала ?schema=). `
      + 'Данные не тронуты. Перенесите таблицы по deploy/README.md, раздел «Данные LKIN в схеме public», или уберите ?schema= из адреса.');
  }
  if (!state.ready) await prisma.$executeRawUnsafe(`CREATE SCHEMA IF NOT EXISTS "${schema}"`);
}
