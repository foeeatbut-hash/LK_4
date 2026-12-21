/**
 * История строки ВДР (решение владельца 20.12.2026, п. 4): каждая смена статуса —
 * запись «кто, когда, было → стало». Статус меняют правка строки (вручную или
 * кодом рассмотрения), выпуск, отмена выпуска, возврат с кодом и «Следующая
 * ревизия»; каждый из этих путей зовёт `recordStatusChange` внутри своей
 * транзакции, поэтому записи без смены и смены без записи не бывает.
 *
 * Чтение (`itemHistory`) отдаёт карточке строки и панели «Офис» одну ленту:
 * смены статуса и выпуски ревизий, с именами людей.
 */
import { instantToDay } from '../shared/docflow/revisions.js';

export type StatusSource = 'edit' | 'issue' | 'issue-undo' | 'return' | 'next-revision';

export interface StatusChange {
  item: { id: string; projectId: string; revision?: string };
  from: string;
  to: string;
  source: StatusSource;
  actorId?: string | null;
  revision?: string;
}

/** Пишет смену статуса, если статус действительно изменился. */
export async function recordStatusChange(db: any, change: StatusChange): Promise<boolean> {
  const from = String(change.from || '');
  const to = String(change.to || '');
  if (!to || from === to) return false;
  await db.docRegisterItemEvent.create({
    data: {
      itemId: change.item.id, projectId: change.item.projectId, kind: 'status', fromValue: from, toValue: to,
      source: change.source, revision: String(change.revision ?? change.item.revision ?? ''), actorId: change.actorId || null,
    },
  });
  return true;
}

export interface HistoryEntry {
  id: string;
  kind: 'status' | 'issue';
  at: string;
  actorId: string | null;
  actor: string;
  revision: string;
  /** Смена статуса */
  from?: string;
  to?: string;
  source?: StatusSource | string;
  /** Выпуск ревизии */
  reason?: string;
  date?: string;
  description?: string;
  archivePath?: string;
  staleNote?: string;
  undone?: boolean;
}

/** Лента строки: смены статуса и выпуски, новые сверху. */
export async function itemHistory(db: any, itemId: string): Promise<HistoryEntry[]> {
  const [events, revisions] = await Promise.all([
    db.docRegisterItemEvent.findMany({ where: { itemId }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 500 }),
    db.docRegisterItemRevision.findMany({ where: { itemId }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 500 }),
  ]);
  const ids = [...new Set([...events.map((e: any) => e.actorId), ...revisions.map((r: any) => r.authorId)].filter(Boolean))];
  const users: any[] = ids.length ? await db.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }) : [];
  const nameOf = new Map(users.map((u) => [u.id, u.name]));
  const out: HistoryEntry[] = [
    ...events.map((e: any) => ({
      id: e.id, kind: 'status' as const, at: new Date(e.createdAt).toISOString(), actorId: e.actorId || null,
      actor: nameOf.get(e.actorId) || '', revision: e.revision, from: e.fromValue, to: e.toValue, source: e.source,
    })),
    ...revisions.map((r: any) => ({
      id: r.id, kind: 'issue' as const, at: new Date(r.createdAt).toISOString(), actorId: r.authorId || null,
      actor: nameOf.get(r.authorId) || '', revision: r.revision, reason: r.reason, date: instantToDay(r.date),
      description: [r.place, r.description].filter(Boolean).join(' — '), archivePath: r.archivePath || '',
      staleNote: r.staleNote || '', undone: !!r.undoneAt,
    })),
  ];
  return out.sort((a, b) => b.at.localeCompare(a.at) || b.id.localeCompare(a.id));
}
