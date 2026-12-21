/**
 * Неприменённый пакет реестра держит свои установки (specs/tagging-design-part2.md, «Блокировка»):
 * уплотнение номеров и сверка XML на них ждут, пока пакет применят или отменят. Отдельный модуль
 * без зависимостей, чтобы server/tagRegistry.ts и пакет (server/tagRegistryImport.ts) не ссылались
 * друг на друга по кругу.
 */
export async function unitsHeldByPackages(db: any, projectId: string): Promise<Map<number, { fileName: string; holder: string; revision: string }>> {
  const out = new Map<number, { fileName: string; holder: string; revision: string }>();
  const open = await db.tagImportBatch.findMany({ where: { projectId, status: 'planned' }, omit: { fileBase64: true, snapshotJson: true } }).catch(() => []);
  if (!open.length) return out;
  const rows = await db.tagImportRow.findMany({ where: { batchId: { in: open.map((b: any) => b.id) }, positionId: { not: null }, decision: { notIn: ['same', 'foreign'] } }, select: { batchId: true, positionId: true } });
  const ids = [...new Set(rows.map((r: any) => r.positionId))] as string[];
  const pos = ids.length ? await db.tagPosition.findMany({ where: { id: { in: ids } }, select: { id: true, unitNo: true } }) : [];
  const unitOf = new Map<string, number>(pos.map((p: any) => [p.id, p.unitNo]));
  for (const r of rows) {
    const u = unitOf.get(r.positionId);
    const b = open.find((x: any) => x.id === r.batchId);
    if (u !== undefined && b && !out.has(u)) out.set(u, { fileName: b.fileName, holder: b.holderName || b.createdByName || '', revision: b.revision || '' });
  }
  return out;
}

/** Текст отказа: установку держит пакет реестра */
export function heldText(unitNo: number, h: { fileName: string; holder: string; revision: string }, what: string): string {
  return `${what} в U${String(unitNo).padStart(3, '0')} подождёт: по установке идёт пакет реестра «${h.fileName}»${h.revision ? ` (rev ${h.revision})` : ''}, ведёт ${h.holder || 'другой инженер'}. Примените или отмените пакет на вкладке «Сверка»`;
}
