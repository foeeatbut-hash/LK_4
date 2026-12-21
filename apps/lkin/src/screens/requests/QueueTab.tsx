import React, { useMemo, useState } from 'react';
import { REQUEST_EXTERNAL_LABELS, type RequestStatus } from '@veza/core';
import { Search, UserCheck } from 'lucide-react';
import { kindLabel } from './labels';
import { SlaBar, type StaffSlaView } from './SlaBar';

export type QueueFilter = 'all' | 'mine' | 'unassigned' | 'overdue';

export interface QueueCard {
  requestId: string;
  code: string;
  title: string;
  projectId: string;
  projectName: string;
  orgId: string;
  orgName: string;
  region?: string | null;
  status: RequestStatus;
  externalLabel?: string;
  turn: 'veza' | 'designer';
  sla: StaffSlaView;
  assignedStaffId: string | null;
  assignedStaffName: string | null;
  positionCounts: Record<string, number>;
  classes: string[];
  allowed?: string[];
}

export interface EngineerOption { staffId: string; name: string; activeCount: number }

export const STATUS_LABELS: Record<RequestStatus, string> = {
  draft: 'Черновик', submitted: 'Поступила', pending_confirmation: 'Ждёт подтверждения',
  accepted: 'В работе', waiting_designer: 'Ждёт ответа', published: 'Опубликована',
  approved: 'Принята', returned: 'Возвращена', closed: 'Закрыта',
};

export function formatPositions(counts: Record<string, number>): string {
  const parts: string[] = [];
  const check = (counts.queued ?? 0) + (counts.in_review ?? 0);
  if (check > 0) parts.push(`${check} на проверку`);
  if ((counts.corrected ?? 0) > 0) parts.push(`${counts.corrected} исправлена`);
  if ((counts.rejected ?? 0) > 0) parts.push(`${counts.rejected} отклонена`);
  if ((counts.verified ?? 0) > 0) parts.push(`${counts.verified} проверена`);
  return parts.length ? parts.join(' · ') : '0 позиций';
}

export function sortQueue(items: QueueCard[], newIds: ReadonlySet<string>): QueueCard[] {
  return [...items].sort((a, b) => {
    const an = newIds.has(a.requestId) ? 0 : 1;
    const bn = newIds.has(b.requestId) ? 0 : 1;
    if (an !== bn) return an - bn;
    const ar = a.sla.band === 'red' && a.sla.state !== 'paused' ? 0 : 1;
    const br = b.sla.band === 'red' && b.sla.state !== 'paused' ? 0 : 1;
    if (ar !== br) return ar - br;
    const da = a.sla.deadlineUtc ? Date.parse(a.sla.deadlineUtc) : Number.MAX_SAFE_INTEGER;
    const db = b.sla.deadlineUtc ? Date.parse(b.sla.deadlineUtc) : Number.MAX_SAFE_INTEGER;
    return da - db;
  });
}

interface Props {
  items: QueueCard[]; loading: boolean; offline: boolean;
  filter: QueueFilter; onFilterChange: (f: QueueFilter) => void;
  eqClass: string; onClassChange: (c: string) => void;
  query: string; onQueryChange: (q: string) => void;
  canCoordinate: boolean; engineers: EngineerOption[]; newIds: ReadonlySet<string>;
  onOpen: (id: string) => void; onAccept: (id: string) => Promise<void>;
  onAssign: (id: string, staff: EngineerOption) => Promise<void>;
  emptyText?: string; hideFilterBar?: boolean;
}

const FILTERS: Array<{ id: QueueFilter; label: string }> = [
  { id: 'all', label: 'Все' }, { id: 'mine', label: 'Моё' },
  { id: 'unassigned', label: 'Не назначено' }, { id: 'overdue', label: 'Просрочено' },
];

export function QueueTab({
  items, loading, offline, filter, onFilterChange, eqClass, onClassChange,
  query, onQueryChange, canCoordinate, engineers, newIds, onOpen, onAccept,
  onAssign, emptyText = 'Сейчас всё разобрано', hideFilterBar = false,
}: Props) {
  const [assignFor, setAssignFor] = useState<string | null>(null);
  const [assignQuery, setAssignQuery] = useState('');
  React.useEffect(() => {
    if (!assignFor) { setAssignQuery(''); return; }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setAssignFor(null); };
    const onClick = () => setAssignFor(null);
    window.addEventListener('keydown', onKey);
    window.addEventListener('click', onClick);
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('click', onClick); };
  }, [assignFor]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const classes = useMemo(() => Array.from(new Set(items.flatMap((i) => i.classes))).sort(), [items]);
  const sorted = useMemo(() => sortQueue(items, newIds), [items, newIds]);
  const run = async (id: string, fn: () => Promise<void>) => { setBusyId(id); try { await fn(); } finally { setBusyId(null); } };

  return (
    <div className="flex flex-col flex-1 min-h-0">
      <div className="fx-tools flex items-center gap-2 flex-wrap px-4 border-b border-[var(--flux-line)]">
        {!hideFilterBar && (
          <div className="fx-segctl" role="group" aria-label="Фильтр очереди">
            {FILTERS.map((f) => (
              <button key={f.id} type="button" className={`fx-seg ${filter === f.id ? 'is-active' : ''}`} aria-pressed={filter === f.id} onClick={() => onFilterChange(f.id)}>{f.label}</button>
            ))}
          </div>
        )}
        <select className="fx-input h-7 w-40" value={eqClass} onChange={(e) => onClassChange(e.target.value)} aria-label="Класс оборудования">
          <option value="">Все классы</option>
          {classes.map((c) => <option key={c} value={c}>{kindLabel(c)}</option>)}
        </select>
        <div className="relative flex-1 min-w-[160px] max-w-xs">
          <Search className="w-3.5 h-3.5 absolute left-2 top-1/2 -translate-y-1/2 text-[var(--flux-text-muted)]" />
          <input className="fx-input h-7 w-full pl-7" placeholder="Поиск по номеру, проекту, организации" value={query} onChange={(e) => onQueryChange(e.target.value)} />
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-auto @container">
        {loading && items.length === 0 ? (
          <div className="p-4 flex flex-col gap-2" aria-busy="true">
            {Array.from({ length: 6 }).map((_, i) => <div key={i} className="h-11 rounded bg-[var(--flux-sel)] animate-pulse" />)}
          </div>
        ) : sorted.length === 0 ? (
          <div className="fx-empty py-16"><div className="fx-empty-title">{emptyText}</div></div>
        ) : (
          <div className="divide-y divide-[var(--flux-line)]">
            {sorted.map((row) => {
              const isNew = newIds.has(row.requestId);
              const canAccept = !offline && Boolean(row.allowed?.includes('accept'));
              const canAssign = !offline && canCoordinate && (row.allowed ? row.allowed.includes('assign') : true);
              const ext = row.externalLabel || REQUEST_EXTERNAL_LABELS[row.status];
              const projectLabel = row.projectName || row.title;
              const orgLabel = `${row.orgName}${row.region ? ` · ${row.region}` : ''}`;
              const engineerLabel = row.assignedStaffName || 'Не назначен';
              return (
                <div key={row.requestId} onClick={() => onOpen(row.requestId)} className="flex items-center gap-2.5 px-4 py-2 min-h-[44px] hover:bg-[var(--flux-hover)] cursor-pointer text-[13px]">
                  <SlaBar sla={row.sla} />
                  <div className="w-24 shrink-0 font-mono text-xs truncate">
                    {row.code || row.requestId}
                    {isNew && <span className="fx-badge fx-badge-accent ml-1">новая</span>}
                  </div>
                  <div className="flex-1 min-w-[6rem] overflow-hidden" data-queue-col="project">
                    <div className="truncate font-medium" title={projectLabel}>{projectLabel}</div>
                    <div className="truncate text-xs text-[var(--flux-text-muted)]" title={orgLabel}>{orgLabel}</div>
                  </div>
                  <div className="w-28 shrink-0 hidden @4xl:block truncate" title={`Проектировщик видит: ${ext}`}>
                    <div>{STATUS_LABELS[row.status] ?? row.status}</div>
                    <div className="text-[11px] text-[var(--flux-text-muted)] truncate">{ext}</div>
                  </div>
                  <div className="w-32 shrink-0 truncate"><span className={`fx-st ${row.turn === 'veza' ? 'fx-st-warn' : 'fx-st-ok'}`}>{row.turn === 'veza' ? 'ВЕЗА' : 'Проектировщик'}</span></div>
                  <div className="w-40 @7xl:w-44 shrink-0 hidden @2xl:block truncate text-[var(--flux-text-muted)]" data-queue-col="engineer" title={engineerLabel}>{engineerLabel}</div>
                  <div className="w-44 min-w-0 hidden @6xl:block truncate text-xs text-[var(--flux-text-muted)] tabular-nums">{formatPositions(row.positionCounts)}</div>
                  <div className="shrink-0 w-48 flex items-center justify-end gap-1 relative" onClick={(e) => e.stopPropagation()}>
                    {canAccept && <button type="button" className="fx-btn fx-btn-primary fx-btn-sm" disabled={busyId === row.requestId} onClick={() => void run(row.requestId, () => onAccept(row.requestId))}>Принять</button>}
                    {canAssign && (
                      <button type="button" className="fx-btn fx-btn-sm" disabled={busyId === row.requestId} onClick={() => setAssignFor(assignFor === row.requestId ? null : row.requestId)}>
                        <UserCheck className="w-3.5 h-3.5 mr-1" />Назначить…
                      </button>
                    )}
                    {assignFor === row.requestId && (
                      <div className="fx-pop absolute right-0 top-8 z-30 w-64 p-1.5 space-y-1" onClick={(e) => e.stopPropagation()}>
                        <input
                          autoFocus
                          value={assignQuery}
                          onChange={(e) => setAssignQuery(e.target.value)}
                          placeholder="Поиск инженера…"
                          aria-label="Поиск инженера"
                          className="fx-input h-7 w-full text-xs"
                        />
                        <div className="max-h-56 overflow-y-auto">
                          {engineers.filter((eng) => !assignQuery.trim() || eng.name.toLowerCase().includes(assignQuery.trim().toLowerCase())).length === 0
                            ? <div className="px-2 py-1.5 text-xs text-[var(--flux-text-muted)]">Нет подходящих инженеров</div>
                            : engineers
                                .filter((eng) => !assignQuery.trim() || eng.name.toLowerCase().includes(assignQuery.trim().toLowerCase()))
                                .map((eng) => (
                                  <button key={eng.staffId} type="button" className="fx-menu-item w-full justify-between" onClick={() => { setAssignFor(null); void run(row.requestId, () => onAssign(row.requestId, eng)); }}>
                                    <span className="truncate">{eng.name}</span><span className="text-xs text-[var(--flux-text-muted)] tabular-nums">{eng.activeCount}</span>
                                  </button>
                                ))}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
