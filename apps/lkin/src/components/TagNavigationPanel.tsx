import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, ExternalLink, LoaderCircle, X } from 'lucide-react';
import { COMMON, parentCode } from '../../shared/tags/classes';
import type { TagRow } from '../../shared/tags/types';
import { openInProject } from '../lib/projectScope';
import { useTagBoard } from '../store/projectTags';
import { useTagNavigationStore, type TagNavigationTarget } from '../store/tagNavigationStore';

/** Неблокирующая панель сведений о теге из письма или чата: её можно держать открытой при работе в разделе. */
export default function TagNavigationPanel() {
  const target = useTagNavigationStore((s) => s.target);
  return target && <Panel key={target.projectId} target={target} />;
}

function Panel({ target }: { target: TagNavigationTarget }) {
  const close = useTagNavigationStore((s) => s.close), open = useTagNavigationStore((s) => s.open), navigate = useNavigate();
  const { board, error } = useTagBoard(target.projectId), m = board?.model;
  useEffect(() => {
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') close(); };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [close]);

  const code = target.identifier.trim().toUpperCase(), tag = m && (m.byId.get(target.tagId) ?? m.rows.find((r) => r.state !== 'void' && [m.main(r), m.own(r.code)].includes(code)) ?? m.rows.find((r) => r.old && r.old === code));
  const visit = (what: string, route: string) => openInProject({ what, projectId: target.projectId, open: () => { close(); navigate(route); } });
  const show = (r: TagRow) => open({ projectId: target.projectId, tagId: r.id, identifier: m!.main(r) });
  const above = tag && tag.code.includes('-') ? m!.byCode.get(parentCode(tag.code)) : undefined, inside = tag ? m!.inside(tag).filter((r) => parentCode(r.code) === tag.code).sort((a, b) => a.order - b.order) : [];
  const facts = tag ? ([['Наименование', m!.name(tag)], ['Обозначение', m!.value(tag, 'nick')], ['Марка', tag.brand], ['Характеристика', tag.spec], ['Состояние', m!.value(tag, 'stw')], ['Тег компании', m!.solo || !tag.proj ? '' : m!.own(tag.code)]] as const).filter((f) => f[1]) : [];
  const link = (r: TagRow) => <button key={r.id} type="button" className="fx-li w-full truncate text-left text-xs" onClick={() => show(r)}><span className="font-mono">{m!.main(r)}</span> <span className="text-slate-500 dark:text-slate-400">{m!.name(r)}</span></button>;
  return (
    <aside aria-label={`Сведения о теге ${target.identifier}`} className="fx-dialog fixed right-3 top-16 z-[70] flex max-h-[calc(100vh-5rem)] w-[min(360px,calc(100vw-1.5rem))] flex-col overflow-hidden">
      <header className="flex items-start gap-3 border-b border-slate-200 dark:border-slate-700 px-4 py-3">
        <h2 className="min-w-0 flex-1 break-words text-sm font-semibold text-slate-900 dark:text-slate-100">Тег {tag ? m!.main(tag) : target.identifier}</h2>
        <button type="button" className="fx-ibtn shrink-0" aria-label="Закрыть сведения о теге" title="Закрыть" onClick={close}><X className="h-4 w-4" /></button>
      </header>
      <div className="overflow-y-auto p-4 text-sm">
        {!board && !error && <p className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400"><LoaderCircle className="h-4 w-4 animate-spin" />Загружаю сведения…</p>}
        {!board && error && <p role="status" className="text-xs text-rose-700 dark:text-rose-300">{error}</p>}
        {board && !tag && <p role="status" className="text-xs text-rose-700 dark:text-rose-300">Тега {target.identifier} в этом проекте нет.</p>}
        {tag && <>
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">{facts.map(([k, v]) => <div key={k} className="contents"><dt className="text-slate-500 dark:text-slate-400">{k}</dt><dd className="min-w-0 break-words text-slate-800 dark:text-slate-100">{v}</dd></div>)}</dl>
          <div className="mt-3 space-y-1">
            <button type="button" className="fx-btn fx-btn-quiet w-full justify-between" onClick={() => visit(`Тег ${m!.main(tag)}`, `/registry?tag=${encodeURIComponent(tag.id)}`)}>Показать в «Тегах» <ExternalLink className="h-3.5 w-3.5" /></button>
            {tag.state !== 'void' && tag.pos && !tag.code.startsWith(COMMON) && <button type="button" className="fx-btn fx-btn-quiet w-full justify-between" onClick={() => visit(`Позиция ${m!.main(tag)}`, `/equipment?pos=${encodeURIComponent(tag.pos)}`)}>Показать в «Оборудовании» <ArrowRight className="h-3.5 w-3.5" /></button>}
          </div>
          {above && <section className="mt-4"><h3 className="mb-1 text-xs font-medium text-slate-500 dark:text-slate-400">Входит в</h3>{link(above)}</section>}
          {inside.length > 0 && <section className="mt-4"><h3 className="mb-1 text-xs font-medium text-slate-500 dark:text-slate-400">Состав</h3>{inside.map(link)}</section>}
        </>}
      </div>
    </aside>
  );
}
