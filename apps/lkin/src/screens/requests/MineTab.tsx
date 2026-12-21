import React, { useMemo } from 'react';
import { QueueTab, type EngineerOption, type QueueCard } from './QueueTab';

interface Props {
  items: QueueCard[]; loading: boolean; offline: boolean;
  eqClass: string; onClassChange: (c: string) => void;
  query: string; onQueryChange: (q: string) => void;
  canCoordinate: boolean; engineers: EngineerOption[]; newIds: ReadonlySet<string>;
  onOpen: (id: string) => void; onAccept: (id: string) => Promise<void>;
  onAssign: (id: string, staff: EngineerOption) => Promise<void>;
}

export function MineTab(props: Props) {
  const inReviewTotal = useMemo(() => props.items.reduce((acc, r) => acc + (r.positionCounts.in_review ?? 0), 0), [props.items]);
  return (
    <div className="flex flex-col flex-1 min-h-0">
      {inReviewTotal > 0 && (
        <div className="px-4 py-1.5 text-xs text-[var(--flux-text-muted)] border-b border-[var(--flux-line)] bg-[var(--flux-bg)] tabular-nums">
          Позиций в проверке у меня: <span className="font-medium text-[var(--flux-text)]">{inReviewTotal}</span>
        </div>
      )}
      <QueueTab {...props} filter="mine" onFilterChange={() => {}} hideFilterBar emptyText="У вас нет назначенных заявок" />
    </div>
  );
}
