import React, { useState } from 'react';
import { diffVersions, type ResultPosition, type ResultVersion } from '@veza/core';
import type { StaffPositionItem } from './PositionsTable';

const RES_LABEL: Record<ResultPosition['status'], string> = { verified: 'Проверено', corrected: 'Исправлено', rejected: 'Отклонено', waiting: 'Ожидает решения' };
const RES_ST: Record<ResultPosition['status'], string> = { verified: 'fx-st-ok', corrected: 'fx-st-info', rejected: 'fx-st-bad', waiting: 'fx-st-warn' };
const CHANGE: Record<'added' | 'changed' | 'removed', string> = { added: 'добавлена', changed: 'изменена', removed: 'удалена' };

export interface ResultVersionsProps {
  versions: ResultVersion[]; positions: StaffPositionItem[]; approvedVersion?: number;
  canPublish: boolean; readOnly?: boolean; busy?: boolean; onPublish: (note?: string) => Promise<void> | void;
}

export const ResultVersions: React.FC<ResultVersionsProps> = ({ versions, positions, approvedVersion, canPublish, readOnly = false, busy = false, onPublish }) => {
  const [previewOpen, setPreviewOpen] = useState(false);
  const [note, setNote] = useState('');
  const [compareN, setCompareN] = useState<number | null>(null);
  const tagOf = (id: string) => positions.find((p) => p.id === id)?.systemTag ?? id;
  // Автопроверенные позиции в версию не попадают — предпросмотр показывает ровно то, что уйдёт.
  const previewRows = positions
    .filter((p) => p.status !== 'auto_ok' && p.status !== 'auto_warn')
    .map((p) => ({
      id: p.id, tag: p.systemTag,
      status: (p.status === 'verified' || p.status === 'corrected' || p.status === 'rejected' ? p.status : 'waiting') as ResultPosition['status'],
    }));
  const waiting = previewRows.filter((r) => r.status === 'waiting').length;
  const decided = previewRows.length - waiting;

  return (
    <div className="space-y-3 text-[13px]">
      {canPublish && !readOnly && (
        <div className="flex flex-wrap items-center justify-between gap-2 border border-[var(--flux-line)] rounded-[var(--flux-radius-md)] px-3 py-2">
          <span className="text-[var(--flux-text-muted)]">Новая версия результата уйдёт проектировщику как «Изм. {versions.length + 1}».</span>
          <button type="button" disabled={busy} aria-expanded={previewOpen} onClick={() => setPreviewOpen((v) => !v)} className="fx-btn fx-btn-primary fx-btn-sm">Опубликовать результат…</button>
        </div>
      )}
      {previewOpen && (
        <div className="space-y-2 border border-[var(--flux-line-strong)] bg-[var(--flux-bg)] rounded-[var(--flux-radius-md)] p-3">
          <div className="font-semibold">Предпросмотр: Изм. {versions.length + 1} <span className="font-normal text-[var(--flux-text-muted)] tabular-nums">· решено {decided}, ждут {waiting}</span></div>
          {previewRows.length === 0 ? <p className="text-xs text-[var(--flux-text-muted)]">В версию пока нечего включать: ни одна позиция не отправлена инженеру.</p> : (
            <ul className="divide-y divide-[var(--flux-line)]">{previewRows.map((r) => <li key={r.id} className="flex items-center justify-between py-1"><span>{r.tag}</span><span className={`fx-st ${RES_ST[r.status]}`}>{RES_LABEL[r.status]}</span></li>)}</ul>
          )}
          {waiting > 0 && <p className="fx-note fx-note-warn">Позиции «ожидает решения» проектировщик увидит как «ждёт ответа», принять версию он сможет только после ответа по ним.</p>}
          <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Комментарий к версии (необязательно)" aria-label="Комментарий к версии" className="fx-input h-7 w-full" />
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs text-[var(--flux-text-muted)]">Проектировщик получит результат и письмо. Опубликованную версию изменить нельзя.</span>
            <div className="flex gap-2">
              <button type="button" onClick={() => setPreviewOpen(false)} className="fx-btn fx-btn-sm">Отмена</button>
              <button type="button" disabled={busy || decided === 0} onClick={async () => { await onPublish(note.trim() || undefined); setNote(''); setPreviewOpen(false); }} className="fx-btn fx-btn-primary fx-btn-sm">{busy ? 'Публикация…' : 'Опубликовать'}</button>
            </div>
          </div>
        </div>
      )}
      {versions.length === 0 ? (
        <div className="fx-empty py-8"><div className="fx-empty-title">Результаты ещё не публиковались</div></div>
      ) : (
        <ul className="space-y-2">
          {[...versions].reverse().map((v) => {
            const prev = versions.find((item) => item.n === v.n - 1) ?? null;
            const diffs = prev && compareN === v.n ? diffVersions(prev, v) : null;
            return (
              <li key={v.n} className="border border-[var(--flux-line)] rounded-[var(--flux-radius-md)] px-3 py-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-medium tabular-nums">Изм. {v.n} <span className="font-normal text-[var(--flux-text-muted)]">· {new Date(v.createdAt).toLocaleString('ru-RU')} · {v.createdBy}</span>
                    {approvedVersion === v.n && <span className="fx-badge fx-badge-accent ml-2">принята проектировщиком</span>}</div>
                  {prev && <button type="button" onClick={() => setCompareN(compareN === v.n ? null : v.n)} className="text-xs text-[var(--flux-accent-text)] hover:underline">{compareN === v.n ? 'Скрыть сравнение' : `Сравнить с Изм. ${prev.n}`}</button>}
                </div>
                {v.note && <p className="mt-1 text-[var(--flux-text-muted)]">{v.note}</p>}
                <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs">
                  {v.positions.map((p) => <span key={p.positionId} className="inline-flex items-center gap-1"><span>{tagOf(p.positionId)}</span><span className={`fx-st ${RES_ST[p.status]}`}>{RES_LABEL[p.status]}</span></span>)}
                </div>
                {diffs && <div className="mt-2 border-t border-[var(--flux-line)] pt-1.5 text-xs">{diffs.length === 0 ? 'Изменений нет.' : diffs.map((d) => `${tagOf(d.positionId)}: ${CHANGE[d.change]}`).join(' · ')}</div>}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
};
