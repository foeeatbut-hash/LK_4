/**
 * Теги проекта в окне: одна доска на проект для «Тегов», «Оборудования» и всех, кто показывает тег позиции.
 *
 * Доска загружается один раз и живёт, пока ею кто-то пользуется. Считает и пишет сервер: действие уходит туда,
 * обратно приходят только изменившиеся строки. Чужие правки приносит событие `tags:changed`.
 */
import { useEffect, useMemo } from 'react';
import { create } from 'zustand';
import type { TagAction } from '../../shared/tags/actions';
import { TagModel } from '../../shared/tags/model';
import type { TagSettings } from '../../shared/tags/settings';
import type { TagState } from '../../shared/tags/types';
import { unpackRow, type TagBoard, type TagReply, type WireRow } from '../../shared/tags/wire';

export interface BoardState extends Pick<TagBoard, 'version' | 'undo' | 'waiting' | 'canEdit' | 'canRules'> { model: TagModel }
interface State { boards: Record<string, BoardState>; errors: Record<string, string> }
const useBoards = create<State>(() => ({ boards: {}, errors: {} }));

/** Кто сейчас смотрит на проект; `turn` растёт с каждой своей записью, чтобы начатая раньше загрузка её не затёрла */
interface Watch { users: number; turn: number; loading: boolean; again: boolean; timer: number }
const watches = new Map<string, Watch>();
const watchOf = (id: string): Watch => { let w = watches.get(id); if (!w) watches.set(id, w = { users: 0, turn: 0, loading: false, again: false, timer: 0 }); return w; };
const mine = new Set<string>();

export const tagUrl = (projectId: string, tail = ''): string => `/api/projects/${encodeURIComponent(projectId)}/tag-board${tail}`;
export async function tagCall<T>(url: string, method = 'GET', body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, { method, cache: 'no-store', ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) });
  } catch { throw new Error('LK-in на этом компьютере не отвечает'); }
  const d = await res.json().catch(() => null);
  if (!res.ok) throw Object.assign(new Error(String(d?.error || `Сервер ответил ${res.status}`)), { status: res.status });
  return d as T;
}

const put = (id: string, board: BoardState) => useBoards.setState((s) => ({ boards: { ...s.boards, [id]: board }, errors: { ...s.errors, [id]: '' } }));

export async function loadBoard(id: string): Promise<void> {
  const w = watchOf(id);
  if (w.loading) { w.again = true; return; }
  w.loading = true;
  const turn = w.turn;
  try {
    const { rows, settings, prefix, ...rest } = await tagCall<TagBoard>(tagUrl(id));
    if (turn === w.turn) put(id, { ...rest, model: new TagModel(rows.map(unpackRow), settings, prefix) }); else w.again = true;
  } catch (e) {
    useBoards.setState((s) => ({ errors: { ...s.errors, [id]: (e as Error).message } }));
  } finally {
    w.loading = false;
    if (w.again && w.users) { w.again = false; void loadBoard(id); }
  }
}
const refresh = (id: string) => { const w = watches.get(id); if (!w?.users) return; clearTimeout(w.timer); w.timer = window.setTimeout(() => { void loadBoard(id); }, 250); };

/** Строка одного тега изменилась: её прислал сервер в ответ на комментарий */
export function putRow(id: string, row: WireRow): void {
  const b = useBoards.getState().boards[id];
  if (!b) return;
  watchOf(id).turn++;
  const next = unpackRow(row);
  put(id, { ...b, model: new TagModel(b.model.rows.map((r) => (r.id === next.id ? next : r)), b.model.settings, b.model.prefix) });
}
function apply(id: string, r: TagReply): void {
  const b = useBoards.getState().boards[id];
  if (!b) return;
  watchOf(id).turn++;
  const changed = new Map(r.changed.map((x) => [x.id, unpackRow(x)])), gone = new Set(r.removed), rows = [];
  for (const x of b.model.rows) { if (gone.has(x.id)) continue; const n = changed.get(x.id); rows.push(n ?? x); if (n) changed.delete(x.id); }
  rows.push(...changed.values());
  put(id, { ...b, undo: r.undo, version: r.version, model: new TagModel(rows, r.settings ?? b.model.settings, b.model.prefix) });
}

export const newOp = (): string => { const op = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`; mine.add(op); if (mine.size > 200) mine.delete(mine.values().next().value!); return op; };
/** Отказ приходит исключением, и доска при нём перечитывается */
async function write(id: string, tail: string, method: string, body: object): Promise<TagReply> {
  try {
    const r = await tagCall<TagReply>(tagUrl(id, tail), method, { ...body, op: newOp() });
    apply(id, r);
    return r;
  } catch (e) { refresh(id); throw e; }
}
/** Возвращают слова о том, что сделано */
export const runTagAction = async (id: string, action: TagAction): Promise<string> => (await write(id, '/action', 'POST', { action })).note;
export const saveTagSettings = async (id: string, settings: TagSettings, version: number): Promise<string> => (await write(id, '/settings', 'PUT', { settings, version })).note;
/** Запись и отмена загрузки из Excel: окну нужен весь ответ, в нём файл с незагруженными строками */
export const writeTagLoad = (id: string, tail: string, body: object): Promise<TagReply> => write(id, tail, 'POST', body);

if (typeof window !== 'undefined') {
  window.addEventListener('socket:tags:changed', (e) => { const d = (e as CustomEvent).detail; if (d?.projectId && !(d.by && mine.has(d.by))) refresh(String(d.projectId)); });
  // Код проекта стоит впереди каждого тега
  window.addEventListener('socket:project:changed', (e) => { const id = (e as CustomEvent).detail?.projectId; if (id) refresh(String(id)); });
  // Пока связи не было, события могли пройти мимо
  window.addEventListener('online', () => { for (const id of watches.keys()) refresh(id); });
}

export function useTagBoard(projectId: string): { board: BoardState | null; error: string } {
  const board = useBoards((s) => s.boards[projectId] ?? null), error = useBoards((s) => s.errors[projectId] ?? '');
  useEffect(() => {
    if (!projectId) return;
    const w = watchOf(projectId);
    if (!w.users++) void loadBoard(projectId);
    return () => {
      if (--w.users) return;
      clearTimeout(w.timer);
      // Следующий, кто откроет проект, прочитает базу заново: без зрителей доска не обновляется
      useBoards.setState((s) => { const { [projectId]: _, ...boards } = s.boards; return { boards }; });
    };
  }, [projectId]);
  return { board, error };
}

// ── Для соседних программ ──
export interface PositionTag { id: string; /** Тег, который видит человек */ full: string; /** Тег проекта */ proj: string; /** Тег компании; пусто, если в проекте его нет */ code: string; st: TagState }
export interface ProjectTags { /** В проекте есть тег компании */ own: boolean; /** Код проекта */ code: string; of: (posId: string) => PositionTag | null }
export function useProjectTags(projectId: string): ProjectTags | null {
  const model = useTagBoard(projectId).board?.model;
  return useMemo(() => model ? {
    own: !model.solo, code: model.prefix.slice(0, -1),
    of: (pos) => { const r = model.byPos.get(pos); return r ? { id: r.id, full: model.main(r), proj: r.proj, code: model.solo ? '' : model.own(r.code), st: r.state } : null; },
  } : null, [model]);
}
