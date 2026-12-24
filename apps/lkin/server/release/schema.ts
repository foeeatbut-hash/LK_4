/** Номер схемы базы: он решает, заработает ли новая версия в этой базе. */
import { SCHEMA_VERSION_KEY } from '../schemaVersion.js';
import type { Db } from './store.js';


export async function schemaInDb(db: Db): Promise<number> {
  const row = await db.appSetting.findFirst({ where: { key: SCHEMA_VERSION_KEY, userId: null }, select: { value: true } });
  const n = Number(row?.value);
  return Number.isInteger(n) && n > 0 ? n : 0;
}
