import React, { useState } from 'react';
import { POSITION_LABELS, type PositionStatus, type VerificationDecision } from '@veza/core';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { kindLabel } from './labels';
import type { DecisionDiffItem, DecisionMode } from './DecisionDialog';

export interface StaffPositionDecisionView {
  decision: 'verified' | 'corrected' | 'rejected';
  variant?: unknown; diff?: DecisionDiffItem[]; reason?: string; whatToDo?: string; decidedByName?: string; decidedAt?: string;
}

export interface StaffPositionItem {
  id: string; systemTag: string; kind: string; model?: string; execution?: string; qty?: number; unit?: string;
  status: PositionStatus; allowed: string[]; takenByStaffName?: string;
  params?: Array<{ key: string; value: string | number; unit?: string }>;
  operatingPoint?: { airflowM3h?: number; pressurePa?: number };
  verificationDecision?: VerificationDecision; staffDecision?: StaffPositionDecisionView; catalogUrl?: string;
}

export interface PositionsTableProps {
  positions: StaffPositionItem[]; busyId?: string | null; readOnly?: boolean;
  onTake: (positionId: string) => void; onVerify: (positionId: string) => void;
  onOpenDecision: (pos: StaffPositionItem, mode: DecisionMode) => void;
}

const STATUS_CLASS: Partial<Record<PositionStatus, string>> = {
  queued: 'fx-st-warn', in_review: 'fx-st-info', verified: 'fx-st-ok', corrected: 'fx-st-info', rejected: 'fx-st-bad', stale: 'fx-st-warn',
};

const PARAM_LABELS: Record<string, string> = { airflowM3h: 'Расход', pressurePa: 'Давление' };

export const PositionsTable: React.FC<PositionsTableProps> = ({ positions, busyId = null, readOnly = false, onTake, onVerify, onOpenDecision }) => {
  const [expandedId, setExpandedId] = useState<string | null>(null);
  if (positions.length === 0) {
    return <div className="fx-empty py-10"><div className="fx-empty-title">В заявке нет позиций</div></div>;
  }

  return (
    <div className="overflow-x-auto border border-[var(--flux-line)] rounded-[var(--flux-radius-md)]">
      <table className="fx-table w-full">
        <caption className="sr-only">Позиции заявки</caption>
        <thead>
          <tr>
            <th scope="col" className="w-28">Система</th>
            <th scope="col">Требование</th>
            <th scope="col" className="w-40">Подбор</th>
            <th scope="col" className="w-44">Статус</th>
            <th scope="col" className="hidden lg:table-cell">Почему на проверке</th>
            <th scope="col" className="text-right w-64">Решение</th>
          </tr>
        </thead>
        <tbody>
          {positions.map((pos) => {
            const open = expandedId === pos.id;
            const busy = busyId === pos.id;
            const canTake = !readOnly && pos.allowed.includes('take');
            const canDecide = !readOnly && pos.allowed.includes('decide');
            const reasons = pos.verificationDecision?.reasons ?? [];
            const point = [
              pos.operatingPoint?.airflowM3h !== undefined ? `${pos.operatingPoint.airflowM3h.toLocaleString('ru-RU')} м³/ч` : '',
              pos.operatingPoint?.pressurePa !== undefined ? `${pos.operatingPoint.pressurePa} Па` : '',
            ].filter(Boolean).join(' · ');
            return (
              <React.Fragment key={pos.id}>
                <tr>
                  <td className="font-medium">
                    <button type="button" aria-expanded={open} aria-label={open ? `Свернуть ${pos.systemTag}` : `Развернуть ${pos.systemTag}`}
                      onClick={() => setExpandedId(open ? null : pos.id)} className="fx-btn fx-btn-quiet fx-btn-sm mr-1 !px-1 align-middle">
                      {open ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                    </button>
                    {pos.systemTag}
                  </td>
                  <td>
                    <div className="truncate">{kindLabel(pos.kind)}{pos.execution ? ` · ${pos.execution}` : ''}</div>
                    {point && <div className="text-xs text-[var(--flux-text-muted)] tabular-nums">{point}</div>}
                  </td>
                  <td className="truncate">{pos.model || <span className="text-[var(--flux-text-faint)]">—</span>}</td>
                  <td>
                    <span className={`fx-st ${STATUS_CLASS[pos.status] ?? ''}`}>{POSITION_LABELS[pos.status] ?? pos.status}</span>
                    {pos.status === 'in_review' && pos.takenByStaffName && <div className="text-xs text-[var(--flux-text-muted)] truncate">{pos.takenByStaffName}</div>}
                  </td>
                  <td className="hidden lg:table-cell text-xs text-[var(--flux-text-muted)]">{reasons.length > 0 ? reasons.map((r) => r.text).join('; ') : '—'}</td>
                  <td className="text-right">
                    <div className="inline-flex flex-wrap justify-end gap-1">
                      {canTake && <button type="button" disabled={busy} onClick={() => onTake(pos.id)} className="fx-btn fx-btn-sm">Взять</button>}
                      {canDecide && (
                        <>
                          <button type="button" disabled={busy} onClick={() => onVerify(pos.id)} className="fx-btn fx-btn-primary fx-btn-sm">Проверено</button>
                          <button type="button" disabled={busy} onClick={() => onOpenDecision(pos, 'corrected')} className="fx-btn fx-btn-sm">Исправить…</button>
                          <button type="button" disabled={busy} onClick={() => onOpenDecision(pos, 'rejected')} className="fx-btn fx-btn-danger fx-btn-sm">Отклонить…</button>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
                {open && (
                  <tr>
                    <td colSpan={6} className="bg-[var(--flux-bg)]">
                      <div className="grid gap-3 py-2 text-xs sm:grid-cols-2">
                        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
                          {(pos.params ?? []).length === 0 && <dd className="col-span-2 text-[var(--flux-text-muted)]">Параметры не заданы</dd>}
                          {(pos.params ?? []).map((p, idx) => (
                            <React.Fragment key={idx}>
                              <dt className="text-[var(--flux-text-muted)]">{PARAM_LABELS[p.key] ?? p.key}</dt>
                              <dd className="tabular-nums">{String(p.value)} {p.unit ?? ''}</dd>
                            </React.Fragment>
                          ))}
                        </dl>
                        {pos.staffDecision && (
                          <div className="space-y-1">
                            <div><b>Решение:</b> {{ verified: 'проверено', corrected: 'исправлено', rejected: 'отклонено' }[pos.staffDecision.decision]}{pos.staffDecision.decidedByName ? ` · ${pos.staffDecision.decidedByName}` : ''}</div>
                            {pos.staffDecision.diff?.map((d, i) => <div key={i}>{d.field}: <span className="line-through text-[var(--flux-text-muted)]">{d.was}</span> → <b>{d.now}</b></div>)}
                            {pos.staffDecision.reason && <div><b>Причина:</b> {pos.staffDecision.reason}</div>}
                            {pos.staffDecision.whatToDo && <div><b>Что сделать:</b> {pos.staffDecision.whatToDo}</div>}
                          </div>
                        )}
                        {pos.catalogUrl && <a href={pos.catalogUrl} className="text-[var(--flux-accent-text)] hover:underline">Страница каталога</a>}
                      </div>
                    </td>
                  </tr>
                )}
              </React.Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
};
