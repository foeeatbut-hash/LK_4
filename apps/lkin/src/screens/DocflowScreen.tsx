import { OFFICE_LINKS } from '../lib/officeLinks';
import React from 'react';
import { useSearchParams } from 'react-router-dom';
import { SectionHead, Tabs } from '../components/ui';
import VdrPanel from '../components/vdr/VdrPanel';
import OfficeSidePanel from '../components/office/OfficeSidePanel';
import ReconcileTab from '../components/docflow/ReconcileTab';
import DocflowSettings from '../components/docflow/DocflowSettings';
import DocflowTags from '../components/docflow/DocflowTags';
import { can, hasAdminRole } from '../lib/permissions';
import { useAppContext } from '../store/policyStore';
import NoProject from '../components/NoProject';
import { useStore } from '../store/store';
import { useToastStore } from '../store/toastStore';

// Вкладки «Выпуски» нет (решение владельца 20.12.2026): пакетов и номеров
// выпуска нет, история выпусков документа — в карточке строки реестра.
// Старый адрес ?tab=issues открывает Реестр.
type Tab = 'registry' | 'tags' | 'reconcile' | 'settings';
const tabs: { value: Tab; label: string }[] = [
  { value: 'registry', label: 'Реестр' },
  { value: 'tags', label: 'По тегам' },
  { value: 'reconcile', label: 'Сверка с папкой' },
  { value: 'settings', label: 'Настройки' },
];

export default function DocflowScreen() {
  const { user } = useAppContext();
  const project = useStore(s => s.activeProject);
  const { addToast } = useToastStore();
  const [searchParams, setSearchParams] = useSearchParams();
  // Документ строки реестра в панели «Офис» справа (решение владельца 20.12.2026, п. 9)
  const [officeRow, setOfficeRow] = React.useState<{ id: string; title: string } | null>(null);
  const requested = searchParams.get('tab');
  const tab: Tab = tabs.find(t => t.value === requested)?.value || 'registry';
  const setTab = (value: Tab) => {
    const next = new URLSearchParams(searchParams);
    next.set('tab', value);
    setSearchParams(next, { replace: true });
  };
  if (!project) return <NoProject what="Документооборот" />;
  return (
    <div className="fx-page @container">
      <SectionHead title="Документооборот">
        <Tabs label="Вкладки документооборота" value={tab} onChange={setTab} tabs={tabs} />
      </SectionHead>
      {tab === 'registry' ? (
        <div className="flex-1 min-h-0 flex">
          <div className="flex-1 min-w-0 overflow-y-auto"><VdrPanel onOffice={OFFICE_LINKS ? setOfficeRow : undefined} /></div>
          {officeRow && <div className="w-[440px] max-w-[50%] shrink-0 min-h-0"><OfficeSidePanel key={officeRow.id} projectId={project.id} program="docflow" objectId={officeRow.id} objectLabel={officeRow.title} docTypes={[]} onClose={() => setOfficeRow(null)} /></div>}
        </div>
      )
        : tab === 'tags' ? <DocflowTags key={project.id} projectId={project.id} />
        : tab === 'settings' ? <div className="flex-1 min-h-0 overflow-hidden"><DocflowSettings projectId={project.id} canEdit={can(user, 'docflow.settings')} isAdmin={hasAdminRole(user)} addToast={addToast} /></div>
          : <div className="flex-1 min-h-0 overflow-hidden"><ReconcileTab projectId={project.id} /></div>}
    </div>
  );
}
