/**
 * Пункт 3.4: влияние изменения тегов на документы проекта (строго только чтение).
 * Читает DocRegisterItemTag / DocRegisterItem / DocRegisterItemRevision, ничего не изменяет.
 */
export interface TagDocImpactItem {
  docId: string;
  code: string;
  title: string;
  revision: string;
}

export interface TagDocImpactSummary {
  tag: string;
  count: number;
  docs: TagDocImpactItem[];
}

export async function getTagDocImpact(db: any, projectId: string, tags: string[]): Promise<Record<string, TagDocImpactSummary>> {
  const clean = [...new Set(tags.map((t) => String(t || '').trim()).filter(Boolean))];
  const out: Record<string, TagDocImpactSummary> = {};
  for (const t of clean) out[t] = { tag: t, count: 0, docs: [] };
  if (clean.length === 0) return out;
  try {
    const tagRows = await db.tag.findMany({
      where: { projectId, identifier: { in: clean } },
      select: { id: true, identifier: true },
    });
    if (!tagRows.length) return out;
    const idToIdent = new Map<string, string>(tagRows.map((r: any) => [String(r.id), String(r.identifier)]));
    const links = await db.docRegisterItemTag.findMany({
      where: { tagId: { in: [...idToIdent.keys()] } },
      select: { tagId: true, itemId: true },
    });
    if (!links.length) return out;
    const itemIds = [...new Set(links.map((l: any) => String(l.itemId)))];
    const docs = await db.docRegisterItem.findMany({
      where: { id: { in: itemIds }, projectId },
      select: {
        id: true,
        contractorNo: true,
        ownerNo: true,
        vendorNo: true,
        vdrCode: true,
        titleRu: true,
        titleEn: true,
        revision: true,
      },
    });
    const docById = new Map<string, any>(docs.map((d: any) => [String(d.id), d]));
    for (const l of links) {
      const ident = idToIdent.get(String(l.tagId));
      const d = docById.get(String(l.itemId));
      if (!ident || !d) continue;
      const entry = out[ident];
      if (!entry.docs.some((x) => x.docId === String(d.id))) {
        entry.docs.push({
          docId: String(d.id),
          code: String(d.contractorNo || d.ownerNo || d.vendorNo || d.vdrCode || ''),
          title: String(d.titleRu || d.titleEn || ''),
          revision: String(d.revision || ''),
        });
        entry.count = entry.docs.length;
      }
    }
  } catch (err: any) {
    // В тестовой БД таблицы документооборота могут отсутствовать; прочие ошибки логируем, не скрывая сбой.
    const code = String(err?.code || '');
    const msg = String(err?.message || '');
    const isMissingTable = code === 'P2021' || /no such table|does not exist/i.test(msg);
    if (!isMissingTable) {
      console.warn('[taggingDocImpact] failed to query document impact:', msg || err);
    }
  }
  return out;
}
