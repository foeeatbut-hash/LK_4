import React, { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Btn, Dialog, Select } from '../ui';
import { isServerExplorer, windowsFilesRequest, type WindowsFileChoice, type WindowsFileEntry, type WindowsFileRef, type WindowsUndoState } from '../../lib/windowsFiles';
import { useToastStore } from '../../store/toastStore';
import { copyName, entryItemId, entryRef, getClip, makeClip, setClip, subscribeClip, trashQuestion, type ClipItem } from './fileOps';
import { clipboardAction, needsPaths, type DropKeys } from './explorerOperationLogic';
import type { BridgeRequest } from './createEntry';
import { DRAFT_MIME, parseDraftDrag } from '../../lib/draftsActions';
import { offerDraftDrop } from '../../store/draftsPublishStore';
import { collectDropped, hasOsFiles } from '../../lib/explorerUploadCore';
import { useUploadStore } from '../../store/uploadStore';
import { useAsk } from './AskDialog';

/** Содержимое перетаскивания между окнами программы: `ClipItem[]` */
export const ENTRIES_MIME = 'application/x-flux-entries';

type Progress = { done: number; total: number; label: string };
type Planned = ClipItem & { action: 'copy' | 'move' };
type Taken = Pick<WindowsFileEntry, 'name' | 'kind' | 'fileId' | 'detailsPending'>;
type Conflict = { item: Planned; existing: Taken };
type Transfer = { items: Planned[]; parent: WindowsFileRef; listed: Taken[]; fromClip: boolean };
type ClipDialogState = Transfer & { conflicts: Conflict[]; choices: Record<string, WindowsFileChoice>; applyChoice: WindowsFileChoice };
type Listing = { entries: WindowsFileEntry[]; nextOffset: number | null; truncated: boolean };
type Failure = { name: string; message: string };
const EMPTY_UNDO: WindowsUndoState = { undo: null, redo: null };
const CHOICES = [
  { value: 'replace', label: 'Заменить' },
  { value: 'skip', label: 'Пропустить' },
  { value: 'keepBoth', label: 'Оставить оба' },
];
const groupId = () => `explorer-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
const clipKey = (item: ClipItem) => `${item.ref.rootId}\u0000${item.ref.relativePath}`;
const nameKey = (name: string) => name.toLocaleLowerCase('ru');
const sameFolder = (ref: WindowsFileRef, parent: WindowsFileRef) => ref.rootId === parent.rootId && ref.relativePath.split('/').slice(0, -1).join('/') === parent.relativePath;
const words = (cause: unknown, fallback: string) => cause instanceof Error && cause.message ? cause.message : fallback;

class Refused extends Error { constructor(readonly code: string, message: string) { super(message); } }

async function listDestination(parent: WindowsFileRef, request: BridgeRequest): Promise<Taken[]> {
  const entries: Taken[] = [];
  for (let offset: number | null = 0; offset !== null;) {
    const answer = await request<Listing>({ action: 'list', ref: parent, offset, limit: 2000 });
    if ('error' in answer) throw new Error(answer.error.message);
    if (answer.data.truncated) throw new Error('Папка назначения прочитана не полностью, поэтому совпадения имён не проверить. Обновите её и повторите.');
    entries.push(...answer.data.entries); offset = answer.data.nextOffset;
  }
  return entries;
}

/**
 * Общие файловые операции Проводника. Сервер передан внутрь, чтобы поведение
 * проверялось без него. Ошибка одного файла не останавливает остальные, а
 * остановка на середине оставляет каждый файл целым: либо здесь, либо там.
 */
export function useExplorerOperations({ folder, reload, rootId, request = windowsFilesRequest, onPlaced }: {
  folder: WindowsFileRef | null; reload: () => Promise<void>; selected?: WindowsFileEntry[]; rootId: string; request?: BridgeRequest;
  /** Имена, которые появились в открытой папке: окно их выделяет */
  onPlaced?: (names: string[]) => void;
}) {
  const addToast = useToastStore((state) => state.addToast);
  const mounted = useRef(false);
  const busyRef = useRef(false);
  const stopper = useRef<AbortController | null>(null);
  const folderRef = useRef(folder); folderRef.current = folder;
  const clip = useSyncExternalStore(subscribeClip, getClip, getClip);
  const { ask, element: question, open: asking } = useAsk();
  const [busy, setBusy] = useState(false);
  const [canCancel, setCanCancel] = useState(false);
  const [undo, setUndo] = useState<WindowsUndoState>(EMPTY_UNDO);
  const [progress, setProgress] = useState<Progress>();
  const [clipDialog, setClipDialog] = useState<ClipDialogState | null>(null);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  const response = useCallback(async <T,>(payload: Parameters<BridgeRequest>[0], signal?: AbortSignal) => {
    const answer = await request<T>(payload, signal ? { signal } : undefined);
    if ('error' in answer) throw new Refused(answer.error.code, answer.error.message);
    return answer.data;
  }, [request]);

  const refreshUndo = useCallback(async () => {
    // Сервер ещё не ответил — кнопка «Отменить» просто остаётся прежней: сообщать об этом нечего
    try { const value = await response<WindowsUndoState>({ action: 'undoState' }); if (mounted.current) setUndo(value); } catch { /* см. выше */ }
  }, [response]);
  useEffect(() => { void refreshUndo(); }, [refreshUndo]);

  /** Одно действие за раз: пока идёт перенос, второе не начинается. */
  const run = useCallback(async (label: string, total: number, job: (signal: AbortSignal) => Promise<void>, cancellable = false) => {
    if (busyRef.current || !mounted.current) return;
    const stop = new AbortController();
    busyRef.current = true; stopper.current = stop; setBusy(true); setCanCancel(cancellable); setProgress({ done: 0, total, label });
    try { await job(stop.signal); if (mounted.current) await reload(); }
    catch (cause) { addToast(words(cause, 'Действие не выполнено.'), 'error'); }
    finally {
      busyRef.current = false; stopper.current = null;
      if (mounted.current) { setBusy(false); setCanCancel(false); setProgress(undefined); await refreshUndo(); }
    }
  }, [addToast, refreshUndo, reload]);

  /** Одна неудача — плашкой, несколько — списком: исчезающую плашку со списком не дочитать. */
  const report = useCallback((title: string, failed: Failure[], done: number) => {
    if (!failed.length) return;
    if (failed.length === 1 && !done) { addToast(`«${failed[0].name}»: ${failed[0].message}`, 'error'); return; }
    void ask({ title, text: `${done ? `Выполнено: ${done}. ` : ''}Не вышло: ${failed.length}. Эти файлы остались на прежнем месте.`, list: failed });
  }, [addToast, ask]);

  const undoAction = useCallback(async (action: 'undo' | 'redo') => run(action === 'undo' ? 'Отмена действия' : 'Повтор действия', 1, async () => {
    const result = await response<{ label: string; state: WindowsUndoState }>({ action });
    if (mounted.current) setUndo(result.state);
    addToast(action === 'undo' ? `Отменено: ${result.label}` : `Повторено: ${result.label}`, 'success');
  }), [addToast, response, run]);

  const transfer = useCallback(async ({ items, parent, listed, fromClip }: Transfer, choices: Record<string, WindowsFileChoice>) => {
    const existing = new Map(listed.map((entry) => [nameKey(entry.name), entry]));
    const finished: string[] = [], placed: string[] = [], failed: Failure[] = [], group = groupId();
    const verb = items.every((item) => item.action === 'copy') ? 'Копирование' : items.every((item) => item.action === 'move') ? 'Перенос' : 'Копирование и перенос';
    await run(verb, items.length, async (signal) => {
      let at = 0;
      for (const item of items) {
        if (signal.aborted) break;
        if (mounted.current) setProgress({ done: at++, total: items.length, label: `${verb}: ${item.name}` });
        const here = sameFolder(item.ref, parent);
        if (item.action === 'move' && here) { finished.push(clipKey(item)); continue; }
        const conflict = existing.get(nameKey(item.name));
        const choice = conflict ? choices[clipKey(item)] || (item.action === 'copy' && here ? 'keepBoth' : undefined) : undefined;
        if (choice === 'skip') continue;
        const both = choice === 'keepBoth', number = item.itemId ? { itemId: item.itemId } : {};
        const name = both ? copyName(item.name, new Set([...existing.values()].map((entry) => entry.name))) : item.name;
        try {
          const made = choice === 'replace' && conflict
            ? await response<{ name?: string }>({ action: 'replaceCopy', ref: item.ref, ...number, parent, name, ...targetOf(conflict), ...(item.action === 'move' ? { move: true } : {}), group }, signal)
            : await response<{ name?: string }>({ action: item.action, ref: item.ref, ...number, parent, name, ...(both ? { keepBoth: true } : {}), group }, signal);
          const real = made?.name || name;
          existing.set(nameKey(real), { name: real, kind: item.kind, fileId: '' });
          finished.push(clipKey(item)); placed.push(real);
        } catch (cause) {
          if (signal.aborted) break;
          failed.push({ name: item.name, message: words(cause, 'Действие не выполнено.') });
        }
      }
      if (signal.aborted) addToast(`Остановлено. Выполнено: ${finished.length} из ${items.length}, остальное на прежнем месте.`, 'info');
      report(verb === 'Копирование' ? 'Скопировано не всё' : 'Перенесено не всё', failed, finished.length);
      const open = folderRef.current;
      if (placed.length && open && open.rootId === parent.rootId && open.relativePath === parent.relativePath) onPlaced?.(placed);
    }, true);
    // Вырезанное уходит из буфера по одному: что не перенеслось, можно вставить ещё раз
    const now = getClip();
    if (fromClip && now?.cut) setClip({ ...now, items: now.items.filter((item) => !finished.includes(clipKey(item))) });
  }, [addToast, onPlaced, report, response, run]);

  /** Сначала узнаём о совпадениях имён, потом начинаем: вопрос посреди копирования никто не ждёт. */
  const begin = useCallback(async (items: Planned[], parent: WindowsFileRef, fromClip: boolean) => {
    try {
      const listed = await listDestination(parent, request);
      const present = new Map(listed.map((entry) => [nameKey(entry.name), entry]));
      const conflicts: Conflict[] = [];
      for (const item of items) {
        if (sameFolder(item.ref, parent)) continue;
        const existing = present.get(nameKey(item.name));
        if (existing) conflicts.push({ item, existing });
        else present.set(nameKey(item.name), { name: item.name, kind: item.kind, fileId: '' });
      }
      if (!mounted.current) return;
      const task: Transfer = { items, parent, listed, fromClip };
      if (conflicts.length) setClipDialog({ ...task, conflicts, choices: Object.fromEntries(conflicts.map(({ item }) => [clipKey(item), 'keepBoth'])), applyChoice: 'keepBoth' });
      else await transfer(task, {});
    } catch (cause) { addToast(words(cause, 'Не удалось проверить папку назначения.'), 'error'); }
  }, [addToast, request, transfer]);

  const take = useCallback((entries: WindowsFileEntry[], cut: boolean) => { if (entries.length) setClip(makeClip(entries, rootId, cut)); }, [rootId]);
  const paste = useCallback(async (parent = folderRef.current) => {
    const current = getClip();
    if (!current || !parent || busyRef.current) return;
    await begin(current.items.map((item) => ({ ...item, action: current.cut ? 'move' as const : 'copy' as const })), parent, true);
  }, [begin]);

  const remove = useCallback(async (entries: WindowsFileEntry[], permanent: boolean): Promise<WindowsFileEntry[]> => {
    const noBin: WindowsFileEntry[] = [], failed: Failure[] = [], group = groupId(), label = permanent ? 'Удаление навсегда' : 'Перемещение в корзину';
    await run(label, entries.length, async (signal) => {
      let done = 0;
      for (const [index, entry] of entries.entries()) {
        if (signal.aborted) break;
        if (mounted.current) setProgress({ done: index, total: entries.length, label: `${label}: ${entry.name}` });
        const target = { ref: entryRef(entry, rootId), ...entryItemId(entry) };
        try {
          await response(permanent ? { action: 'permanentDelete', ...target, ...(entry.version !== undefined ? { itemVersion: entry.version } : {}) } : { action: 'trash', ...target, group });
          done++;
        } catch (cause) {
          if (cause instanceof Refused && cause.code === 'NO_RECYCLE_BIN') noBin.push(entry);
          else failed.push({ name: entry.name, message: words(cause, 'Действие не выполнено.') });
        }
      }
      if (signal.aborted) addToast(`Остановлено. Удалено: ${done} из ${entries.length}.`, 'info');
      else if (done && !failed.length) addToast(permanent ? `Удалено навсегда: ${done}.` : `В корзине: ${done}. Вернуть: Ctrl+Z.`, 'success');
      report('Удалено не всё', failed, done);
    }, true);
    return noBin;
  }, [addToast, report, response, rootId, run]);

  const trash = useCallback(async (entries: WindowsFileEntry[], permanent = false) => {
    if (!entries.length || busyRef.current) return;
    const what = (list: WindowsFileEntry[]) => list.length === 1 ? `«${list[0].name}»` : `выбранное (${list.length})`;
    if (!await ask(permanent ? { title: 'Удалить навсегда?', text: `Удалить ${what(entries)} мимо корзины? Вернуть будет нельзя.`, action: 'Удалить навсегда', danger: true }
      : { title: 'Удалить?', text: trashQuestion(entries, rootId), action: 'В корзину' })) return;
    const noBin = await remove(entries, permanent);
    // У сетевых папок, флешек и слишком длинных путей корзины нет: молча стирать нельзя, спрашиваем отдельно
    if (noBin.length && mounted.current && await ask({ title: 'Корзины здесь нет', text: `Для ${what(noBin)} у Windows нет корзины: это сетевая папка, съёмный диск или слишком длинный путь. Пока ничего не удалено.\nУдалить навсегда?`, action: 'Удалить навсегда', danger: true })) await remove(noBin, true);
  }, [ask, remove, rootId]);

  const drop = useCallback((event: React.DragEvent, parent = folderRef.current) => {
    event.preventDefault();
    const draftItems = parseDraftDrag(event.dataTransfer.getData(DRAFT_MIME));
    if (draftItems) { if (parent) offerDraftDrop(draftItems, parent, event.ctrlKey || event.metaKey); return; }
    if (!parent) return;
    // Файлы из окна Windows: браузер отдаёт содержимое, а не путь, поэтому это всегда копия
    if (isServerExplorer() && hasOsFiles(event.dataTransfer)) {
      void collectDropped(event.dataTransfer).then((set) => useUploadStore.getState().enqueueDropped(set, { rootId: parent.rootId, path: parent.relativePath }));
      return;
    }
    if (busyRef.current) return;
    const encoded = event.dataTransfer.getData(ENTRIES_MIME);
    if (!encoded) return;
    const keys: DropKeys = { copy: event.ctrlKey || event.metaKey, move: event.shiftKey };
    void (async () => {
      const payload = JSON.parse(encoded) as { items?: ClipItem[] } | ClipItem[];
      const items = Array.isArray(payload) ? payload : payload.items;
      if (!Array.isArray(items) || !items.every((item) => item?.ref && typeof item.name === 'string')) throw new Error('Не удалось понять, что перетащили. Повторите.');
      const paths = items.some((item) => needsPaths(item.ref, parent, keys)) ? await response<string[]>({ action: 'copyPath', refs: [parent, ...items.map((item) => item.ref)] }).catch(() => null) : null;
      const planned = items.map((item, index): Planned => ({ ...item, action: clipboardAction(item.ref, parent, keys, paths ? [paths[index + 1], paths[0]] : undefined) }));
      // Отпустили там же, где взяли: ничего не делать
      const real = planned.filter((item) => !(item.action === 'move' && sameFolder(item.ref, parent)) && clipKey(item) !== `${parent.rootId}\u0000${parent.relativePath}`);
      if (real.length) await begin(real, parent, false);
    })().catch((cause) => addToast(words(cause, 'Не удалось перенести.'), 'error'));
  }, [addToast, begin, response]);

  const resolveClip = useCallback(async () => { if (!clipDialog) return; const state = clipDialog; setClipDialog(null); await transfer(state, state.choices); }, [clipDialog, transfer]);
  const cancel = useCallback(() => stopper.current?.abort(), []);

  const element = <>
    {question}
    {clipDialog && <ClipReview state={clipDialog} busy={busy} onChange={setClipDialog} onClose={() => setClipDialog(null)} onSubmit={() => void resolveClip()} />}
  </>;
  return { busy, undo, progress, clip, refreshUndo, ask, dialogOpen: asking || !!clipDialog,
    copy: (entries: WindowsFileEntry[]) => take(entries, false), cut: (entries: WindowsFileEntry[]) => take(entries, true),
    paste, trash, clearClip: () => setClip(null), cancel, canCancel, undoLast: () => void undoAction('undo'), redoLast: () => void undoAction('redo'), drop, element };
}

const targetOf = (entry: Taken): { targetId?: string } => entry.detailsPending || !entry.fileId || entry.fileId.startsWith('path:') ? {} : { targetId: entry.fileId };

function ClipReview({ state, busy, onChange, onClose, onSubmit }: { state: ClipDialogState; busy: boolean; onChange: (next: ClipDialogState) => void; onClose: () => void; onSubmit: () => void }) {
  const replaceable = ({ item, existing }: Conflict) => item.kind === 'file' && existing.kind === 'file';
  const applyAll = () => onChange({ ...state, choices: Object.fromEntries(state.conflicts.map((row) => [clipKey(row.item), state.applyChoice === 'replace' && !replaceable(row) ? 'keepBoth' : state.applyChoice])) });
  return <Dialog title="Совпадающие имена" onClose={onClose} busy={busy} scrollBody footer={<><Btn onClick={onClose} disabled={busy}>Отмена</Btn><Btn tone="primary" onClick={onSubmit} disabled={busy}>Продолжить</Btn></>}>
    <p>Такие имена в этой папке уже есть. Заменённый файл уйдёт в корзину, а на сетевой папке, где корзины нет, исчезнет сразу.</p>
    {state.conflicts.length > 1 && <div className="mt-3 flex items-end gap-2"><label className="min-w-0 flex-1 text-sm font-medium">Решение для всех совпадений<Select value={state.applyChoice} onChange={(value) => onChange({ ...state, applyChoice: value as WindowsFileChoice })} options={CHOICES} /></label><Btn onClick={applyAll}>Применить ко всем</Btn></div>}
    <ul className="my-3 space-y-2">{state.conflicts.map((row) => <li key={clipKey(row.item)} className="grid grid-cols-[minmax(0,1fr)_12rem] items-center gap-2"><span className="truncate" title={row.item.name}>{row.item.name} · {row.item.action === 'move' ? 'перенос' : 'копирование'}</span><Select aria-label={`Решение для ${row.item.name}`} value={state.choices[clipKey(row.item)] || 'keepBoth'} onChange={(value) => onChange({ ...state, choices: { ...state.choices, [clipKey(row.item)]: value as WindowsFileChoice } })} options={replaceable(row) ? CHOICES : CHOICES.filter((choice) => choice.value !== 'replace')} /></li>)}</ul>
  </Dialog>;
}
