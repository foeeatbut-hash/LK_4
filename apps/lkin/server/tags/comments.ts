/**
 * Комментарии и отметка актуальности тега. Лежат в `metadata.descriptions` и `metadata.actuality`:
 * оттуда их читают паспорт тега и другие программы.
 */
import { randomUUID } from 'node:crypto';
import { AppError } from '../context.js';
import { parseMetadata, recordChangeSets, TAG_SOURCE, updateSet } from '../tagHistory.js';
import type { TagComment } from '../../shared/tags/wire.js';

const ORDER = ['critical', 'warning', 'info', 'actual', 'draft'];
const MAX_TEXT = 4000;
interface Item { id?: string; text?: string; comment?: string; status?: string; createdBy?: string; createdById?: string; createdAt?: string }
const itemsOf = (meta: Record<string, any>): Item[] => (Array.isArray(meta.descriptions) ? meta.descriptions : []);

export function commentsOf(metadata: unknown, me: string): TagComment[] {
  return itemsOf(parseMetadata(metadata)).map((d, i) => ({
    id: String(d.id || i), text: [d.text, d.comment].filter(Boolean).join('. '), act: ORDER.includes(String(d.status)) ? String(d.status) : 'info',
    by: String(d.createdBy || ''), at: String(d.createdAt || ''), mine: !!me && d.createdById === me,
  }));
}

/** Дописать или убрать комментарий. Рядом в metadata правят этапы закупки, поэтому запись сверяется с прочитанной версией */
export async function changeComments(tx: any, projectId: string, tagId: string, me: { id: string; name: string }, change: { add?: { text: string; act: string }; remove?: string }): Promise<void> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const tag = await tx.tag.findUnique({ where: { id: tagId } });
    if (!tag || tag.projectId !== projectId || tag.tagStatus === 'void') throw new AppError(404, 'Этого тега уже нет');
    const meta = parseMetadata(tag.metadata);
    let items = itemsOf(meta);
    if (change.add) {
      const text = change.add.text.trim().slice(0, MAX_TEXT);
      if (!text) throw new AppError(400, 'Напишите комментарий');
      items = [...items, { id: randomUUID(), text, comment: '', status: ORDER.includes(change.add.act) ? change.add.act : 'info', createdBy: me.name, createdById: me.id, createdAt: new Date().toISOString() }];
    } else {
      const it = items.find((d, i) => String(d.id || i) === change.remove);
      if (!it) return;
      if (it.createdById !== me.id) throw new AppError(403, 'Убрать можно только свой комментарий');
      items = items.filter((d) => d !== it);
    }
    // Отметка на теге — самая важная из комментариев
    const next: Record<string, any> = { ...meta, descriptions: items };
    const top = ORDER.find((k) => items.some((d) => d.status === k));
    if (top) next.actuality = top; else delete next.actuality;
    const metadata = JSON.stringify(next);
    const { count } = await tx.tag.updateMany({ where: { id: tagId, version: tag.version }, data: { metadata, version: { increment: 1 } } });
    if (!count) continue;
    await recordChangeSets(tx, { projectId, userId: me.id || null, source: TAG_SOURCE.tags }, [updateSet(tag, { ...tag, metadata })]);
    return;
  }
  throw new AppError(409, 'Тег сейчас меняют. Повторите через минуту.');
}
