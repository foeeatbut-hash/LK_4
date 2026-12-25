/**
 * «Бланки»: галерея шаблонов → для чего сделать → готовые файлы Word и Excel на диске.
 * Устройство — docs/methodology/03-programs/blanks.md.
 */
import React from 'react';
import { FileInput, FileSpreadsheet, FileText, Plus, Sparkles } from 'lucide-react';
import type { BlankData, BlankFormat, BlankTemplateView } from '../../office/blank/types';
import { openTemplate } from '../components/blanks/openTemplate';
import { blanksApi } from '../components/blanks/api';
import ChatDialog from '../components/blanks/ChatDialog';
import FillView from '../components/blanks/FillView';
import Gallery from '../components/blanks/Gallery';
import LinksView from '../components/blanks/LinksView';
import MadeView from '../components/blanks/MadeView';
import ContextMenu from '../components/ContextMenu';
import { Btn, Empty, SectionHead, Tabs } from '../components/ui';
import { can } from '../lib/permissions';
import { useStore } from '../store/store';
import { useToastStore } from '../store/toastStore';

type Tab = 'templates' | 'made' | 'links';
export default function BlanksScreen() {
  const project = useStore((s) => s.activeProject);
  if (!project) return <Empty title="Проект не выбран" text="Выберите проект справа внизу: шаблоны и данные у каждого проекта свои." />;
  return <Blanks key={project.id} projectId={project.id} />;
}

function Blanks({ projectId }: { projectId: string }) {
  const api = React.useMemo(() => blanksApi(projectId), [projectId]);
  const user = useStore((s) => s.user);
  const addToast = useToastStore((s) => s.addToast);
  const canEdit = can(user as any, 'blanks.manage');
  const [tab, setTab] = React.useState<Tab>('templates');
  const [list, setList] = React.useState<BlankTemplateView[] | null>(null);
  const [data, setData] = React.useState<BlankData | null>(null);
  const [failure, setFailure] = React.useState('');
  const [filling, setFilling] = React.useState('');
  const [menu, setMenu] = React.useState<{ x: number; y: number } | null>(null);
  const [chat, setChat] = React.useState(false);
  const [version, setVersion] = React.useState(0);
  const file = React.useRef<HTMLInputElement>(null);

  const load = React.useCallback(() => { api.list().then((l) => { setList(l); setFailure(''); }, (e) => setFailure(e.message)); }, [api]);
  const loadData = React.useCallback(() => { api.data().then(setData, (e) => setFailure(e.message)); }, [api]);
  React.useEffect(() => { load(); loadData(); }, [load, loadData]);
  React.useEffect(() => {
    let timer = 0;
    // Пачка сделанных документов даёт пачку событий: перечитываем один раз
    const changed = (e: Event) => { if ((e as CustomEvent).detail?.projectId !== projectId) return; clearTimeout(timer); timer = window.setTimeout(() => { load(); setVersion((n) => n + 1); }, 300); };
    const project = () => loadData();
    window.addEventListener('socket:blanks:changed', changed);
    window.addEventListener('socket:project:changed', project);
    window.addEventListener('focus', project);
    return () => { clearTimeout(timer); window.removeEventListener('socket:blanks:changed', changed); window.removeEventListener('socket:project:changed', project); window.removeEventListener('focus', project); };
  }, [projectId, load, loadData]);

  const shelves = React.useMemo(() => [...new Set((list || []).map((t) => t.shelf).filter(Boolean))], [list]);
  const start = async (make: () => Promise<BlankTemplateView>) => {
    try { const t = await make(); load(); openTemplate(t); } catch (e: any) { addToast(e.message, 'error'); }
  };
  // Кнопку могут нажать раньше, чем пришли данные проекта: тогда дождаться их, а не решить, что шкафов нет
  const blank = (format: BlankFormat) => void start(async () => {
    const { positions } = data || await api.data();
    return api.create({ format, rules: { mode: 'each', forClass: positions.some((p) => p.cls === 'ШКАФ') ? 'ШКАФ' : '' } });
  });
  const take = async (f: File | undefined) => { if (f) await start(async () => api.importFile(f.name, await f.arrayBuffer())); if (file.current) file.current.value = ''; };
  const create = (primary: boolean) => canEdit && <Btn tone={primary ? 'primary' : 'plain'} data-blank-create onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setMenu({ x: r.left, y: r.bottom + 2 }); }}><Plus />Создать шаблон</Btn>;
  const t = filling ? list?.find((x) => x.id === filling) : null;
  return (
    <div className="@container flex h-full min-h-0 flex-col" data-blanks>
      <SectionHead title="Бланки" actions={tab === 'templates' && !t && !!list?.length && create(true)}>
        <Tabs label="Разделы программы" value={tab} onChange={(v) => { setTab(v); setFilling(''); if (v !== 'made') loadData(); }} tabs={[{ value: 'templates', label: 'Шаблоны' }, { value: 'made', label: 'Сделанные документы' }, { value: 'links', label: 'Чем управляет шкаф' }]} />
      </SectionHead>
      {failure && <p role="alert" className="fx-error px-4 py-2">{failure}</p>}
      {tab === 'templates' && (t && data ? <FillView key={t.id} api={api} template={t} data={data} canEdit={canEdit} onBack={() => setFilling('')} onDone={() => setVersion((n) => n + 1)} />
        : list ? <Gallery api={api} list={list} data={data} canEdit={canEdit} onFill={setFilling} onChanged={load} create={create(true)} /> : !failure && <p className="p-4 text-xs text-slate-500">Загрузка…</p>)}
      {tab === 'made' && <MadeView api={api} version={version} />}
      {tab === 'links' && data && <LinksView api={api} data={data} canEdit={can(user as any, 'tags.manage')} onChanged={loadData} />}
      <input ref={file} type="file" accept=".docx,.xlsx" className="hidden" aria-label="Файл шаблона" onChange={(e) => void take(e.target.files?.[0])} />
      {menu && <ContextMenu {...menu} onClose={() => setMenu(null)} items={[
        { label: 'Пустой документ Word', icon: <FileText className="h-4 w-4" />, onClick: () => blank('word') },
        { label: 'Пустая таблица Excel', icon: <FileSpreadsheet className="h-4 w-4" />, onClick: () => blank('excel') },
        { label: 'Из готового файла…', icon: <FileInput className="h-4 w-4" />, separated: true, onClick: () => file.current?.click() },
        { label: 'По описанию через чат…', icon: <Sparkles className="h-4 w-4" />, onClick: () => setChat(true) },
      ]} />}
      {chat && <ChatDialog api={api} shelves={shelves} onClose={() => setChat(false)} onDone={(made) => { setChat(false); load(); addToast(`Шаблон «${made.name}» в галерее`, 'success'); }} />}
    </div>
  );
}
