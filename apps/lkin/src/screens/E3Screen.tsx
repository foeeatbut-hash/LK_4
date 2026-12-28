/**
 * E3 — всё, что уходит в E3.series: файлы JSON и книга атрибутов, а также каталоги и настройки, из которых
 * они собираются. Больше ниоткуда в программе JSON не выгружается.
 *
 * Данные проекта читаются один раз (`useE3Project`): «Выгрузка», «Настройки» и «Нет данных» видят одно и то же.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import SectionErrorBoundary from '../components/SectionErrorBoundary';
import E3AttributesPanel from '../components/e3/E3AttributesPanel';
import E3ExportTab from '../components/e3/E3ExportTab';
import E3GapsTab from '../components/e3/E3GapsTab';
import { jumpFor, type E3Jump } from '../components/e3/e3Jump';
import E3ProjectTable from '../components/e3/E3ProjectTable';
import E3SettingsTab from '../components/e3/E3SettingsTab';
import E3SolutionsTab from '../components/e3/E3SolutionsTab';
import { useE3Project } from '../components/e3/useE3Project';
import type { GapWhere } from '../../e3/gaps';
import { gapCount } from '../../e3/gaps';
import NoProject from '../components/NoProject';
import { SectionHead, Tabs } from '../components/ui';
import { can } from '../lib/permissions';
import { catalogService } from '../services/catalogService';
import { useStore } from '../store/store';
import { useToastStore } from '../store/toastStore';

type Tab = 'export' | 'solutions' | 'project' | 'book' | 'settings' | 'gaps';

export default function E3Screen() {
  const project = useStore((s) => s.activeProject);
  const mayEdit = can(useStore((s) => s.user) as any, 'e3.export');
  const say = useToastStore((s) => s.addToast);
  // Адрес `?position=…` открывает окно сразу на нужном узле
  const [params] = useSearchParams();
  const focus = params.get('position') || '';
  const [tab, setTab] = useState<Tab>('export');
  // Переход из «Нет данных»: вкладка, раздел и запись; принявшая панель гасит его
  const [jump, setJump] = useState<E3Jump | null>(null);
  const jumps = useRef(0);
  const done = useCallback(() => setJump(null), []);
  const pick = (t: Tab) => { setJump(null); setTab(t); };
  const open = (where: GapWhere) => { const j = jumpFor(where, ++jumps.current); setJump(j); setTab(j.tab); };
  const id = project?.id || '';
  const data = useE3Project(id);
  useEffect(() => { if (focus) setTab('export'); }, [focus]);
  // Каталог решений и справочник атрибутов общие для всех проектов: права те же, что у «Каталога»
  const [rights, setRights] = useState({ edit: false, import: false });
  useEffect(() => {
    let alive = true;
    catalogService.rights().then((r) => { if (alive) setRights(r); }).catch(() => { /* без прав каталоги открыты только для чтения */ });
    return () => { alive = false; };
  }, []);

  const link = { jump, done };
  return <SectionErrorBoundary title="E3"><div className="fx-page">
    <SectionHead title={project ? `E3 · ${project.name}` : 'E3'}>
      <Tabs label="Разделы E3" value={tab} onChange={pick} tabs={[
        { value: 'export', label: 'Выгрузка' }, { value: 'solutions', label: 'Решения' },
        { value: 'project', label: 'Атрибуты проекта' }, { value: 'book', label: 'Справочник атрибутов' }, { value: 'settings', label: 'Настройки' },
        { value: 'gaps', label: 'Нет данных', count: data.ready ? gapCount(data.gaps) : undefined, title: 'Где не хватает данных: каталог решений, справочник атрибутов, оборудование проекта' },
      ]} />
    </SectionHead>
    <div className="min-h-0 flex-1">
      {tab === 'solutions' ? <E3SolutionsTab rights={rights} jump={jump} done={done} />
        : tab === 'book' ? <div className="h-full p-3"><E3AttributesPanel rights={rights} jump={link} /></div>
        : tab === 'gaps' ? <E3GapsTab gaps={data.gaps} ready={data.ready} error={data.error} hasProject={!!project} loadedAt={data.loadedAt} onOpen={open} />
        : !project ? <NoProject what={tab === 'export' ? 'Выгрузка в E3' : tab === 'settings' ? 'Настройки выгрузки' : 'Атрибуты проекта'} />
        : tab === 'project' ? <E3ProjectTable key={id} projectId={id} projectName={project.name} onOpenBook={() => pick('book')} say={say} jump={link} />
        : tab === 'settings' ? <E3SettingsTab key={`${id}:${data.ready}`} data={data} projectId={id} mayEdit={mayEdit} />
        : <E3ExportTab key={id} data={data} projectId={id} projectName={project.name} mayEdit={mayEdit} focusId={focus} jump={link} onOpenSolutions={() => pick('solutions')} />}
    </div>
  </div></SectionErrorBoundary>;
}
