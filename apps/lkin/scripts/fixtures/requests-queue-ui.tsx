import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import '../../src/index.css';
import { QueueTab, type QueueCard, type QueueFilter, type EngineerOption } from '../../src/screens/requests/QueueTab';

const ITEMS: QueueCard[] = [
  {
    requestId: 'req-1',
    code: 'З-2026-041',
    title: 'Приточная система П1–П4',
    projectId: 'prj-1',
    projectName: 'Производственно-логистический комплекс «Северная долина», корпус 4Б',
    orgId: 'org-1',
    orgName: 'ООО «ПромВентПроект»',
    region: 'Москва',
    status: 'submitted',
    turn: 'veza',
    sla: { stage: 'accept', state: 'active', band: 'red', remainingWorkingMs: -3600000, deadlineUtc: '2026-12-03T11:00:00Z' } as any,
    assignedStaffId: null,
    assignedStaffName: null,
    positionCounts: { queued: 3, corrected: 1 },
    classes: ['fan'],
    allowed: ['accept', 'assign'],
  },
  {
    requestId: 'req-2',
    code: 'З-2026-042',
    title: 'Клапаны дымоудаления',
    projectId: 'prj-2',
    projectName: 'Многофункциональный медицинский центр им. Пирогова, блок А',
    orgId: 'org-2',
    orgName: 'АО «ИнжСистемы Северо-Запад»',
    region: 'Санкт-Петербург',
    status: 'accepted',
    turn: 'veza',
    sla: { stage: 'result', state: 'active', band: 'yellow', remainingWorkingMs: 12000000, deadlineUtc: '2026-12-04T14:00:00Z' } as any,
    assignedStaffId: 'eng-1',
    assignedStaffName: 'Орлов Д. С.',
    positionCounts: { in_review: 2, verified: 4 },
    classes: ['valve'],
    allowed: ['assign'],
  },
  {
    requestId: 'req-3',
    code: 'З-2026-043',
    title: 'Воздухонагреватели В1',
    projectId: 'prj-3',
    projectName: 'Реконструкция цеха №7, корпус механической обработки',
    orgId: 'org-3',
    orgName: 'ГК «УралПроектСтрой»',
    region: 'Екатеринбург',
    status: 'waiting_designer',
    turn: 'designer',
    sla: { stage: 'result', state: 'paused', band: 'green', remainingWorkingMs: 28800000, deadlineUtc: '2026-12-05T14:00:00Z' } as any,
    assignedStaffId: 'eng-2',
    assignedStaffName: 'Цыбуковский Антон',
    positionCounts: { verified: 5 },
    classes: ['heater'],
    allowed: ['accept', 'assign'],
  },
];

const ENGINEERS: EngineerOption[] = [
  { staffId: 'eng-1', name: 'Орлов Д. С.', activeCount: 3 },
  { staffId: 'eng-2', name: 'Цыбуковский Антон', activeCount: 1 },
];

function FixtureApp() {
  const [filter, setFilter] = useState<QueueFilter>('all');
  const [eqClass, setEqClass] = useState('');
  const [query, setQuery] = useState('');
  return (
    <div className="flex h-screen w-screen flex-col bg-[var(--flux-bg)] text-[var(--flux-text)]">
      <QueueTab
        items={ITEMS}
        loading={false}
        offline={false}
        filter={filter}
        onFilterChange={setFilter}
        eqClass={eqClass}
        onClassChange={setEqClass}
        query={query}
        onQueryChange={setQuery}
        canCoordinate={true}
        engineers={ENGINEERS}
        newIds={new Set(['req-1'])}
        onOpen={() => {}}
        onAccept={async () => {}}
        onAssign={async () => {}}
      />
    </div>
  );
}

const el = document.getElementById('root');
if (el) createRoot(el).render(<FixtureApp />);
