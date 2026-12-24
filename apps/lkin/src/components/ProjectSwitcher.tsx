/**
 * Проект, с которым сейчас работают: кнопка справа внизу и список по нажатию.
 *
 * Стоит на панели всегда, в том числе пока проект не выбран: без него не работают «Теги»,
 * «Оборудование» и другие программы. Сверху — проекты, с которыми человек работал последними;
 * поиск — по названию, коду и заказчику. Выбор стрелками и Enter.
 */
import React from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { Check, FolderKanban, Search } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { useOverlay } from '../store/overlayStore';
import { RECENT_PROJECTS, useStore } from '../store/store';
import { dataService, type Project } from '../services/dataService';
import { getPref } from '../lib/userPrefs';
import { BAR_BTN } from '../lib/metrics';
import { orderProjects } from './projects/projectList';

/** Сколько проектов показывать без поиска: дальше начинается пролистывание */
const SHOWN = 8;
const MENU_W = 320;
/** Предел высоты, а не сама высота: место панели задаёт её низ */
const MENU_H = 440;

export default function ProjectSwitcher({ maxWidth }: { maxWidth?: number }) {
  const { activeProject, setActiveProject } = useStore(useShallow((s: ReturnType<typeof useStore.getState>) => ({ activeProject: s.activeProject, setActiveProject: s.setActiveProject })));
  const [pos, setPos] = React.useState<{ bottom: number; left: number } | null>(null);
  const [projects, setProjects] = React.useState<Project[] | null>(null);
  const [failed, setFailed] = React.useState(false);
  const [query, setQuery] = React.useState('');
  const [cursor, setCursor] = React.useState(0);
  const btnRef = React.useRef<HTMLButtonElement>(null);
  const listId = React.useId();
  const open = !!pos;
  // Пока панель открыта, страница браузера уступает место
  useOverlay(open);

  const load = React.useCallback(async () => {
    try { setProjects(await dataService.getProjects()); setFailed(false); } catch { setFailed(true); }
  }, []);
  React.useEffect(() => {
    if (!open) return;
    void load();
    window.addEventListener('socket:project:changed', load);
    return () => window.removeEventListener('socket:project:changed', load);
  }, [open, load]);

  const close = () => { setPos(null); btnRef.current?.focus(); };
  const openMenu = () => {
    const r = btnRef.current?.getBoundingClientRect();
    if (!r) return;
    setQuery(''); setCursor(0);
    setPos({ bottom: Math.round(window.innerHeight - r.top + 6), left: Math.max(8, Math.min(r.right - MENU_W, window.innerWidth - MENU_W - 8)) });
  };
  const navigate = useNavigate();
  /** Через адрес программы, а не через хранилище окон: уже открытому окну рама вернула бы его прежний адрес */
  const openCard = (href: string) => { setPos(null); navigate(href); };

  const matched = orderProjects(projects ?? [], query, getPref<string[]>(RECENT_PROJECTS, []));
  const shown = query.trim() ? matched : matched.slice(0, SHOWN);
  const rest = matched.length - shown.length;
  const at = Math.min(cursor, shown.length - 1);
  const pick = (p: Project) => { setActiveProject(p); close(); };

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') { e.stopPropagation(); close(); }
    else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && shown.length) {
      e.preventDefault();
      const next = (at + (e.key === 'ArrowDown' ? 1 : -1) + shown.length) % shown.length;
      setCursor(next);
      document.getElementById(`${listId}-${next}`)?.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter' && e.target instanceof HTMLInputElement && shown[at]) { e.preventDefault(); pick(shown[at]); }
  };
  const code = (activeProject as Project | null)?.code;

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        onClick={openMenu}
        data-project-switcher
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={activeProject ? `Активный проект: ${activeProject.name}. Сменить` : 'Выбрать проект'}
        title={activeProject ? `Проект «${activeProject.name}»${code ? `, код ${code}` : ''}. Сменить` : 'Выбрать проект'}
        style={{ maxWidth, height: BAR_BTN }}
        className="flex items-center gap-2 px-2.5 rounded-lg cursor-pointer text-xs text-slate-700 dark:text-slate-150 hover:bg-slate-200/60 dark:hover:bg-slate-800 transition-colors"
      >
        <span aria-hidden className={`w-1.5 h-1.5 rounded-full shrink-0 ${activeProject ? 'bg-emerald-500' : 'bg-slate-400'}`} />
        <span className="truncate font-medium">{activeProject?.name || 'Выбрать проект'}</span>
      </button>

      {pos && createPortal(
        <div className="fixed inset-0 z-[80]" onMouseDown={close} onKeyDown={onKey}>
          <div className="fx-pop !p-0 absolute flex flex-col overflow-hidden" style={{ ...pos, width: MENU_W, maxHeight: `min(70vh, ${MENU_H}px)` }}
            onMouseDown={(e) => e.stopPropagation()} role="dialog" aria-label="Выбор проекта">
            <div className="flex items-center gap-2 px-2.5 py-2 border-b border-slate-200 dark:border-dark-border">
              <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <input autoFocus value={query} onChange={(e) => { setQuery(e.target.value); setCursor(0); }} placeholder="Название, код или заказчик"
                role="combobox" aria-label="Найти проект" aria-expanded aria-controls={listId} aria-activedescendant={shown[at] ? `${listId}-${at}` : undefined}
                className="flex-1 rounded px-1.5 py-0.5 bg-transparent text-xs outline-none text-slate-800 dark:text-dark-text-main placeholder:text-slate-400" />
            </div>

            <div id={listId} role="listbox" aria-label="Проекты" className="overflow-y-auto scrollbar-thin p-1">
              {failed ? <p role="alert" className="px-3 py-3 text-xs text-slate-500 dark:text-dark-text-muted">Список проектов не прочитался. Проверьте связь с базой.</p>
                : !projects ? <p className="px-3 py-3 text-xs text-slate-400">Загружаю список проектов…</p>
                : !shown.length && (
                  <p className="px-3 py-3 text-xs text-slate-500 dark:text-dark-text-muted">
                    {projects.length ? 'Ничего не найдено.' : 'Проектов пока нет. Создайте первый в программе «Проекты».'}
                  </p>
                )}
              {!failed && shown.map((p, i) => {
                const active = activeProject?.id === p.id;
                return (
                  <button key={p.id} id={`${listId}-${i}`} type="button" role="option" tabIndex={-1} aria-selected={active} data-active={i === at}
                    onMouseEnter={() => setCursor(i)} onClick={() => pick(p)} title={p.customer ? `${p.name}\nЗаказчик: ${p.customer}` : p.name}
                    className={`fx-menu-item ${active ? 'font-medium' : ''}`}>
                    <Check className={`!w-3.5 !h-3.5 shrink-0 text-emerald-700 dark:text-emerald-400 ${active ? 'opacity-100' : 'opacity-0'}`} />
                    <span className="flex-1 min-w-0 truncate">{p.name}</span>
                    <span className="fx-hint shrink-0 max-w-[96px] truncate">{p.status === 'ARCHIVED' ? 'архив' : p.code}</span>
                  </button>
                );
              })}
            </div>
            {rest > 0 && <p className="shrink-0 px-3 py-1.5 text-2xs text-slate-400">Ещё {rest}: найдите по названию или коду</p>}

            <div className="shrink-0 p-1 border-t border-slate-200 dark:border-dark-border">
              {activeProject && <button type="button" className="fx-menu-item" onClick={() => openCard(`/projects?id=${encodeURIComponent(activeProject.id)}`)}><FolderKanban />Карточка проекта</button>}
              <button type="button" className="fx-menu-item" onClick={() => openCard('/projects')}><FolderKanban />Все проекты</button>
              {activeProject && <button type="button" className="fx-menu-item" onClick={() => { setActiveProject(null); close(); }}><span className="w-4 shrink-0" />Работать без проекта</button>}
            </div>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
