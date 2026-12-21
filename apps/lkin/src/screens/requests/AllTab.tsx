import React, { useState } from 'react';
import { REQUEST_EXTERNAL_LABELS, REQUEST_STATUSES, type RequestStatus } from '@veza/core';
import { Download, Search } from 'lucide-react';
import { SlaBar, type StaffSlaView } from './SlaBar';
import { STATUS_LABELS } from './QueueTab';

export interface RegistryRequestRow {
  id: string; code: string; title: string; projectId: string; projectName: string;
  orgId: string; orgName: string; status: RequestStatus; externalLabel?: string;
  assignedStaffId: string | null; assignedStaffName: string | null; sla: StaffSlaView; updatedAt?: string;
}

export interface AllFilters { status: string; org: string; engineer: string; from: string; to: string; q: string; page: number }

interface Props {
  items: RegistryRequestRow[]; total: number; pageSize: number; loading: boolean;
  filters: AllFilters; onFiltersChange: (next: Partial<AllFilters>) => void; onOpen: (id: string) => void;
}

export function AllTab({ items, total, pageSize, loading, filters, onFiltersChange, onOpen }: Props) {
  const [exporting, setExporting] = useState(false);
  const totalPages = Math.max(1, Math.ceil(total / Math.max(1, pageSize)));

  const exportXlsx = async () => {
    setExporting(true);
    try {
      const XLSX = await import('xlsx');
      const rows = items.map((r) => ({
        Номер: r.code || r.id, Проект: r.projectName || r.title, Организация: r.orgName,
        Статус: STATUS_LABELS[r.status] ?? r.status, 'Как видит проектировщик': r.externalLabel || REQUEST_EXTERNAL_LABELS[r.status],
        Инженер: r.assignedStaffName || 'Не назначен', Срок: r.sla.deadlineUtc ?? '',
      }));
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), 'Заявки');
      XLSX.writeFile(wb, `Заявки_стр_${filters.page}.xlsx`);
    } finally { setExporting(false); }
  };

  return (
    <div className="flex flex-col flex-1 min-h-0">
      <div className="fx-tools flex items-center gap-2 flex-wrap px-4 border-b border-[var(--flux-line)]">
        <select className="fx-input h-7 w-40" value={filters.status} onChange={(e) => onFiltersChange({ status: e.target.value, page: 1 })} aria-label="Статус">
          <option value="">Все статусы</option>
          {REQUEST_STATUSES.map((st) => <option key={st} value={st}>{STATUS_LABELS[st]}</option>)}
        </select>
        <input className="fx-input h-7 w-40" placeholder="Организация" value={filters.org} onChange={(e) => onFiltersChange({ org: e.target.value, page: 1 })} />
        <input className="fx-input h-7 w-36" placeholder="Инженер (ID)" value={filters.engineer} onChange={(e) => onFiltersChange({ engineer: e.target.value, page: 1 })} />
        <input type="date" className="fx-input h-7 w-36" value={filters.from} onChange={(e) => onFiltersChange({ from: e.target.value, page: 1 })} aria-label="С даты" />
        <input type="date" className="fx-input h-7 w-36" value={filters.to} onChange={(e) => onFiltersChange({ to: e.target.value, page: 1 })} aria-label="По дату" />
        <div className="relative flex-1 min-w-[150px] max-w-xs">
          <Search className="w-3.5 h-3.5 absolute left-2 top-1/2 -translate-y-1/2 text-[var(--flux-text-muted)]" />
          <input className="fx-input h-7 w-full pl-7" placeholder="Поиск" value={filters.q} onChange={(e) => onFiltersChange({ q: e.target.value, page: 1 })} />
        </div>
        <button type="button" className="fx-btn fx-btn-sm ml-auto" disabled={exporting || items.length === 0} onClick={() => void exportXlsx()}>
          <Download className="w-3.5 h-3.5 mr-1" />Выгрузить .xlsx
        </button>
      </div>
      <div className="flex-1 min-h-0 overflow-auto">
        {loading && items.length === 0 ? (
          <div className="p-4 flex flex-col gap-2">{Array.from({ length: 6 }).map((_, i) => <div key={i} className="h-8 rounded bg-[var(--flux-sel)] animate-pulse" />)}</div>
        ) : items.length === 0 ? (
          <div className="fx-empty py-16"><div className="fx-empty-title">Заявки не найдены</div></div>
        ) : (
          <table className="fx-table w-full">
            <thead><tr><th className="w-28">Срок</th><th className="w-28">Номер</th><th>Проект и организация</th><th className="w-40">Статус</th><th className="w-44">Инженер</th></tr></thead>
            <tbody>
              {items.map((row) => (
                <tr key={row.id} onClick={() => onOpen(row.id)} className="cursor-pointer">
                  <td><SlaBar sla={row.sla} /></td>
                  <td className="font-mono text-xs">{row.code || row.id}</td>
                  <td className="max-w-[280px]"><div className="truncate" title={row.projectName || row.title}>{row.projectName || row.title}</div><div className="truncate text-xs text-[var(--flux-text-muted)]" title={row.orgName}>{row.orgName}</div></td>
                  <td><div>{STATUS_LABELS[row.status] ?? row.status}</div><div className="text-[11px] text-[var(--flux-text-muted)] truncate">{row.externalLabel || REQUEST_EXTERNAL_LABELS[row.status]}</div></td>
                  <td className="truncate whitespace-nowrap text-[var(--flux-text-muted)]" title={row.assignedStaffName || 'Не назначен'}>{row.assignedStaffName || 'Не назначен'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <div className="flex items-center justify-between px-4 py-2 border-t border-[var(--flux-line)] text-xs text-[var(--flux-text-muted)] tabular-nums">
        <span>Всего: {total}</span>
        <div className="flex items-center gap-2">
          <button type="button" className="fx-btn fx-btn-sm" disabled={filters.page <= 1} onClick={() => onFiltersChange({ page: filters.page - 1 })}>Назад</button>
          <span>{filters.page} / {totalPages}</span>
          <button type="button" className="fx-btn fx-btn-sm" disabled={filters.page >= totalPages} onClick={() => onFiltersChange({ page: filters.page + 1 })}>Вперёд</button>
        </div>
      </div>
    </div>
  );
}
