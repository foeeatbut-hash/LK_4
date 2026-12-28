/** Права на справочник и его настройки в общей базе. AppSetting — существующее хранилище JSON. */
import { createHash } from 'node:crypto';
export type CatalogAction = 'edit' | 'import';
export interface CatalogGrant { userId: string; action: CatalogAction; classId?: string; manufacturerId?: string }
const settingId = (key: string) => `cat-${createHash('sha256').update(key).digest('hex')}`;
export const catalogFailure = (status: number, message: string): never => { throw Object.assign(new Error(message), { status }); };
export async function catalogSetting(db: any, key: string, fallback: any): Promise<any> {
  const row = await db.appSetting.findUnique({ where: { id: settingId(key) } });
  return row ? JSON.parse(row.value) : fallback;
}
/**
 * Настройка в том виде, как лежит в базе. Нужна, чтобы записать «по старому
 * значению»: разобранный JSON уже не сравнить с тем, что в строке.
 */
export async function catalogSettingRaw(db: any, key: string): Promise<string | null> {
  const row = await db.appSetting.findUnique({ where: { id: settingId(key) } });
  return row ? row.value : null;
}
/**
 * Записать настройку, только если она не менялась с чтения. Пока человек правил, коллега мог записать своё; без
 * заявки вторая запись молча стёрла бы первую. `before` — строка, которую
 * читали, или null, если настройки ещё не было.
 */
export async function claimCatalogSetting(db: any, key: string, before: string | null, value: any, conflict: string): Promise<void> {
  const id = settingId(key);
  if (before === null) {
    try { await db.appSetting.create({ data: { id, key, value: JSON.stringify(value) } }); }
    catch (e: any) { if (e?.code === 'P2002') catalogFailure(409, conflict); throw e; }
    return;
  }
  const claim = await db.appSetting.updateMany({ where: { id, value: before }, data: { value: JSON.stringify(value) } });
  if (claim.count !== 1) catalogFailure(409, conflict);
}
export async function catalogGrants(db: any): Promise<CatalogGrant[]> { return catalogSetting(db, 'catalog_grants', []); }
export async function catalogAllowed(db: any, user: any, action: CatalogAction, document: any, can: (u: any, p: string) => boolean): Promise<boolean> {
  if (!user?.id || user.isActive === false) return false;
  if (can(user, `catalog.${action}`) || can(user, 'catalog.manage')) return true;
  if (user.validUntil && new Date(user.validUntil).getTime() < Date.now()) return false;
  return (await catalogGrants(db)).some(g => g.userId === user.id && g.action === action &&
    (!g.classId || g.classId === document?.classId) &&
    (!g.manufacturerId || g.manufacturerId === document?.manufacturerId));
}
/** Своя запись проекта в общий справочник не выходит */
export async function assertGlobalFamily(db: any, entity: string, id: string): Promise<void> {
  if (entity !== 'family' || !id) return;
  const row = await db.catalogFamily.findUnique({ where: { id }, select: { projectId: true } });
  if (row?.projectId != null) catalogFailure(404, 'Запись общего каталога не найдена');
}
