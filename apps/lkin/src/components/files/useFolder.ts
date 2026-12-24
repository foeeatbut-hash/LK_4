import { startTransition, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { onExplorerReconnected, onWindowsFilesChanged, windowsFilesRequest, type WindowsFileEntry, type WindowsFileRef } from '../../lib/windowsFiles';
import { NEXT_PAGE, claimCache, firstPage, folderKey, forget, joinPages, keepSame, readPage, remember, rememberScroll, remembered, rememberedScroll, type FolderListing } from './folderCache';

export { folderKey, type FolderListing };

/**
 * Список папки. Первая страница показывается сразу, остальные читаются следом
 * сами, поэтому счётчик, сортировка и «Выделить всё» знают всю папку. Место, где
 * уже были, встаёт из памяти (`folderCache`) и обновляется тихо: прокрутка,
 * выделение и нетронутые строки остаются как были.
 */
// Один и тот же пустой список: новый массив на каждый рендер перезапускал бы всё, что на него смотрит
const NONE: WindowsFileEntry[] = [];

/** Событие касается этой папки: изменился её состав или она сама. */
export function changeTouches(ref: WindowsFileRef, change: { rootId: string; relativePath: string }): boolean {
  if (change.rootId !== ref.rootId) return false;
  const parent = change.relativePath.split('/').slice(0, -1).join('/');
  return parent === ref.relativePath || change.relativePath === ref.relativePath;
}

export function useFolder(ref: WindowsFileRef | null, enabled: boolean, user = '') {
  claimCache(user);
  const key = folderKey(ref);
  const [state, setListing] = useState<FolderListing | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const scrollRef = useRef<HTMLDivElement>(null);
  const request = useRef(0);
  const savedScroll = useRef<number | null>(null);
  const refRef = useRef(ref); refRef.current = ref;
  // Сразу после перехода в состоянии ещё прежняя папка: её файлы не должны мелькнуть в новой
  const shown = state?.key === key ? state : key && enabled ? remembered(key) : null;
  const shownRef = useRef(shown); shownRef.current = shown;
  // Догруженные сетевые строки: событие может прийти раньше, чем ответ list лёг в состояние, и без запоминания пропало бы.
  const hydrated = useRef(new Map<string, WindowsFileEntry>());
  const withDetails = (listing: FolderListing): FolderListing => hydrated.current.size && listing.entries.some((entry) => entry.detailsPending && hydrated.current.has(entry.relativePath))
    ? { ...listing, entries: listing.entries.map((entry) => (entry.detailsPending && hydrated.current.get(entry.relativePath)) || entry) } : listing;

  const load = useCallback(async (mode: 'fresh' | 'refresh' | 'return') => {
    const folder = refRef.current;
    if (!folder) return;
    const id = ++request.current, mine = folderKey(folder);
    setLoading(true); setError('');
    try {
      let data = mode === 'fresh' ? await firstPage(folder) : await readPage(folder, 0, NEXT_PAGE);
      const put = (next: FolderListing, quiet: boolean) => {
        const listing = keepSame(shownRef.current, withDetails(next));
        remember(mine, listing);
        if (quiet) startTransition(() => setListing(listing)); else setListing(listing);
      };
      if (id !== request.current) return;
      if (mode === 'fresh') {
        put(data, false); setLoading(false);
        // Хвост большой папки: читается весь и ложится одним разом, чтобы список не перестраивался на каждой странице
        const first = data;
        while (data.nextOffset !== null) { const next = await readPage(folder, data.nextOffset, NEXT_PAGE); if (id !== request.current) return; data = joinPages(data, next); }
        if (data !== first) put(data, true);
        return;
      }
      while (data.nextOffset !== null) { const next = await readPage(folder, data.nextOffset, NEXT_PAGE); if (id !== request.current) return; data = joinPages(data, next); }
      savedScroll.current = scrollRef.current?.scrollTop ?? null;
      put(data, data.entries.length > 1000);
    } catch (cause: any) {
      if (id !== request.current) return;
      // Папку удалили или закрыли доступ: память о ней больше не показываем
      if (mode !== 'refresh') { forget(mine); setListing(null); }
      setError(cause?.message || 'Не удалось прочитать папку');
    } finally { if (id === request.current) setLoading(false); }
  }, []);

  useEffect(() => {
    request.current++; savedScroll.current = null; hydrated.current = new Map();
    setError(''); setLoading(false);
    if (!ref || !enabled) return;
    const known = remembered(key);
    if (known) setListing(known);
    void load(known && known.nextOffset === null ? 'return' : 'fresh');
  }, [key, enabled, load]);

  // Прокрутка возвращается после того, как новый список лёг в разметку
  useLayoutEffect(() => {
    if (savedScroll.current !== null && scrollRef.current && scrollRef.current.scrollTop !== savedScroll.current) scrollRef.current.scrollTop = savedScroll.current;
    savedScroll.current = null;
  }, [state]);

  // Наблюдатель: подписка на папку в мосту и перечитывание при её изменении
  useEffect(() => {
    if (!ref || !enabled) return;
    const watched = ref;
    void windowsFilesRequest({ action: 'watch', ref: watched });
    const stop = onWindowsFilesChanged((change) => {
      if (!changeTouches(watched, change)) return;
      if (change.entries?.length) {
        for (const entry of change.entries) if (!entry.detailsPending) hydrated.current.set(entry.relativePath, entry);
        const updates = new Map(change.entries.map((entry) => [entry.relativePath, entry]));
        setListing((current) => current?.key === key ? { ...current, entries: current.entries.map((entry) => updates.get(entry.relativePath) || entry) } : current);
      } else if (change.rescan) void load('refresh');
    });
    const stopReconnect = onExplorerReconnected(() => { void windowsFilesRequest({ action: 'watch', ref: watched }); void load('refresh'); });
    return () => { stop(); stopReconnect(); void windowsFilesRequest({ action: 'unwatch', ref: watched }); };
  }, [key, enabled, load]);

  return {
    listing: shown, entries: shown?.entries ?? NONE, loading, error, setError, scrollRef,
    /** Папка прочитана вся */
    complete: !!shown && shown.nextOffset === null,
    initialScroll: rememberedScroll(key),
    noteScroll: useCallback((top: number) => rememberScroll(key, top), [key]),
    reload: useCallback(() => load('refresh'), [load]),
  };
}
