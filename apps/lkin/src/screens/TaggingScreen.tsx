/**
 * Тегирование: правила присвоения тегов проекта. Схемы, справочники, стенд проверки,
 * изменения при смене версии, передача между проектами. Описание — docs/lkin/tagging.md.
 */
import React from 'react';
import { Btn, Empty, SectionHead, Tabs } from '../components/ui';
import { useStore } from '../store/store';
import { useTaggingStore } from '../store/taggingStore';
import { can } from '../lib/permissions';
import { useWindowTitle } from '../lib/paneTitle';
import '../tagging/tagging.css';
import { OverviewTab, type TabId } from '../components/tagging/OverviewTab';
import { SchemeBuilder } from '../components/tagging/SchemeBuilder';
import { DictionariesTab } from '../components/tagging/DictionariesTab';
import { StandTab } from '../components/tagging/StandTab';
import { ChangesTab } from '../components/tagging/ChangesTab';
import { TransferTab } from '../components/tagging/TransferTab';
import { useSearchParams } from 'react-router-dom';
import { InboxTab, type LkTab } from '../components/tagging/lk/InboxTab';
import { UnitsTab } from '../components/tagging/lk/UnitsTab';
import { XmlChangesTab } from '../components/tagging/lk/XmlChangesTab';
import { ReconcileTab } from '../components/tagging/lk/ReconcileTab';
import { IssueTab } from '../components/tagging/lk/IssueTab';
import { CodesTab } from '../components/tagging/lk/CodesTab';
import { JournalTab } from '../components/tagging/lk/JournalTab';
import { TagSearch } from '../components/tagging/lk/TagSearch';
import { loadState, type LkState } from '../components/tagging/lk/lkApi';
import { errorText } from '../tagging/api';
import NoProject from '../components/NoProject';
import { countOf } from '../lib/plural';

export default function TaggingScreen() {
  const project = useStore((s) => s.activeProject) as { id?: string; name?: string } | null;
  const user = useStore((s) => s.user);
  const { overview, loading, error, load, reload } = useTaggingStore();
  const [tab, setTab] = React.useState<TabId>('overview');
  const [schemeId, setSchemeId] = React.useState('');
  // Верхний уровень — путь тега по макету (Входящие → Установки → Изменения XML → Сверка → Выдача);
  // прежние вкладки правил (схемы, справочники, стенд) — под «Схемы и стенд»
  const [params, setParams] = useSearchParams();
  const [top, setTop] = React.useState<LkTab>((params.get('tab') as LkTab) || 'inbox');
  const [focusId, setFocusId] = React.useState(params.get('position') || '');
  // Повторный переход к той же позиции (поиск, «Открыть в Тегировании») тоже её выделяет
  const [focusNonce, setFocusNonce] = React.useState(0);
  const [lkState, setLkState] = React.useState<LkState | null>(null);
  const [lkError, setLkError] = React.useState('');
  const [lkVersion, setLkVersion] = React.useState(0);
  useWindowTitle(project?.name ? `Тегирование — ${project.name}` : 'Тегирование');
  const projectId = project?.id || '';

  React.useEffect(() => { if (projectId) void load(projectId); }, [projectId, load]);
  // Состояние внутреннего реестра; ответ про прежний проект не ложится поверх нового
  const lkProject = React.useRef(projectId);
  lkProject.current = projectId;
  const reloadLk = React.useCallback(async () => {
    if (!projectId) return;
    const asked = projectId;
    try { const st = await loadState(asked); if (lkProject.current === asked) { setLkState(st); setLkError(''); setLkVersion((v) => v + 1); } } catch (e) { if (lkProject.current === asked) setLkError(errorText(e)); }
  }, [projectId]);
  React.useEffect(() => { setLkState(null); void reloadLk(); }, [reloadLk]);
  // Адрес ?tab=units&position=<id> (из «Оборудования», «Входящих»): раздел может быть уже открыт —
  // читаем параметры при каждом их появлении, затем гасим
  React.useEffect(() => {
    if (!params.get('tab') && !params.get('position')) return;
    const tab = params.get('tab') as LkTab | null;
    const position = params.get('position');
    if (tab) setTop(tab);
    if (position) { setFocusId(position); setFocusNonce((n) => n + 1); }
    const next = new URLSearchParams(params); next.delete('tab'); next.delete('position'); setParams(next, { replace: true });
  }, [params]);
  const gotoLk = (t: LkTab, positionId?: string) => { if (positionId) { setFocusId(positionId); setFocusNonce((n) => n + 1); } setTop(t); };

  const perms = {
    scheme: can(user as never, 'tagging.scheme'), publish: can(user as never, 'tagging.publish'),
    edit: can(user as never, 'tagging.edit'), override: can(user as never, 'tagging.override'), migrate: can(user as never, 'tagging.migrate'),
  };
  const goto = (t: TabId, id?: string) => { if (id) setSchemeId(id); setTab(t); };

  if (!projectId) return <div className="fx-page tg-root"><SectionHead title="Тегирование" /><div className="flex-1 min-h-0"><NoProject what="Тегирование" /></div></div>;
  if (!can(user as never, 'tagging.view')) return <div className="fx-page tg-root"><SectionHead title="Тегирование" /><div className="p-4"><Empty title="Нет доступа" text="Раздел открывается по праву «Просмотр правил тегов»: попросите руководителя выдать его." /></div></div>;

  const tabs = [
    { value: 'overview' as TabId, label: 'Обзор' }, { value: 'schemes' as TabId, label: 'Схемы', count: overview?.schemes.filter((s) => !s.archived).length },
    { value: 'dicts' as TabId, label: 'Справочники', count: overview?.dictionaries.length }, { value: 'stand' as TabId, label: 'Стенд', count: overview?.counts.items },
    { value: 'changes' as TabId, label: 'Изменения' }, { value: 'transfer' as TabId, label: 'Передача' },
  ];

  const live = lkState?.positions.filter((p) => p.status !== 'void') || [];
  const topTabs = [
    { value: 'inbox' as LkTab, label: 'Входящие', count: lkState ? lkState.summary.errors + live.filter((p) => p.level === 'unit' && live.some((x) => x.unitNo === p.unitNo && !x.approvedAt)).length : undefined },
    { value: 'units' as LkTab, label: 'Установки', count: lkState ? live.filter((p) => p.level === 'unit').length : undefined },
    { value: 'xml' as LkTab, label: 'Изменения XML' }, { value: 'reconcile' as LkTab, label: 'Сверка' }, { value: 'issue' as LkTab, label: 'Выдача' },
    { value: 'codes' as LkTab, label: 'Коды и правила' }, { value: 'journal' as LkTab, label: 'Журнал' }, { value: 'rules' as LkTab, label: 'Схемы и стенд' },
  ];
  const lkBody = () => {
    if (lkError && !lkState) return <div className="p-4"><div className="tg-issue" data-sev="error">{lkError}<Btn size="sm" className="ml-2" onClick={() => void reloadLk()}>Повторить</Btn></div></div>;
    if (!lkState) return <div className="p-4">{Array.from({ length: 6 }, (_, n) => <div key={n} className="tg-skeleton" />)}</div>;
    const onChanged = () => { void reloadLk(); };
    return (
      <div className="flex flex-col flex-1 min-h-0">
        {top === 'inbox' && <InboxTab projectId={projectId} version={lkVersion} goto={gotoLk} />}
        {top === 'units' && <UnitsTab projectId={projectId} state={lkState} canEdit={perms.edit} onChanged={onChanged} focusId={focusId} focusNonce={focusNonce} />}
        {top === 'xml' && <XmlChangesTab projectId={projectId} version={lkVersion} canEdit={perms.edit} onChanged={onChanged} />}
        {top === 'reconcile' && <ReconcileTab projectId={projectId} state={lkState} canEdit={perms.edit} canApply={perms.migrate} onChanged={onChanged} gotoIssue={() => setTop('issue')} />}
        {top === 'issue' && <IssueTab projectId={projectId} state={lkState} version={lkVersion} canEdit={perms.edit} onChanged={onChanged} goto={gotoLk} />}
        {top === 'codes' && <CodesTab projectId={projectId} state={lkState} canEdit={perms.scheme} onChanged={onChanged} />}
        {top === 'journal' && <JournalTab projectId={projectId} version={lkVersion} />}
      </div>
    );
  };

  return (
    <div className="fx-page tg-root">
      <SectionHead title="Тегирование" count={lkState ? countOf(live.length, 'тег') : ''} actions={<TagSearch projectId={projectId} onOpen={(id) => gotoLk('units', id)} />}>
        <Tabs<LkTab> label="Разделы" value={top} onChange={setTop} tabs={topTabs} />
      </SectionHead>
      {top !== 'rules' && lkBody()}
      {top === 'rules' && <div className="px-3 pt-1"><Tabs<TabId> label="Правила схем" value={tab} onChange={setTab} tabs={tabs} /></div>}
      {top === 'rules' && loading && !overview && <div className="p-4">{Array.from({ length: 6 }, (_, n) => <div key={n} className="tg-skeleton" />)}</div>}
      {top === 'rules' && error && !overview && <div className="p-4"><div className="tg-issue" data-sev="error">{error}<Btn size="sm" className="ml-2" onClick={() => load(projectId)}>Повторить</Btn></div></div>}
      {top === 'rules' && overview && (
        <div className="flex flex-col flex-1 min-h-0">
          {tab === 'overview' && <div className="fx-page-body"><OverviewTab projectId={projectId} overview={overview} perms={perms} goto={goto} onChanged={reload} /></div>}
          {tab === 'schemes' && <SchemeBuilder projectId={projectId} schemes={overview.schemes} perms={perms} initialId={schemeId} onChanged={() => { void reload(); void useTaggingStore.getState().reloadDicts(); }} />}
          {tab === 'dicts' && <DictionariesTab projectId={projectId} overview={overview} perms={perms} onChanged={reload} />}
          {tab === 'stand' && <StandTab projectId={projectId} overview={overview} perms={perms} onChanged={reload} />}
          {tab === 'changes' && <ChangesTab projectId={projectId} overview={overview} perms={perms} onChanged={reload} />}
          {tab === 'transfer' && <div className="fx-page-body"><TransferTab projectId={projectId} overview={overview} canEdit={perms.scheme} onChanged={reload} /></div>}
        </div>
      )}
    </div>
  );
}
