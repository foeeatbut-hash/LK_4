import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { windowsFilesRequest } from '../../lib/windowsFiles';
import { DEFAULT_VIEW, normalizeFolderView, type FolderView } from './viewModel';

const SAVE_DELAY = 350;
const storageKeyFor = (scope: string) => {
  const encoded = encodeURIComponent(scope);
  if (encoded.length <= 250) return `explorer.folderView.v1:${encoded}`;
  // Ключи моста ограничены 300 символами; длинный путь не должен отключать сохранение вида.
  let first = 14695981039346656037n; let second = 1099511628211n;
  for (const character of scope) { const code = BigInt(character.codePointAt(0)!); first = BigInt.asUintN(64, (first ^ code) * 1099511628211n); second = BigInt.asUintN(64, (second ^ code) * 14029467366897019727n); }
  return `explorer.folderView.v1:long:${first.toString(16)}:${second.toString(16)}`;
};
/** Флажки, расширения, скрытые и плотность в Windows общие для всех папок, остальное у каждой своё */
const COMMON = ['checkboxes', 'extensions', 'hidden', 'compact'] as const;
const COMMON_KEY = 'explorer.folderView.v1:*common';
type Common = Pick<FolderView, typeof COMMON[number]>;
let common: Common | null = null;
const listeners = new Set<() => void>();
const pickCommon = (view: FolderView): Common => Object.fromEntries(COMMON.map((id) => [id, view[id]])) as Common;
const setCommon = (next: Common) => { if (common && COMMON.every((id) => common![id] === next[id])) return false; common = next; listeners.forEach((tell) => tell()); return true; };
const subscribe = (tell: () => void) => { listeners.add(tell); return () => { listeners.delete(tell); }; };

type Snapshot = { key: string; view: FolderView; hydrated: boolean; /** Человек что-то поменял: только тогда вид записывается */ dirty?: boolean };
// Вид уже открытых папок: при возврате список сразу встаёт в нём, без мелькания таблицы
const known = new Map<string, FolderView>();

/** Сохраняет вид папки и игнорирует запоздалый ответ для уже сменившейся папки. */
export function useFolderView(scope: string) {
  const key = useMemo(() => storageKeyFor(scope), [scope]);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const sequence = useRef(0);
  const ready = snapshot?.key === key && snapshot.hydrated;
  const shared = useSyncExternalStore(subscribe, () => common);
  const own = snapshot?.key === key ? snapshot.view : known.get(key) ?? DEFAULT_VIEW;
  const view = useMemo(() => shared ? { ...own, ...shared } : own, [own, shared]);

  useEffect(() => {
    const request = ++sequence.current;
    let active = true;
    const before = known.get(key);
    if (before) { setSnapshot({ key, view: before, hydrated: true }); return; }
    void windowsFilesRequest<Record<string, unknown>>({ action: 'viewStateGet', keys: common ? [key] : [key, COMMON_KEY] }).then((answer) => {
      if (!active || sequence.current !== request) return;
      const saved = answer.ok ? answer.data[key] : undefined;
      const loaded = normalizeFolderView(saved);
      if (!common) setCommon(pickCommon(normalizeFolderView(answer.ok ? answer.data[COMMON_KEY] : undefined))); known.set(key, loaded);
      setSnapshot({ key, view: loaded, hydrated: true });
    }).catch(() => {
      if (active && sequence.current === request) setSnapshot({ key, view: normalizeFolderView(undefined), hydrated: true });
    });
    return () => { active = false; };
  }, [key]);

  useEffect(() => {
    if (!snapshot?.dirty || snapshot.key !== key) return;
    const viewToSave = snapshot.view;
    const timer = setTimeout(() => {
      void windowsFilesRequest({ action: 'viewStateSet', entries: { [key]: viewToSave } });
    }, SAVE_DELAY);
    return () => clearTimeout(timer);
  }, [key, snapshot]);

  const setView = useCallback((next: FolderView | ((current: FolderView) => FolderView)) => {
    sequence.current++;
    setSnapshot((current) => {
      const base = { ...(current?.key === key ? current.view : known.get(key) ?? DEFAULT_VIEW), ...common };
      const updated = normalizeFolderView(typeof next === 'function' ? next(base) : next);
      known.set(key, updated);
      const flags = pickCommon(updated);
      // Состояние снаружи React меняем после отрисовки, а не внутри неё
      queueMicrotask(() => { if (setCommon(flags)) void windowsFilesRequest({ action: 'viewStateSet', entries: { [COMMON_KEY]: flags } }); });
      return { key, view: updated, hydrated: true, dirty: true };
    });
    // Помечает незавершённую загрузку устаревшей; токен проверяется при получении ответа.
  }, [key]);

  return { view, setView, storageKey: key, ready: ready || known.has(key) };
}

export { storageKeyFor as folderViewStorageKey };
