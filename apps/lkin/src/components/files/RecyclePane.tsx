import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { Btn } from '../ui';
import FileBadge from '../ui/FileBadge';
import { FileIcon } from '../icons/FluxIcons';
import { ICON_SIZE } from '../../lib/metrics';
import { useToastStore } from '../../store/toastStore';
import { windowsFilesRequest, type WindowsRecycleBin, type WindowsRecycleItem } from '../../lib/windowsFiles';
import type { BridgeRequest } from './createEntry';
import { useAsk } from './AskDialog';
import { X as T } from './explorerTheme';

type Column = 'name' | 'location' | 'deletedAt' | 'size' | 'source';
type Outcome = { done?: number; failed?: { name: string; message: string }[]; renamed?: { from: string; to: string }[] };
const COLUMNS: { id: Column; label: string; width: string }[] = [
  { id: 'name', label: 'Имя', width: 'minmax(180px,2fr)' }, { id: 'location', label: 'Где лежало', width: 'minmax(160px,3fr)' },
  { id: 'deletedAt', label: 'Удалено', width: '130px' }, { id: 'size', label: 'Размер', width: '80px' }, { id: 'source', label: 'Корзина', width: '100px' },
];
const GRID = { gridTemplateColumns: `28px ${COLUMNS.map((column) => column.width).join(' ')}` };
const ROW = 34;

/** Корзина в окне одна, а лежит всё по-прежнему в двух: файлы компьютера в корзине Windows, файлы программы в её корзине. */
const isWindows = (item: WindowsRecycleItem) => item.id.startsWith('win:');
const sourceName = (item: WindowsRecycleItem) => isWindows(item) ? 'Windows' : 'Программа';
const sizeText = (size: number | null) => size === null ? '' : size < 1024 ? `${size} Б` : size < 1048576 ? `${(size / 1024).toFixed(0)} КБ` : `${(size / 1048576).toFixed(1)} МБ`;
const dateText = (value: string | null) => value ? new Date(value).toLocaleString('ru-RU', { dateStyle: 'short', timeStyle: 'short' }) : '';
const compare = (a: WindowsRecycleItem, b: WindowsRecycleItem, column: Column) => column === 'size' ? (a.size ?? -1) - (b.size ?? -1)
  : column === 'deletedAt' ? (a.deletedAt || '').localeCompare(b.deletedAt || '')
    : column === 'source' ? sourceName(a).localeCompare(sourceName(b), 'ru') : a[column].localeCompare(b[column], 'ru', { numeric: true });

export default function RecyclePane({ onChanged, request = windowsFilesRequest }: { onChanged: () => void; request?: BridgeRequest }) {
  const addToast = useToastStore((state) => state.addToast);
  const { ask, element: question, open: asking } = useAsk();
  const alive = useRef(false);
  const scroll = useRef<HTMLDivElement>(null);
  const [bin, setBin] = useState<WindowsRecycleBin | null>(null);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [anchor, setAnchor] = useState(-1);
  const [sort, setSort] = useState<{ column: Column; descending: boolean }>({ column: 'deletedAt', descending: true });
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const sequence = useRef(0);

  const load = useCallback(async () => {
    const id = ++sequence.current;
    const answer = await request<WindowsRecycleBin>({ action: 'recycleBin' });
    if (!alive.current || id !== sequence.current) return;
    if ('error' in answer) { setError(answer.error.message); return; }
    setError(''); setBin(answer.data); setSelected(new Set()); setAnchor(-1);
  }, [request]);
  useEffect(() => { alive.current = true; void load(); return () => { alive.current = false; }; }, [load]);

  const rows = useMemo(() => [...(bin?.items ?? [])].sort((a, b) => (sort.descending ? -1 : 1) * compare(a, b, sort.column)), [bin, sort]);
  const virtual = useVirtualizer({ count: rows.length, getScrollElement: () => scroll.current, estimateSize: () => ROW, overscan: 10 });
  const picked = rows.filter((item) => selected.has(item.id));

  const perform = async (action: 'recycleBinRestore' | 'recycleBinPurge' | 'recycleBinEmpty', items: WindowsRecycleItem[], label: string) => {
    if (busy) return;
    setBusy(label);
    try {
      const answer = await request<Outcome>(action === 'recycleBinEmpty' ? { action } : { action, ids: items.map((item) => item.id) });
      if ('error' in answer) addToast(answer.error.message, 'error');
      else {
        const { done = 0, failed = [], renamed = [] } = answer.data || {};
        if (failed.length) void ask({ title: action === 'recycleBinRestore' ? 'Восстановлено не всё' : 'Удалено не всё', text: `${done ? `Выполнено: ${done}. ` : ''}Не вышло: ${failed.length}. Эти объекты остались в корзине.`, list: failed.map((row) => ({ name: row.name || 'Без имени', message: row.message })) });
        else if (renamed.length) void ask({ title: 'Восстановлено под другим именем', text: 'Прежние имена уже заняты, поэтому к ним добавлен номер.', list: renamed.map((row) => ({ name: row.from, message: `Теперь «${row.to}»` })) });
        else addToast(action === 'recycleBinRestore' ? `Восстановлено: ${done}. Файлы на прежних местах.` : action === 'recycleBinEmpty' ? 'Корзина пуста.' : `Удалено навсегда: ${done}.`, 'success');
      }
      // И после отказа список мог измениться: часть могла уйти раньше ошибки
      if (alive.current) { await load(); onChanged(); }
    } finally { if (alive.current) setBusy(''); }
  };
  const what = (items: WindowsRecycleItem[]) => items.length === 1 ? `«${items[0].name}»` : `выбранное (${items.length})`;
  const restore = () => { if (picked.length) void perform('recycleBinRestore', picked, 'Восстанавливаю…'); };
  const purge = async () => {
    if (picked.length && await ask({ title: 'Удалить навсегда?', text: `Удалить ${what(picked)} из корзины? Вернуть будет нельзя.`, action: 'Удалить навсегда', danger: true })) await perform('recycleBinPurge', picked, 'Удаляю…');
  };
  const empty = async () => {
    const windows = rows.filter(isWindows).length, program = rows.length - windows;
    const parts = [bin?.fallback ? 'корзина Windows этого компьютера' : windows && `корзина Windows этого компьютера (${windows})`, program && `корзина программы (${program})`].filter(Boolean).join(' и ');
    if (await ask({ title: 'Очистить корзину?', text: `Будет очищена ${parts}. Вернуть эти объекты будет нельзя.`, action: 'Очистить корзину', danger: true })) await perform('recycleBinEmpty', [], 'Очищаю…');
  };

  const pick = (index: number, event: { ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }) => {
    const id = rows[index].id;
    if (event.shiftKey && anchor >= 0) { setSelected(new Set(rows.slice(Math.min(anchor, index), Math.max(anchor, index) + 1).map((item) => item.id))); return; }
    setAnchor(index);
    if (event.ctrlKey || event.metaKey) setSelected((ids) => { const next = new Set(ids); if (!next.delete(id)) next.add(id); return next; });
    else setSelected(new Set([id]));
  };
  const onKeyDown = (event: React.KeyboardEvent) => {
    if (asking || (event.target as HTMLElement).closest('button, input')) return;
    const all = (event.ctrlKey || event.metaKey) && event.code === 'KeyA';
    if (all) setSelected(new Set(rows.map((item) => item.id)));
    else if (event.key === 'Delete') void purge();
    else if (event.key === 'Escape') setSelected(new Set());
    else if (event.key === 'F5') void load();
    else return;
    event.preventDefault(); event.stopPropagation();
  };

  return <section aria-label="Корзина" tabIndex={0} onKeyDown={onKeyDown} className="flex min-h-0 flex-1 flex-col text-[13px] outline-none">
    <header className={`flex h-11 shrink-0 items-center gap-2 border-b px-3 ${T.line}`}>
      <Btn onClick={restore} disabled={!!busy || !picked.length}>Восстановить</Btn>
      <Btn tone="danger" onClick={() => void purge()} disabled={!!busy || !picked.length}>Удалить навсегда</Btn>
      <span role="status" className={`min-w-0 flex-1 truncate px-2 text-xs ${T.muted}`}>{busy || (picked.length ? `Выбрано: ${picked.length} из ${rows.length}` : bin ? `Объектов: ${rows.length}. Удалённое в программе хранится 30 дней.` : '')}</span>
      <Btn onClick={() => void load()} disabled={!!busy}>Обновить</Btn>
      <Btn tone="danger" onClick={() => void empty()} disabled={!!busy || (!rows.length && !bin?.fallback)}>Очистить корзину</Btn>
    </header>
    <div className={`grid h-8 shrink-0 items-center gap-2 border-b px-3 text-xs ${T.line} ${T.muted}`} style={GRID}>
      <input type="checkbox" aria-label="Выбрать всё" checked={!!rows.length && picked.length === rows.length} disabled={!rows.length} onChange={(event) => setSelected(new Set(event.target.checked ? rows.map((item) => item.id) : []))} />
      {COLUMNS.map((column) => <button key={column.id} type="button" className="truncate text-left" onClick={() => setSort({ column: column.id, descending: sort.column === column.id ? !sort.descending : column.id === 'deletedAt' })}>{column.label}{sort.column === column.id ? sort.descending ? ' ↓' : ' ↑' : ''}</button>)}
    </div>
    <div ref={scroll} className="min-h-0 flex-1 overflow-auto">
      {error ? <div role="alert" className="p-4 text-xs"><p>{error}</p><Btn className="mt-3" onClick={() => void load()}>Повторить</Btn></div>
        : !bin ? <p className={`p-4 text-xs ${T.muted}`}>Открываю корзину…</p>
          : <>
            {bin.fallback && <div className="p-4 text-xs"><p>{bin.message || 'Windows не показала содержимое своей корзины.'}</p><Btn className="mt-3" onClick={() => void request({ action: 'openRecycleBin' }).then((answer) => { if ('error' in answer) addToast(answer.error.message, 'error'); })}>Открыть корзину Windows</Btn></div>}
            {!bin.fallback && !rows.length && <p className={`p-4 text-xs ${T.muted}`}>Корзина пуста.</p>}
            <div role="listbox" aria-multiselectable="true" aria-label="Удалённые объекты" className="relative" style={{ height: virtual.getTotalSize() }}>
              {virtual.getVirtualItems().map(({ index, start }) => {
                const item = rows[index], on = selected.has(item.id);
                return <div key={item.id} role="option" aria-selected={on} title={item.location} onClick={(event) => pick(index, event)} className={`absolute inset-x-0 grid cursor-default select-none items-center gap-2 px-3 ${on ? T.paneSelected : T.paneHover}`} style={{ ...GRID, height: ROW, top: start }}>
                  <input type="checkbox" aria-label={`Выбрать ${item.name}`} checked={on} onClick={(event) => event.stopPropagation()} onChange={() => pick(index, { ctrlKey: true, metaKey: false, shiftKey: false })} />
                  <span className="flex min-w-0 items-center gap-2">{item.kind === 'directory' ? <FileIcon kind="folder" size={ICON_SIZE.row} /> : <FileBadge file={item.name} size={ICON_SIZE.row} />}<span className="truncate">{item.name}</span></span>
                  <span className={`truncate text-xs ${T.muted}`}>{item.location}</span><span className="truncate text-xs">{dateText(item.deletedAt)}</span><span className="truncate text-xs">{sizeText(item.size)}</span><span className="truncate text-xs">{sourceName(item)}</span>
                </div>;
              })}
            </div>
          </>}
    </div>
    {question}
  </section>;
}
