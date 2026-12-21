import React, { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { bundledModules } from '../../modules/bundled';
import { useInstalledModules } from '../workspace/installedSections';
import type { LaunchContext } from '../../modules/contract';
import { useStore } from '../store/store';
import { createModuleReadCycle } from '../services/moduleDataService';
import { CONTRACT_VERSION } from '../../modules/contract';
import ModuleFrame from '../components/modules/ModuleFrame';

/**
 * Окно встроенной программы (modules/bundled). Магазина и программ из
 * разработки нет: запускается только то, что собрано вместе с сервером.
 */
export default function ModuleHost() {
  const location = useLocation();
  const project = useStore(state => state.activeProject);
  const user = useStore(state => state.user);
  const theme = useStore(state => state.theme);
  // Разделы программ (installedSections) магазином больше не пополняются, но реестр оставлен:
  // в него записывают программы стенды проверок окон
  const installed = useInstalledModules();
  const bundled = bundledModules.find(item => location.pathname === `/module/${item.id}`)
    || installed.find(item => location.pathname === `/module/${item.manifest.id}`)?.manifest as typeof bundledModules[number] | undefined;
  return <ModuleHostSession key={`${location.pathname}:${user?.id || ''}`} manifest={bundled} location={location} project={project} theme={theme} />;
}

function ModuleHostSession({ manifest: current, location, project, theme }: {
  manifest: typeof bundledModules[number] | undefined; location: ReturnType<typeof useLocation>;
  project: ReturnType<typeof useStore.getState>['activeProject']; theme: string;
}) {
  // Манифест остаётся прежним, пока человек не решит прервать расчёт.
  const [running, setRunning] = useState(current);
  const [generation, setGeneration] = useState(0);
  useEffect(() => { if (!running && current) setRunning(current); }, [current, running]);
  const manifest = running || current;
  if (!manifest) return <div className="fx-empty"><div className="fx-empty-title">Модуль недоступен</div></div>;
  if (manifest.contractVersion > CONTRACT_VERSION) return <div className="fx-empty"><div className="fx-empty-title">Обновите программу</div><div className="fx-empty-text">Этой программе нужен более новый формат, чем понимает эта версия.</div></div>;
  const params = new URLSearchParams(location.search);
  const entry = params.get('entry');
  const matchesProject = params.get('projectId') === project?.id;
  // Окно программы-страницы: какая страница пакета и с какими параметрами (flux.windows.open); чужие имена отбрасываются
  const asked = params.get('page') || 'index.html';
  const page = manifest.ui === 'page' && (asked === 'index.html' || (manifest.pages || []).includes(asked)) ? asked : 'index.html';
  let windowParams: Record<string, unknown> = {};
  try { const raw = JSON.parse(params.get('params') || '{}'); if (raw && typeof raw === 'object' && !Array.isArray(raw)) windowParams = raw; } catch (_) { /* адрес правил вручную */ }
  const context: LaunchContext = { projectId: project?.id || null,
    entry: matchesProject && (entry === 'equipment' || entry === 'tag') && manifest.entries.includes(entry) ? entry : 'start',
    entityId: matchesProject ? params.get('entityId') : null };
  return <div data-running-module={manifest.id} data-running-version={manifest.version}
    data-running-api={String(manifest.contractVersion)} data-running-developer={manifest.author} data-running-name={manifest.name}
    className="flex h-full min-h-0 flex-col text-[var(--flux-text)] bg-[var(--flux-surface)]">
    <div className="fx-head shrink-0"><h1 className="fx-head-title">{manifest.name}</h1><span className="fx-head-count">{manifest.version}</span>
      {current && current.version !== manifest.version && <div className="fx-head-acts"><button className="fx-btn" onClick={() => {
        setRunning(current); setGeneration(value => value + 1);
      }}>Вышла версия {current.version} — Перезапустить</button></div>}
    </div>
    <ModuleFrame key={`${manifest.id}:${manifest.version}:${generation}:${page}`} page={page} windowParams={windowParams} windowTitle={manifest.ui === 'page' ? (params.get('title') || '').slice(0, 80) : ''} manifest={manifest} channel={undefined} context={context} theme={theme}
      createReadCycle={() => createModuleReadCycle(context)} />
  </div>;
}
