/** Журнал «Тегов»: последние изменения по всему проекту или по одному тегу словами. Одно действие над многими тегами сворачивается в строку. */
import { ACT_NAMES } from '../../shared/tags/model.js';
import { tagsWord } from '../../shared/tags/classes.js';
import type { TagLogLine } from '../../shared/tags/wire.js';
import type { Actuality } from '../../shared/tags/types.js';
import { personName } from '../personName.js';
import { prepareTagHistory, TAG_CHANGE_KIND, TAG_SOURCE, tagFieldLabel } from '../tagHistory.js';

const say = (kind: string, field: string, before: string | null, after: string | null): string => {
  if (kind === TAG_CHANGE_KIND.created) return 'Создан';
  if (kind === TAG_CHANGE_KIND.deleted) return 'Черновик убран';
  if (field === 'identifier') return `Тег изменён: ${before || 'без тега'} → ${after || 'без тега'}`;
  if (field === 'tagStatus') return after === 'Снят' ? 'Тег снят' : after === 'Выдан' ? 'Выдан' : after === 'Утверждён' ? 'Утверждён' : 'Возвращён в черновик';
  if (field === 'question') return after ? `Вопрос: ${after}` : 'Вопрос закрыт';
  if (field === 'descriptions') return after ? `Комментарий: ${after}` : 'Комментарий убран';
  if (field === 'actuality') return `Отметка: ${ACT_NAMES[(after || 'none') as Actuality] ?? after}`;
  return `${tagFieldLabel(field)}: ${before || 'пусто'} → ${after || 'пусто'}`;
};

export async function projectLog(db: any, projectId: string, limit: number, tagId = ''): Promise<TagLogLine[]> {
  await prepareTagHistory(db);
  const rows: any[] = await db.tagChange.findMany({ where: { projectId, source: TAG_SOURCE.tags, ...(tagId ? { tagId } : {}) }, orderBy: [{ at: 'desc' }, { id: 'desc' }], take: 4000 });
  const [users, tags] = await Promise.all([
    db.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.userId).filter(Boolean))] } }, select: { id: true, name: true, lastName: true, firstName: true, middleName: true } }),
    db.tag.findMany({ where: { projectId, positionId: { not: null } }, select: { id: true, identifier: true } }),
  ]);
  const who = new Map<string, string>(users.map((u: any) => [u.id, personName(u)])), tag = new Map<string, string>(tags.map((t: any) => [t.id, t.identifier]));
  const out: Array<TagLogLine & { n: number; key: string; time: number }> = [];
  for (const r of rows) {
    const what = say(r.kind, r.field, r.before, r.after), time = new Date(r.at).getTime(), short = what.split(':')[0], last = out[out.length - 1];
    // Записи одной операции идут подряд, миллисекунда за миллисекундой
    if (!tagId && last && last.key === `${r.userId}|${short}` && last.time - time < 2000) { last.time = time; last.n++; continue; }
    if (out.length >= limit) break;
    out.push({ id: r.id, at: new Date(r.at).toISOString(), who: who.get(r.userId) || 'Программа', tagId: tag.has(r.tagId) ? r.tagId : '', tag: tag.get(r.tagId) || (r.field === 'identifier' ? r.before || r.after || '' : ''), what, n: 1, key: `${r.userId}|${short}`, time });
  }
  return out.map(({ n, key, time, ...l }) => (n > 1 ? { ...l, tag: tagsWord(n), tagId: '', what: key.split('|')[1] } : l));
}
