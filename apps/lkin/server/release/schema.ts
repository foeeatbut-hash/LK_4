/** Номер схемы базы: он решает, заработает ли новая версия в этой базе. */
import type { Db } from './store.js';

export const SCHEMA_VERSION = 1;
const KEY = 'lk.schema.version';

export async function schemaInDb(db: Db): Promise<number> {
  const row = await db.appSetting.findFirst({ where: { key: KEY, userId: null }, select: { value: true } });
  const n = Number(row?.value);
  return Number.isInteger(n) && n > 0 ? n : 0;
}

/** Есть ли у пользователя базы права дополнять таблицы: тогда новая версия сделает это сама при запуске. */
export async function canUpgradeSchema(db: Db): Promise<boolean> {
  try {
    const rows: Record<string, unknown>[] = await db.$queryRawUnsafe('SHOW GRANTS FOR CURRENT_USER()');
    const [{ name }] = await db.$queryRawUnsafe('SELECT DATABASE() AS name') as { name: string }[];
    return rows.map((r) => String(Object.values(r)[0])).some((g) => {
      const m = /^GRANT (.+?) ON (\S+) TO /i.exec(g);
      if (!m) return false;
      const on = m[2].replace(/[`\\]/g, '').toLowerCase();
      return (on === '*.*' || on === `${name}.*`.toLowerCase()) && (/ALL PRIVILEGES/i.test(m[1]) || (/\bCREATE\b(?! (USER|VIEW|ROUTINE|TEMPORARY|TABLESPACE|ROLE))/i.test(m[1]) && /\bALTER\b(?! ROUTINE)/i.test(m[1])));
    });
  } catch { return false; }
}
