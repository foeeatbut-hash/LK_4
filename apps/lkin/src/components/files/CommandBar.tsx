import React from 'react';
import { ArrowDownUp, ChevronDown, CirclePlus, Clipboard, Copy, FolderKanban, Info, LayoutList, MoreHorizontal, PanelRight, Redo2, Scissors, Share2, SquareDashed, SquareCheck, TextCursorInput, Trash2, Undo2 } from 'lucide-react';
import ContextMenu, { type MenuItem } from '../ContextMenu';
import { X as T } from './explorerTheme';
import { VIEW_LABELS, type FolderGroup, type FolderSort, type FolderView } from './viewModel';

const SORTS: Record<FolderSort, string> = { name: 'Имя', modified: 'Дата изменения', type: 'Тип', size: 'Размер' };
const GROUPS: Record<FolderGroup, string> = { none: '(Нет)', name: 'Имя', date: 'Дата изменения', type: 'Тип', size: 'Размер', project: 'Проект' };
type OnView = (view: FolderView) => void;

/** Одни и те же пункты в командной строке и в меню пустого места */
export const sortItems = (view: FolderView, onView: OnView): MenuItem[] => [
  ...(Object.keys(SORTS) as FolderSort[]).map((sort) => ({ label: SORTS[sort], checked: view.sort === sort, onClick: () => onView({ ...view, sort }) })),
  { label: 'По возрастанию', separated: true, checked: !view.descending, onClick: () => onView({ ...view, descending: false }) },
  { label: 'По убыванию', checked: view.descending, onClick: () => onView({ ...view, descending: true }) },
];
export const groupItems = (view: FolderView, onView: OnView): MenuItem[] => (Object.keys(GROUPS) as FolderGroup[]).map((group) => ({ label: GROUPS[group], checked: view.group === group, onClick: () => onView({ ...view, group }) }));
export const layoutItems = (view: FolderView, onView: OnView): MenuItem[] => (Object.keys(VIEW_LABELS) as FolderView['layout'][]).map((layout, index) => ({ label: VIEW_LABELS[layout], hint: `Ctrl+Shift+${index + 1}`, checked: view.layout === layout, onClick: () => onView({ ...view, layout }) }));

export default function CommandBar({ view, onView, selected, busy, canPaste, onCut, onCopy, onPaste, onRename, onDelete, onShare, onUndo, onRedo, undo, redo, pane, onPane, nav = true, onNav, onProperties, onBindFolder, onSelectAll, onClear, onInvert, createItems }: {
  view: FolderView; onView: OnView; selected: number; busy: boolean; canPaste: boolean;
  onCut: () => void; onCopy: () => void; onPaste: () => void; onRename: () => void; onDelete: () => void; onShare?: () => void;
  onUndo: () => void; onRedo: () => void; undo?: string; redo?: string; pane: 'none' | 'details' | 'preview'; onPane: (pane: 'none' | 'details' | 'preview') => void; onProperties: () => void; onBindFolder?: () => void;
  /** Видна ли панель навигации */
  nav?: boolean; onNav?: () => void;
  onSelectAll?: () => void; onClear?: () => void; onInvert?: () => void;
  /** Пункты «Создать» — те же, что в меню пустого места (`createMenuItem`); без них кнопка недоступна */
  createItems?: MenuItem[];
}) {
  type Kind = 'sort' | 'view' | 'more' | 'create';
  const [menu, setMenu] = React.useState<{ kind: Kind; x: number; y: number } | null>(null);
  const line = <span className={`mx-1.5 h-6 shrink-0 border-l ${T.line}`} />;
  const icon = (label: string, keys: string, Icon: React.ElementType, onClick: () => void, disabled: boolean) => <button type="button" aria-label={label} title={keys ? `${label} (${keys})` : label} onClick={onClick} disabled={disabled || busy} className={`flex h-8 w-10 shrink-0 items-center justify-center rounded ${T.iconButton} disabled:bg-transparent disabled:opacity-35`}><Icon size={16} strokeWidth={1.4} /></button>;
  const drop = (kind: Kind, label: string, Icon: React.ElementType, disabled = false) => <button type="button" aria-haspopup="menu" aria-expanded={menu?.kind === kind} disabled={disabled}
    onClick={(event) => { const box = event.currentTarget.getBoundingClientRect(); setMenu({ kind, x: box.left, y: box.bottom + 2 }); }}
    className={`flex h-8 shrink-0 items-center gap-2 rounded px-2 text-xs ${T.iconButton} disabled:bg-transparent disabled:opacity-35`}><Icon size={16} strokeWidth={1.4} /><span className="@max-[760px]:hidden">{label}</span><ChevronDown size={10} /></button>;
  const items = (): MenuItem[] => {
    if (menu?.kind === 'create') return createItems ?? [];
    if (menu?.kind === 'sort') return [...sortItems(view, onView), { label: 'Группировать', separated: true, items: groupItems(view, onView) }];
    if (menu?.kind === 'view') return [
      ...layoutItems(view, onView),
      { label: 'Область сведений', hint: 'Alt+Shift+P', separated: true, checked: pane === 'details', onClick: () => onPane(pane === 'details' ? 'none' : 'details') },
      { label: 'Область предварительного просмотра', hint: 'Alt+P', checked: pane === 'preview', onClick: () => onPane(pane === 'preview' ? 'none' : 'preview') },
      { label: 'Показать', separated: true, items: [
        ...(onNav ? [{ label: 'Область навигации', checked: nav, onClick: onNav }] : []),
        { label: 'Компактный вид', checked: view.compact, onClick: () => onView({ ...view, compact: !view.compact }) },
        { label: 'Флажки элементов', separated: true, checked: view.checkboxes, onClick: () => onView({ ...view, checkboxes: !view.checkboxes }) },
        { label: 'Расширения имён файлов', checked: view.extensions, onClick: () => onView({ ...view, extensions: !view.extensions }) },
        { label: 'Скрытые элементы', checked: view.hidden, onClick: () => onView({ ...view, hidden: !view.hidden }) },
      ] },
    ];
    return [
      { label: undo ? `Отменить: ${undo}` : 'Отменить', hint: 'Ctrl+Z', icon: <Undo2 />, disabled: !undo || busy, onClick: onUndo },
      { label: redo ? `Повторить: ${redo}` : 'Повторить', hint: 'Ctrl+Y', icon: <Redo2 />, disabled: !redo || busy, onClick: onRedo },
      ...(onSelectAll ? [
        { label: 'Выделить все', hint: 'Ctrl+A', icon: <SquareCheck />, separated: true, onClick: onSelectAll },
        { label: 'Снять выделение', icon: <SquareDashed />, disabled: !selected, onClick: onClear },
        { label: 'Обратить выделение', onClick: onInvert },
      ] : []),
      ...(onBindFolder ? [{ label: 'Привязать папку к проекту…', icon: <FolderKanban />, separated: true, disabled: busy, onClick: onBindFolder }] : []),
      { label: 'Свойства', hint: 'Alt+Enter', icon: <Info />, separated: true, disabled: selected !== 1, onClick: onProperties },
    ];
  };
  return <div data-explorer-commands className={`flex h-[46px] shrink-0 items-center border-y px-2 ${T.pane} ${T.line} ${T.text}`}>
    <div className="scrollbar-none flex min-w-0 flex-1 items-center overflow-x-auto">
      {drop('create', 'Создать', CirclePlus, !createItems || busy)}{line}
      {icon('Вырезать', 'Ctrl+X', Scissors, onCut, !selected)}{icon('Копировать', 'Ctrl+C', Copy, onCopy, !selected)}{icon('Вставить', 'Ctrl+V', Clipboard, onPaste, !canPaste)}{icon('Переименовать', 'F2', TextCursorInput, onRename, selected !== 1)}{icon('Общий доступ', '', Share2, () => onShare?.(), !onShare || selected !== 1)}{icon('Удалить', 'Del', Trash2, onDelete, !selected)}
      {line}{drop('sort', 'Сортировать', ArrowDownUp)}{drop('view', 'Просмотреть', LayoutList)}{line}
      <button type="button" aria-label="Дополнительно" title="Дополнительно" aria-haspopup="menu" aria-expanded={menu?.kind === 'more'} onClick={(event) => { const box = event.currentTarget.getBoundingClientRect(); setMenu({ kind: 'more', x: box.left, y: box.bottom + 2 }); }} className={`flex h-8 w-10 shrink-0 items-center justify-center rounded ${T.iconButton}`}><MoreHorizontal size={18} /></button>
    </div>
    <button type="button" aria-pressed={pane === 'details'} title="Область сведений (Alt+Shift+P)" onClick={() => onPane(pane === 'details' ? 'none' : 'details')} className={`ml-2 flex h-8 shrink-0 items-center gap-2 rounded px-2 text-xs ${T.iconButton} aria-pressed:bg-black/[0.06] dark:aria-pressed:bg-white/[0.09]`}><PanelRight size={16} strokeWidth={1.4} /><span className="@max-[760px]:hidden">Сведения</span></button>
    {menu && <ContextMenu x={menu.x} y={menu.y} onClose={() => setMenu(null)} items={items()} />}
  </div>;
}
