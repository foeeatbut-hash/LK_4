/**
 * Временная заглушка до слияния с новыми «Тегами»: подписи согласованы, работу делает их файл.
 * «Оборудование» зовёт эти функции внутри своей транзакции, под общим замком `tags:<проект>`.
 */
export interface TagActor { id: string | null; name: string }
export interface PositionTagRow { id: string; identifier: string; brand: string; department: string; wbs: string; fluid: string; metadata: string | null }
/** Действующие теги по номеру позиции оборудования */
export async function positionTags(db: any, projectId: string): Promise<Map<string, PositionTagRow[]>> {
  const out = new Map<string, PositionTagRow[]>();
  for (const t of await db.tag.findMany({ where: { projectId, metadata: { contains: '"posId"' } }, orderBy: { identifier: 'asc' } })) {
    let posId = ''; try { posId = String(JSON.parse(t.metadata || '{}').posId || ''); } catch { /* чужая запись */ }
    if (posId) out.set(posId, [...(out.get(posId) || []), t]);
  }
  return out;
}
export async function syncTags(_tx: any, _projectId: string, _actor: TagActor): Promise<void> { /* новые «Теги» */ }
export async function giveTags(_tx: any, _projectId: string, _posIds: string[], _actor: TagActor): Promise<void> { /* новые «Теги» */ }
export async function dropTags(_tx: any, _projectId: string, _posIds: string[], _actor: TagActor): Promise<void> { /* новые «Теги» */ }
