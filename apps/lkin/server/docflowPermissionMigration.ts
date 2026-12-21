import { translatedDocflowPermissions } from '../shared/docflowPermissions.js';

const MARKER = 'migration:docflow.permissions.v1';
/** Неразборчивый набор прав: такую запись перенос пропускает, а не обрывается на ней (R2S-12) */
class BrokenPermissions extends Error {}

function translated(raw: string | null): string | null {
  if (!raw) return raw;
  let map: any;
  try { map = JSON.parse(raw); } catch (_) { throw new BrokenPermissions('права не JSON'); }
  if (!map || typeof map !== 'object' || Array.isArray(map)) throw new BrokenPermissions('права не объект');
  const result = translatedDocflowPermissions(map);
  return JSON.stringify(result) === JSON.stringify(map) ? raw : JSON.stringify(result);
}

/**
 * Переносит только имена прав, сохраняя запреты, сроки и личные исключения.
 * Запись с испорченным набором прав (не JSON) пропускается с предупреждением:
 * её права и так не читаются (для программы это «прав нет»), а администратор,
 * пересохранив карточку, запишет уже новые имена. Раньше одна такая запись
 * обрывала весь перенос при каждом запуске, и причина нигде не была видна.
 */
export async function migrateDocflowPermissions(prisma: any, log: (message: string) => void = () => {}): Promise<void> {
  await prisma.$transaction(async (tx: any) => {
    if (await tx.appSetting.findFirst({ where: { key: MARKER, userId: null } })) return;
    const before: Array<{ model: 'role' | 'user'; id: string; permissions: string | null; after: string | null }> = [];
    const skipped: Array<{ model: 'role' | 'user'; id: string; reason: string }> = [];
    for (const model of ['role', 'user'] as const) {
      const rows = await tx[model].findMany({ select: { id: true, permissions: true } });
      for (const row of rows) {
        let after: string | null;
        try { after = translated(row.permissions); } catch (e: any) {
          if (!(e instanceof BrokenPermissions)) throw e;
          skipped.push({ model, id: String(row.id), reason: e.message });
          log(`[Права] Перенос имён прав ДО: запись ${model === 'role' ? 'должности' : 'сотрудника'} ${row.id} пропущена — ${e.message}. Пересохраните её права в «Сотрудниках».`);
          continue;
        }
        if (after !== row.permissions) before.push({ model, ...row, after });
      }
    }
    // Снимок до записи сохраняется вместе с результатом: потерянных прав
    // при переносе не будет, а администратор может сверить исходный набор.
    for (const change of before) {
      const updated = await tx[change.model].updateMany({
        where: { id: change.id, permissions: change.permissions }, data: { permissions: change.after },
      });
      if (updated.count !== 1) throw new Error('Права изменились во время переноса. Повторите запуск.');
    }
    await tx.appSetting.create({ data: { key: MARKER, value: JSON.stringify({ before, skipped, at: new Date().toISOString() }) } });
  });
}
