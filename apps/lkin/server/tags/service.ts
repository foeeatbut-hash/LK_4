/**
 * Служба «Тегов»: единственное место, где теги проекта рассчитываются и пишутся.
 *
 * `dropTags`, `syncTags` и `giveTags` зовёт «Оборудование» внутри своей записи, уже под замком `tags:<проект>`:
 * сами они замок не берут и событие не рассылают. Всё остальное идёт через `changeTags`, который берёт тот же замок.
 */
import { randomUUID } from 'node:crypto';
import { AppError } from '../context.js';
import { withDbLock } from '../dbLock.js';
import { readPositions } from '../equipment/positions.js';
import { inTagTransaction, markTransactionClient } from '../tagHistory.js';
import { applyAction, TagRefusal, undoRenumber, type TagAction } from '../../shared/tags/actions.js';
import { latin, tagsWord } from '../../shared/tags/classes.js';
import { fillProjectTags } from '../../shared/tags/projectTags.js';
import { PROJECT_ONLY, readSettings, type TagSettings } from '../../shared/tags/settings.js';
import { syncTags as calculate, type DroppedTag } from '../../shared/tags/sync.js';
import type { Position, TagRow } from '../../shared/tags/types.js';
import { readRows, saveRows } from './rows.js';

export interface TagActor { id: string | null }
export interface TagBook { settings: TagSettings; prefix: string; version: number; /** Настройки уже сохраняли */ saved: boolean; dropped: Record<string, DroppedTag>; undo: TagRow[] | null; undoUnits: number }
export interface PositionTagRow { id: string; identifier: string; brand: string | null; department: string | null; wbs: string | null; fluid: string | null; metadata: string | null }
export interface TagChanges { changed: TagRow[]; removed: string[]; note: string }

/** Код проекта впереди каждого тега: берётся из карточки проекта */
export const prefixOf = (code: unknown): string => { const c = latin(String(code ?? '')).trim(); return c ? `${c}-` : ''; };
const json = <T,>(raw: string | null | undefined, other: T): T => { try { return raw ? JSON.parse(raw) as T : other; } catch { return other; } };

export async function readBook(db: any, projectId: string): Promise<TagBook> {
  const [project, row] = await Promise.all([db.project.findUnique({ where: { id: projectId }, select: { code: true } }), db.tagBook.findUnique({ where: { projectId } })]);
  if (!project) throw new AppError(404, 'Проекта уже нет');
  const undo = json<TagRow[] | null>(row?.undo, null);
  return {
    settings: readSettings(json(row?.settings, {})), prefix: prefixOf(project.code), version: row?.version ?? 0, saved: !!row,
    dropped: json(row?.dropped, {}), undo, undoUnits: undo ? new Set(undo.map((r) => r.code.split('-')[0])).size : 0,
  };
}
async function writeBook(tx: any, projectId: string, book: TagBook, actor: TagActor, data: Record<string, unknown>): Promise<void> {
  const next = { ...data, updatedBy: actor.id };
  if (book.saved) await tx.tagBook.updateMany({ where: { projectId }, data: { ...next, version: { increment: 1 } } });
  else await tx.tagBook.create({ data: { projectId, settings: JSON.stringify(book.settings), ...next } });
  Object.assign(book, { saved: true, version: book.version + 1 });
}

/** Привести теги к позициям «Оборудования» и записать разницу */
async function settle(tx: any, projectId: string, actor: TagActor, o: { rows?: TagRow[]; was?: TagRow[]; book?: TagBook; give?: string[]; drop?: string[]; positions?: Position[] } = {}): Promise<TagChanges & { book: TagBook }> {
  const book = o.book ?? await readBook(tx, projectId), was = o.was ?? await readRows(tx, projectId), positions = o.positions ?? await readPositions(tx, projectId);
  // Позиции принесли теги проекта с собой: такой проект открывается без тега компании, выключатель в настройках
  if (!book.saved && !was.length && positions.some((p) => p.kks)) book.settings = readSettings({ ...book.settings, project: PROJECT_ONLY });
  const { rows, dropped, made, removed, asked } = calculate(o.rows ?? was, positions, { settings: book.settings, prefix: book.prefix, newId: randomUUID, give: o.give, drop: o.drop, dropped: book.dropped });
  // Вернувшаяся позиция получает прежнюю строку, если к ней что-то приложили
  const back = new Map(Object.entries(book.dropped).flatMap(([pos, d]) => (d.id ? [[pos, d.id] as const] : []))), had = new Set(was.map((r) => r.id));
  const next = back.size ? rows.map((r) => (!had.has(r.id) && back.has(r.pos) ? { ...r, id: back.get(r.pos)! } : r)) : rows;
  const saved = await saveRows(tx, was, next, { projectId, userId: actor.id, settings: book.settings, prefix: book.prefix, keep: (r) => { if (dropped[r.pos]) dropped[r.pos].id = r.id; } });
  if (JSON.stringify(dropped) !== JSON.stringify(book.dropped) || !book.saved && positions.length) await writeBook(tx, projectId, book, actor, { dropped: JSON.stringify(dropped), settings: JSON.stringify(book.settings) });
  book.dropped = dropped;
  const note = [made ? `Новых тегов: ${made}` : '', removed ? `Черновиков убрано: ${removed}` : '', asked ? `Новых вопросов: ${asked}` : ''].filter(Boolean).join('. ');
  return { ...saved, note, book };
}

// ── Для «Оборудования»: в его транзакции, под замком `tags:<проект>` ──
/** Состав или данные позиций изменились */
export const syncTags = async (tx: any, projectId: string, actor: TagActor, positions?: Position[]): Promise<TagChanges> => settle(tx, projectId, actor, { positions });
/** Дать теги позициям, которым раньше ответили «позже» */
export const giveTags = async (tx: any, projectId: string, posIds: string[], actor: TagActor, positions?: Position[]): Promise<TagChanges> => settle(tx, projectId, actor, { give: posIds, positions });
/** С позиций сняли теги: черновики исчезают, по утверждённым появляется вопрос */
export const dropTags = async (tx: any, projectId: string, posIds: string[], actor: TagActor, positions?: Position[]): Promise<TagChanges> => settle(tx, projectId, actor, { drop: posIds, positions });

/** Теги проекта, стоящие на позициях: `identifier` — полный тег, который видит человек. Снятых здесь нет. */
export async function positionTags(db: any, projectId: string): Promise<Map<string, PositionTagRow[]>> {
  const rows: Array<PositionTagRow & { positionId: string }> = await db.tag.findMany({
    where: { projectId, positionId: { not: null }, tagStatus: { not: 'void' } },
    select: { id: true, positionId: true, identifier: true, brand: true, department: true, wbs: true, fluid: true, metadata: true },
  });
  const out = new Map<string, PositionTagRow[]>();
  for (const { positionId, ...t } of rows) { const a = out.get(positionId); if (a) a.push(t); else out.set(positionId, [t]); }
  return out;
}

// ── Для окна «Тегов» ──
const LONG = { timeout: 120_000, maxWait: 20_000 };
/** Одна запись тегов проекта за раз на всю базу, вместе с историей */
export async function changeTags<T>(db: any, projectId: string, work: (tx: any) => Promise<T>): Promise<T> {
  try { return await withDbLock(`tags:${projectId}`, () => inTagTransaction(db, work, LONG)); } catch (e) { if (e instanceof TagRefusal) throw new AppError(409, e.message); throw e; }
}

export const act = (db: any, projectId: string, actor: TagActor, action: TagAction): Promise<TagChanges> => changeTags(db, projectId, async (tx) => {
  const [book, was] = [await readBook(tx, projectId), await readRows(tx, projectId)];
  const save = (rows: TagRow[]) => saveRows(tx, was, rows, { projectId, userId: actor.id, settings: book.settings, prefix: book.prefix });
  if (action.kind === 'undo') {
    if (!book.undo) throw new TagRefusal('Отменять нечего.');
    const done = await save(undoRenumber(was, book.undo));
    await writeBook(tx, projectId, book, actor, { undo: null });
    return { ...done, note: 'Последнее перетегирование отменено' };
  }
  const r = applyAction(was, action, book.settings);
  if (r.sync) return { ...await settle(tx, projectId, actor, { rows: r.rows, was, book }), note: r.note };
  const done = await save(r.rows);
  if (r.undo || book.undo && action.kind === 'rename') await writeBook(tx, projectId, book, actor, { undo: r.undo ? JSON.stringify(r.undo) : null });
  return { ...done, note: r.note };
});

/** Новые настройки: черновики пересчитываются сразу, утверждённое и выданное не меняется */
export const saveSettings = (db: any, projectId: string, actor: TagActor, raw: unknown, seen: number): Promise<TagChanges> => changeTags(db, projectId, async (tx) => {
  const [book, was] = [await readBook(tx, projectId), await readRows(tx, projectId)];
  if (seen !== book.version) throw new AppError(409, 'Настройки только что изменил другой человек. Откройте их заново.');
  const settings = readSettings(raw);
  for (const k of ['V', 'K', 'Z'] as const) {
    if (settings.letters[k] !== book.settings.letters[k] && was.some((r) => r.code[0] === k && r.state !== 'draft')) throw new AppError(409, `Букву ${book.settings.letters[k]} менять нельзя: такие теги уже утверждены.`);
  }
  if (settings.project.company !== book.settings.project.company && was.some((r) => r.issued)) throw new AppError(409, 'Теги этого проекта уже выданы, убрать или вернуть тег компании нельзя.');
  // Прежний вид тега нужен для сверки до того, как настройки сменятся: имена и полный тег зависят от них
  const saved = await resave(tx, projectId, actor, was, fillProjectTags(was, settings, book.prefix, true), book, { settings, prefix: book.prefix });
  book.settings = settings;
  await writeBook(tx, projectId, book, actor, { settings: JSON.stringify(settings), undo: null });
  const after = await settle(tx, projectId, actor, { book });
  const changed = new Map([...saved.changed, ...after.changed].map((r) => [r.id, r]));
  return { changed: [...changed.values()], removed: [...saved.removed, ...after.removed], note: `Настройки сохранены${saved.changed.length ? `. Изменилось: ${tagsWord(saved.changed.length)}` : ''}` };
});

/** Код проекта сменили в его карточке: он стоит впереди каждого тега */
export async function projectCodeChanged(db: any, projectId: string, actor: TagActor, wasCode: string, code: string): Promise<void> {
  const from = prefixOf(wasCode), to = prefixOf(code);
  if (from === to) return;
  const tx = markTransactionClient(db);
  const book = await readBook(tx, projectId), was = await readRows(tx, projectId);
  if (!was.length) return;
  const rows = was.map((r) => (r.proj && book.settings.project.code && from && r.proj.startsWith(from) ? { ...r, proj: to + r.proj.slice(from.length), rulePrefix: r.rulePrefix.startsWith(from) ? to + r.rulePrefix.slice(from.length) : r.rulePrefix } : r));
  await resave(tx, projectId, actor, was, rows, { ...book, prefix: from }, { settings: book.settings, prefix: to });
}
/** Правка проекта, при которой мог смениться код: пока он меняется, теги никто не пишет */
export const withCodeChange = <T,>(projectId: string, code: boolean, work: () => Promise<T>): Promise<T> => (code ? withDbLock(`tags:${projectId}`, work) : work());
export const CODE_CHANGE_TIME = LONG;
/** Сколько тегов уже выдано наружу: после этого код проекта не меняют */
export const issuedCount = (db: any, projectId: string): Promise<number> => db.tag.count({ where: { projectId, tagStatus: 'out' } });

/** Запись, при которой меняется и сам вид тега: код проекта, буквы, наименования */
function resave(tx: any, projectId: string, actor: TagActor, was: TagRow[], now: TagRow[], from: Pick<TagBook, 'settings' | 'prefix'>, to: Pick<TagBook, 'settings' | 'prefix'>) {
  return saveRows(tx, was, now, { projectId, userId: actor.id, ...to, from });
}
