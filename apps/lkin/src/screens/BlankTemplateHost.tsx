/**
 * Окно шаблона: обычный Word или Excel программы, справа панель параметров.
 * Адрес ?root=lk-templates&path=<проект>/<шаблон>/<имя>. Второе звено «~пример» — готовый
 * документ с данными: его только смотрят, поэтому панели нет.
 */
import React from 'react';
import { PanelRightOpen } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import type { BlankData, BlankTemplateView } from '../../office/blank/types';
import DiskOfficeEditor, { type OfficeLink, type OfficeOverlay } from '../components/office/DiskOfficeEditor';
import { blanksApi } from '../components/blanks/api';
import { BlankEditor, NOWHERE, spotOf, type Spot } from '../components/blanks/editor/editorLink';
import TemplatePanel, { type Command } from '../components/blanks/editor/TemplatePanel';
import { namesOf } from '../components/blanks/names';
import { Empty, IconBtn } from '../components/ui';
import { diskRefOf } from '../lib/diskOffice';
import { can } from '../lib/permissions';
import { useStore } from '../store/store';
import { useToastStore } from '../store/toastStore';

export default function BlankTemplateHost() {
  const [params] = useSearchParams();
  const root = params.get('root') || '';
  const path = params.get('path') || '';
  const ref = React.useMemo(() => diskRefOf(new URLSearchParams({ root, path })), [root, path]);
  if (!ref) return <Empty title="Шаблон не выбран" text="Откройте его в программе «Бланки»." />;
  const [projectId, id] = path.split('/');
  const kind = /\.xlsx$/i.test(path) ? 'sheets' as const : 'docs' as const;
  if (id === '~пример') return <DiskOfficeEditor key={path} kind={kind} fileRef={ref} quiet />;
  return <Editor key={`${projectId}/${id}`} projectId={projectId} id={id} kind={kind} fileRef={ref} />;
}

const HIDDEN = 'lk-blank-panel-hidden';
function Editor({ projectId, id, kind, fileRef }: { projectId: string; id: string; kind: 'docs' | 'sheets'; fileRef: NonNullable<ReturnType<typeof diskRefOf>> }) {
  const api = React.useMemo(() => blanksApi(projectId), [projectId]);
  const user = useStore((s) => s.user);
  const addToast = useToastStore((s) => s.addToast);
  const [t, setT] = React.useState<BlankTemplateView | null>(null);
  const [data, setData] = React.useState<BlankData | null>(null);
  const [shelves, setShelves] = React.useState<string[]>([]);
  const [failure, setFailure] = React.useState('');
  const [link, setLink] = React.useState<OfficeLink | null>(null);
  const [ready, setReady] = React.useState(false);
  const [spot, setSpot] = React.useState<Spot>(NOWHERE);
  const [command, setCommand] = React.useState<Command>({ name: '', n: 0 });
  const [hidden, setHidden] = React.useState(() => localStorage.getItem(HIDDEN) === '1');
  const [turn, setTurn] = React.useState(0);
  const names = React.useMemo(() => namesOf(data), [data]);
  const now = React.useRef({ names, spot });
  now.current = { names, spot };

  const load = React.useCallback(() => {
    api.one(id).then((r) => { setT((was) => (was && was.rulesRev === r.template.rulesRev && was.sha === r.template.sha ? was : r.template)); setFailure(''); }, (e) => setFailure(e.message));
  }, [api, id]);
  React.useEffect(() => {
    load();
    api.data().then(setData, (e) => setFailure(e.message));
    api.list().then((l) => setShelves([...new Set(l.map((x) => x.shelf).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ru'))), () => undefined);
  }, [api, load]);
  React.useEffect(() => {
    const changed = (e: Event) => { const d = (e as CustomEvent).detail; if (d?.projectId === projectId && (!d.templateId || d.templateId === id)) load(); };
    window.addEventListener('socket:blanks:changed', changed);
    return () => window.removeEventListener('socket:blanks:changed', changed);
  }, [projectId, id, load]);

  const asked = React.useRef<BlankEditor | null>(null);
  const show = React.useCallback((on: boolean) => { setHidden(!on); try { localStorage.setItem(HIDDEN, on ? '0' : '1'); } catch { /* частное окно */ } }, []);
  const overlay = React.useMemo<OfficeOverlay>(() => ({
    // «Готов» от редактора может прийти раньше связи: сбрасываем его, только когда связь пропала
    onLink: (l) => { setLink(l); if (!l) { setReady(false); setSpot(NOWHERE); } },
    onTell: (what, payload) => {
      if (what === 'blank:ready') setReady(true);
      if (what === 'blank:selection') setSpot(spotOf(kind === 'sheets', payload));
      if (what === 'blank:names' && Array.isArray(payload?.keys)) asked.current?.name(payload.keys.map(String));
      if (what === 'blank:done' && payload && !payload.ok) addToast(payload.text || 'Редактор не смог этого сделать', 'error');
      if (what === 'blank:command') { if (payload?.command !== 'preview') show(true); setCommand((c) => ({ name: String(payload?.command || ''), n: c.n + 1 })); }
    },
  }), [kind, addToast, show]);
  const editor = React.useMemo(() => (link ? new BlankEditor(link, () => now.current.names, () => now.current.spot) : null), [link]);
  asked.current = editor;
  // Вкладку «Шаблон» редактор показывает по просьбе: в обычных документах её нет.
  // Повтор при новых названиях: лист спросит подписи заново
  React.useEffect(() => { if (editor) editor.on(); }, [editor, ready, names]);

  if (failure && !t) return <Empty title="Шаблон не открывается" text={failure} />;
  const locked = !can(user as any, 'blanks.manage') || !!t?.archived;
  return (
    <div className="@container flex h-full min-h-0 w-full" data-blank-template-editor={id}>
      <div className="relative min-w-0 flex-1">
        <DiskOfficeEditor key={turn} kind={kind} fileRef={fileRef} overlay={overlay} quiet={locked} />
        {hidden && <IconBtn label="Показать панель параметров" onClick={() => show(true)} className="absolute right-3 top-1/2 z-10 border border-[var(--flux-line)] bg-white dark:bg-slate-900"><PanelRightOpen className="h-4 w-4" /></IconBtn>}
      </div>
      {/* Спрятанная панель остаётся на месте: команды ленты и окна «Расчёт», «Условие» живут в ней */}
      <div className={`h-full w-[340px] max-w-[45%] shrink-0 border-l border-[var(--flux-line)] ${hidden ? 'hidden' : ''}`}>
        {t && data ? <TemplatePanel api={api} t={t} data={data} shelves={shelves} editor={ready ? editor : null} spot={spot} command={command} locked={locked} onTemplate={setT}
          onReplaced={(next) => { setT(next); setTurn((n) => n + 1); }} onHide={() => show(false)} /> : <p className="p-3 text-xs text-slate-500">Загружаю параметры…</p>}
      </div>
    </div>
  );
}
