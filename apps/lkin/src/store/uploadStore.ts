/**
 * Очередь загрузок в Проводник: файлы идут по одному, с общей полосой хода.
 *
 * Очередь одна на страницу, а не на окно Проводника: закрыл окно — загрузка
 * продолжается, и панель покажется в любом открытом окне. Сами файлы (File)
 * лежат вне состояния — их нельзя сохранить ни в хранилище, ни в JSON; после
 * перезагрузки страницы остаются только загрузки на сервере, и их докачивают
 * повторным выбором тех же файлов (см. UploadPanel).
 */
import { create } from 'zustand';
import { useToastStore } from './toastStore';
import { cancelUpload, uploadChunked, type ConflictMode, type DroppedSet, type UploadFile, type UploadTarget } from '../lib/explorerUploadCore';
import { emitBrowserFilesChanged, windowsFilesRequest } from '../lib/windowsFiles';

export interface UploadItem {
  id: string;
  name: string;
  /** Папка назначения с путём внутри раздела */
  label: string;
  size: number;
  sent: number;
  target: UploadTarget;
  status: 'queued' | 'uploading' | 'done' | 'skipped' | 'error' | 'canceled';
  error?: string;
  replaced?: boolean;
}

export interface UploadConflict { itemId: string; name: string; existingSize: number; existingModified: string }
type Choice = 'replace' | 'keep' | 'skip';

interface UploadState {
  items: UploadItem[];
  conflict: UploadConflict | null;
  enqueue: (files: Array<{ file: UploadFile; target: UploadTarget }>) => void;
  enqueueDropped: (set: DroppedSet, parent: UploadTarget) => Promise<void>;
  resolveConflict: (choice: Choice, forAll: boolean) => void;
  cancel: (id: string) => void;
  cancelAll: () => void;
  retry: (id: string) => void;
  clearFinished: () => void;
}

const files = new Map<string, UploadFile>();
const aborts = new Map<string, AbortController>();
const serverIds = new Map<string, string>();
let nextId = 0;
let running = false;
/** Решение «для всех» живёт, пока идёт текущая пачка */
let batchChoice: Choice | null = null;
let waiting: ((c: { choice: Choice; forAll: boolean }) => void) | null = null;

const joinPath = (base: string, ...parts: string[]) => [base, ...parts].filter(Boolean).join('/');

export const useUploadStore = create<UploadState>((set, get) => {
  const patch = (id: string, change: Partial<UploadItem>) => set((s) => ({ items: s.items.map((i) => (i.id === id ? { ...i, ...change } : i)) }));

  const askConflict = (item: UploadItem, name: string, existing: { size: number; modifiedAt: string }) => new Promise<{ choice: Choice; forAll: boolean }>((resolve) => {
    waiting = resolve;
    set({ conflict: { itemId: item.id, name, existingSize: existing.size, existingModified: existing.modifiedAt } });
  });

  async function run(item: UploadItem) {
    const file = files.get(item.id);
    if (!file) { patch(item.id, { status: 'error', error: 'Файл больше не доступен: выберите его ещё раз.' }); return; }
    const controller = new AbortController();
    aborts.set(item.id, controller);
    patch(item.id, { status: 'uploading', error: undefined });
    let mode: ConflictMode = batchChoice || 'ask';
    try {
      for (;;) {
        const outcome = await uploadChunked(file, item.target, mode, {
          signal: controller.signal,
          onId: (id) => serverIds.set(item.id, id),
          onProgress: (sent) => patch(item.id, { sent }),
        });
        if (outcome.status === 'conflict') {
          const answer = await askConflict(item, outcome.name, outcome.existing);
          set({ conflict: null });
          if (answer.forAll) batchChoice = answer.choice;
          mode = answer.choice;
          continue;
        }
        if (outcome.status === 'skipped') { patch(item.id, { status: 'skipped', sent: 0 }); return; }
        patch(item.id, { status: 'done', sent: item.size, name: outcome.name, replaced: outcome.replaced });
        // Своё окно узнаёт о новом файле сразу: чужие получат событие сокета от сервера
        for (const change of outcome.changes) emitBrowserFilesChanged({ rootId: change.rootId, relativePath: change.relativePath, rescan: true });
        return;
      }
    } catch (cause: any) {
      if (cause?.name === 'AbortError') { patch(item.id, { status: 'canceled' }); return; }
      patch(item.id, { status: 'error', error: String(cause?.message || 'Не удалось загрузить файл') });
    } finally { aborts.delete(item.id); }
  }

  async function pump() {
    if (running) return;
    running = true;
    try {
      for (;;) {
        const next = get().items.find((i) => i.status === 'queued');
        if (!next) break;
        await run(next);
      }
    } finally {
      running = false; batchChoice = null;
      const { items } = get();
      const ok = items.filter((i) => i.status === 'done').length;
      const bad = items.filter((i) => i.status === 'error').length;
      if (ok || bad) useToastStore.getState().addToast(bad ? `Загружено файлов: ${ok}, с ошибкой: ${bad}` : `Загружено файлов: ${ok}`, bad ? 'error' : 'success');
    }
  }

  return {
    items: [], conflict: null,
    enqueue: (list) => {
      const added: UploadItem[] = list.map(({ file, target }) => {
        const id = `up${++nextId}`;
        files.set(id, file);
        return { id, name: file.name, label: target.path || target.rootId, size: file.size, sent: 0, target, status: 'queued' as const };
      });
      set((s) => ({ items: [...s.items, ...added] }));
      void pump();
    },
    enqueueDropped: async (dropped, parent) => {
      // Папки создаются заранее и по одной: файл внутрь ещё не созданной папки сервер не примет
      const dirs = new Map<string, string[]>();
      for (const d of dropped.files) for (let i = 1; i <= d.dirs.length; i++) dirs.set(d.dirs.slice(0, i).join('/'), d.dirs.slice(0, i));
      for (const d of dropped.emptyDirs) for (let i = 1; i <= d.length; i++) dirs.set(d.slice(0, i).join('/'), d.slice(0, i));
      for (const parts of [...dirs.values()].sort((a, b) => a.length - b.length)) {
        const answer = await windowsFilesRequest({ action: 'mkdir', parent: { rootId: parent.rootId, relativePath: joinPath(parent.path, ...parts.slice(0, -1)) }, name: parts[parts.length - 1] });
        // «Уже есть» — не ошибка: папку с тем же именем дополняют
        if ('error' in answer && answer.error.code !== 'EEXIST') {
          useToastStore.getState().addToast(answer.error.message, 'error');
          return;
        }
      }
      get().enqueue(dropped.files.map((d) => ({ file: d.file, target: { rootId: parent.rootId, path: joinPath(parent.path, ...d.dirs) } })));
    },
    resolveConflict: (choice, forAll) => { const w = waiting; waiting = null; w?.({ choice, forAll }); },
    cancel: (id) => {
      const item = get().items.find((i) => i.id === id);
      if (!item) return;
      aborts.get(id)?.abort();
      if (item.status === 'queued' || item.status === 'error') patch(id, { status: 'canceled' });
      const server = serverIds.get(id);
      if (server && item.status !== 'done') { serverIds.delete(id); void cancelUpload(server); }
      files.delete(id);
      // Спрашивали про этот файл — снимаем вопрос, иначе очередь встанет
      if (get().conflict?.itemId === id) { const w = waiting; waiting = null; set({ conflict: null }); w?.({ choice: 'skip', forAll: false }); }
    },
    cancelAll: () => { for (const i of get().items) if (i.status === 'queued' || i.status === 'uploading' || i.status === 'error') get().cancel(i.id); },
    retry: (id) => { patch(id, { status: 'queued', error: undefined }); void pump(); },
    clearFinished: () => set((s) => ({ items: s.items.filter((i) => i.status === 'queued' || i.status === 'uploading' || i.status === 'error') })),
  };
});
