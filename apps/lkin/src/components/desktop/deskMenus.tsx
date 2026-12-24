/** Меню стола и значков. Верхний уровень не длиннее семи строк (см. ContextMenu) */
import React from 'react';
import {
  ArrowDownAZ, ArrowDownToLine, ClipboardPaste, Clock, Copy, ExternalLink, FileArchive, FileText, FolderOpen,
  FolderPlus, Info, LayoutGrid, List, Pencil, RefreshCw, Scissors, Shapes, Trash2, X,
} from 'lucide-react';
import type { MenuItem } from '../ContextMenu';
import FileBadge from '../ui/FileBadge';
import { BIN_ID, type DeskItem, type SortBy } from '../../lib/desktop';
import { isShortcut } from '../../lib/deskFiles';
import { DESK_SCALES, type DeskScale } from '../../lib/metrics';
import type { CreateKind } from '../files/createEntry';
import { isDeskFile, type DeskFilesApi } from './useDeskFiles';

const I = 'w-3.5 h-3.5';

export function iconMenu(item: DeskItem, ids: string[], files: DeskFilesApi, rename: (item: DeskItem) => void): MenuItem[] {
  const open: MenuItem = { label: 'Открыть', icon: <FolderOpen className={I} />, hint: 'Enter', onClick: () => files.open(item) };
  if (!isDeskFile(item)) {
    return item.id === BIN_ID ? [open]
      : [open, { label: 'Убрать со стола', separated: true, icon: <X className={I} />, onClick: () => files.removeIcon(item) }];
  }
  const many = ids.length > 1;
  const trash: MenuItem = { label: many ? `В корзину (${ids.length})` : 'В корзину', separated: true, danger: true, hint: 'Del', icon: <Trash2 className={I} />, onClick: () => { void files.trash(ids); } };
  const edit: MenuItem[] = [
    { label: 'Вырезать', separated: true, hint: 'Ctrl+X', icon: <Scissors className={I} />, onClick: () => { void files.take(ids, true); } },
    { label: 'Копировать', hint: 'Ctrl+C', icon: <Copy className={I} />, onClick: () => { void files.take(ids, false); } },
  ];
  if (many) return [...edit, trash];
  return [
    open,
    ...(item.kind === 'folder' || isShortcut(item.entry) ? []
      : [{ label: 'Открыть в Windows', icon: <ExternalLink className={I} />, onClick: () => { void files.inWindows(item); } }]),
    ...edit,
    { label: 'Переименовать', hint: 'F2', icon: <Pencil className={I} />, onClick: () => rename(item) },
    { label: 'Свойства', hint: 'Alt+Enter', icon: <Info className={I} />, onClick: () => files.properties(item) },
    trash,
  ];
}

export function deskMenu(o: {
  ready: boolean; canPaste: boolean; scale: DeskScale; list: boolean; sortBy: SortBy;
  files: DeskFilesApi;
  create: (kind: CreateKind) => void; upload: () => void; setScale: (s: DeskScale) => void;
  setView: (v: 'icons' | 'list') => void; sort: (by: SortBy) => void; asWindows: () => void; reload: () => void;
}): MenuItem[] {
  return [
    {
      label: 'Создать', icon: <FolderPlus className={I} />, disabled: !o.ready,
      items: [
        { label: 'Папку', icon: <FolderPlus className={I} />, onClick: () => o.create('folder') },
        { label: 'Документ', separated: true, icon: <FileBadge file="Документ.docx" size={16} />, onClick: () => o.create('doc') },
        { label: 'Таблицу', icon: <FileBadge file="Таблица.xlsx" size={16} />, onClick: () => o.create('sheet') },
        { label: 'Текстовый файл', icon: <FileText className={I} />, onClick: () => o.create('text') },
        { label: 'Архив ZIP', icon: <FileArchive className={I} />, onClick: () => o.create('archive') },
      ],
    },
    { label: 'Вставить', hint: 'Ctrl+V', disabled: !o.ready || !o.canPaste, icon: <ClipboardPaste className={I} />, onClick: () => { void o.files.paste(); } },
    { label: 'Добавить файл…', disabled: !o.ready, icon: <ArrowDownToLine className={I} />, onClick: o.upload },
    {
      label: 'Вид', separated: true, icon: <LayoutGrid className={I} />,
      items: [
        ...DESK_SCALES.map((s): MenuItem => ({ label: s.label, checked: o.scale === s.id, onClick: () => o.setScale(s.id) })),
        { label: 'Значками', separated: true, checked: !o.list, icon: <LayoutGrid className={I} />, onClick: () => o.setView('icons') },
        { label: 'Списком', checked: o.list, icon: <List className={I} />, onClick: () => o.setView('list') },
      ],
    },
    {
      label: 'Сортировка', icon: <ArrowDownAZ className={I} />,
      items: [
        { label: 'По имени', checked: o.sortBy === 'name', icon: <ArrowDownAZ className={I} />, onClick: () => o.sort('name') },
        { label: 'По дате', checked: o.sortBy === 'date', icon: <Clock className={I} />, onClick: () => o.sort('date') },
        { label: 'По типу', checked: o.sortBy === 'kind', icon: <Shapes className={I} />, onClick: () => o.sort('kind') },
        { label: 'Как в Windows', separated: true, disabled: !o.ready, onClick: o.asWindows },
      ],
    },
    { label: 'Обновить', hint: 'F5', icon: <RefreshCw className={I} />, onClick: o.reload },
    { label: 'Открыть в Проводнике', icon: <FolderOpen className={I} />, onClick: o.files.explorer },
  ];
}
