/**
 * «Оборудование»: установки проекта, их состав, характеристики и теги.
 *
 * Здесь только окно: проект, права, связь с базой и соседями. Сам экран рисует
 * equipment/engine.js. Устройство — docs/methodology/03-programs/equipment.md.
 */
import React from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import type { OwnerRow } from '../../equipment/units/docs';
import { unpack } from '../../equipment/units/wire';
import { Btn, Empty } from '../components/ui';
import { guardClose } from '../lib/closeGuard';
import { usePaneId } from '../lib/paneTitle';
import { can } from '../lib/permissions';
import { getPref, setPref } from '../lib/userPrefs';
import { useProductLibrary } from '../store/productStore';
import { useProjectTags } from '../store/projectTags';
import { useStore } from '../store/store';
import { useToastStore } from '../store/toastStore';
import { useWindowStore } from '../store/windowStore';
import { mountEquipment, type EquipmentJob, type EquipmentView } from './equipment/engine';
import css from './equipment/equipment.css?inline';
import { MARKUP } from './equipment/markup';

class SaveError extends Error { constructor(message: string, public status: number) { super(message); } }
async function call(url: string, body?: unknown): Promise<any> {
  let res: Response;
  try {
    res = await fetch(url, body === undefined ? undefined : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  } catch { throw new SaveError('LK-in на этом компьютере не отвечает', 0); }
  const d = await res.json().catch(() => null);
  if (!res.ok) throw new SaveError(String(d?.error || `Сервер ответил ${res.status}`), res.status);
  return d;
}

export default function EquipmentScreen() {
  const project = useStore((s) => s.activeProject);
  if (!project) return <Empty title="Проект не выбран" text="Выберите проект справа внизу: оборудование у каждого проекта своё." />;
  return <Loader key={project.id} projectId={project.id} code={String((project as any).code || '')} />;
}

function Loader({ projectId, code }: { projectId: string; code: string }) {
  const url = `/api/projects/${encodeURIComponent(projectId)}/equipment`;
  const [rows, setRows] = React.useState<OwnerRow[] | null>(null);
  const [failure, setFailure] = React.useState('');
  const load = React.useCallback(() => { setFailure(''); call(url).then((d) => setRows(unpack(d)), (e) => setFailure(e.message)); }, [url]);
  React.useEffect(load, [load]);
  if (failure) return <Empty title="Не удалось открыть оборудование" text={failure}><Btn onClick={load}>Повторить</Btn></Empty>;
  return rows ? <View rows={rows} url={url} projectId={projectId} code={code} /> : <Empty title="Загружаю…" />;
}

function View({ rows, url, projectId, code }: { rows: OwnerRow[]; url: string; projectId: string; code: string }) {
  const user = useStore((s) => s.user) as any;
  const canEdit = can(user, 'equipment.manage'), canImport = canEdit && can(user, 'equipment.import');
  const addToast = useToastStore((s) => s.addToast);
  const navigate = useNavigate();
  const paneId = usePaneId();
  const [params, setParams] = useSearchParams();
  const host = React.useRef<HTMLDivElement>(null);
  const view = React.useRef<EquipmentView | null>(null);
  const tags = useProjectTags(projectId), lib = useProductLibrary(projectId);
  const near = React.useRef({ tags, lib, navigate });
  near.current = { tags, lib, navigate };

  // Данные меняются внутри, окно пересоздаётся только для другого проекта или с другими правами
  const start = React.useRef(rows);
  React.useEffect(() => {
    const el = host.current!;
    const root = el.shadowRoot || el.attachShadow({ mode: 'open' });
    root.innerHTML = `<style>${css}</style><div class="eq">${MARKUP}</div>`;
    const stop = new AbortController();
    const dark = () => { el.style.colorScheme = document.documentElement.classList.contains('dark') ? 'dark' : 'light'; };
    dark();
    const theme = new MutationObserver(dark);
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    const read = async (keys: string[] | null) => unpack(await call(keys ? `${url}?keys=${encodeURIComponent(keys.join(','))}` : url));
    const prefKey = (name: string) => (name === 'last' ? `equipment.last.${projectId}` : `equipment.${name}`);
    const v = mountEquipment({
      host: el, root, frame: root.querySelector('.eq')!, signal: stop.signal, project: { id: projectId, code }, rows: start.current, canEdit, canImport,
      active: () => {
        if (!paneId.startsWith('win:')) return true;
        const { windows, desk } = useWindowStore.getState();
        const shown = windows.filter((w) => !w.minimized && w.desk === desk);
        return !!shown.length && shown.reduce((a, b) => (b.z > a.z ? b : a)).id === paneId.slice(4);
      },
      pref: (name, value) => (value === undefined ? getPref(prefKey(name), null) : setPref(prefKey(name), value)),
      save: (job: EquipmentJob) => call(`${url}/changes`, job),
      read, fail: (message) => addToast(message, 'error'),
      tags: () => near.current.tags, lib: () => near.current.lib,
      openTag: (posId) => near.current.navigate(`/registry?pos=${encodeURIComponent(posId)}`),
    });
    view.current = v;
    const changed = (e: Event) => { const d = (e as CustomEvent).detail; if (d?.projectId === projectId) v.changed(d); };
    // Пока связи не было, события могли пройти мимо
    const back = () => v.resync();
    window.addEventListener('socket:equipment:changed', changed);
    window.addEventListener('online', back);
    const leave = (e: BeforeUnloadEvent) => { if (v.unsaved()) e.preventDefault(); };
    window.addEventListener('beforeunload', leave);
    const unguard = guardClose(paneId.startsWith('win:') ? paneId.slice(4) : '', () => {
      if (!v.unsaved()) return true;
      addToast('Правки ещё не записаны в базу. Окно можно закрыть, когда вернётся связь', 'error');
      return false;
    });
    return () => { stop.abort(); theme.disconnect(); unguard(); view.current = null; window.removeEventListener('socket:equipment:changed', changed); window.removeEventListener('online', back); window.removeEventListener('beforeunload', leave); };
  }, [projectId, code, url, canEdit, canImport, paneId, addToast]);

  React.useEffect(() => { view.current?.tags(); }, [tags]);
  React.useEffect(() => { view.current?.catalog(); }, [lib]);

  // Ссылка из другой программы: ?pos=<номер позиции>; прежние имена остались в старых сообщениях и документах
  const want = params.get('pos') || params.get('element') || params.get('elementId') || params.get('component') || params.get('system') || '';
  React.useEffect(() => {
    if (!want || !view.current) return;
    if (!view.current.open(want)) addToast('Этой позиции в «Оборудовании» нет', 'info');
    setParams({}, { replace: true });
  }, [want, addToast, setParams]);

  return <div ref={host} style={{ width: '100%', height: '100%', overflow: 'hidden' }} />;
}
