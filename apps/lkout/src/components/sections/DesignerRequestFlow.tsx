import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Clock, GitCompare, MessageSquare, PauseCircle, RotateCcw } from 'lucide-react';
import {
  POSITION_LABELS,
  REQUEST_EXTERNAL_LABELS,
  canApproveVersion,
  canSubmitRequest,
  diffVersions,
  isActiveRequestStatus,
  isPreliminary,
  toZone,
  type Limits,
  type PositionStatus,
  type RequestStatus as CoreRequestStatus,
  type ResultPosition,
  type ResultVersion,
} from '@veza/core';
import { approveResult, returnResult } from '../../api';
import type { SelectionRequest } from '../../types/hvac';

export type ExtendedSelectionRequest = SelectionRequest & {
  coreStatus?: CoreRequestStatus;
  resultVersions?: ResultVersion[];
  approvedVersion?: number;
  positionStatuses?: Record<string, PositionStatus>;
};

export interface DesignerRequestFlowProps {
  request: ExtendedSelectionRequest;
  designerTimeZone?: string;
  canWrite?: boolean;
  /** Открыть переписку по заявке: вопрос инженера и ответ проектировщика идут там. */
  onDiscuss?: () => void;
  /** Сервер уже изменил заявку (принята или возвращена): экран должен перечитать данные кабинета. */
  onStatusChanged?: (next: { status: 'approved' | 'returned'; version: number }) => void;
}

export function browserTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Moscow';
  } catch {
    return 'Europe/Moscow';
  }
}

export function resolveCoreStatus(req: ExtendedSelectionRequest): CoreRequestStatus {
  if (req.coreStatus && req.coreStatus in REQUEST_EXTERNAL_LABELS) return req.coreStatus;
  const raw = req.status as string;
  if (raw in REQUEST_EXTERNAL_LABELS) return raw as CoreRequestStatus;
  if (raw === 'draft') return 'draft';
  if (raw === 'proposal_ready') return 'published';
  // «Предварительный» и «точный» подбор без серверного статуса: заявка отправлена, дальше решает сервер.
  return 'submitted';
}

/** Ход проектировщика — только пока заявка ждёт его ответа или результата. */
export function isDesignerTurn(status: CoreRequestStatus): boolean {
  return status === 'draft' || status === 'waiting_designer' || status === 'published';
}

// Внешний вид статуса: точка и цвет текста из токенов кабинета.
export const CORE_STATUS_META: Record<CoreRequestStatus, { dot: string; text: string; hint: string }> = {
  draft: { dot: 'bg-[var(--amber)]', text: 'text-[var(--amber-text)]', hint: 'Можно дополнять поэтапно' },
  pending_confirmation: { dot: 'bg-[var(--amber)]', text: 'text-[var(--amber-text)]', hint: 'Представитель ВЕЗА подтверждает ваш доступ' },
  submitted: { dot: 'bg-[var(--sky)]', text: 'text-[var(--sky-text)]', hint: 'Ждёт принятия инженером ВЕЗА' },
  accepted: { dot: 'bg-[var(--accent)]', text: 'text-[var(--accent-text)]', hint: 'Инженер ВЕЗА работает над подбором' },
  waiting_designer: { dot: 'bg-[var(--amber)]', text: 'text-[var(--amber-text)]', hint: 'Инженер задал вопрос — ответьте в переписке' },
  published: { dot: 'bg-[var(--green)]', text: 'text-[var(--green-text)]', hint: 'Примите результат или верните с замечаниями' },
  approved: { dot: 'bg-[var(--green)]', text: 'text-[var(--green-text)]', hint: 'Результат принят' },
  returned: { dot: 'bg-[var(--rose)]', text: 'text-[var(--rose-text)]', hint: 'Замечания переданы инженеру' },
  closed: { dot: 'bg-[var(--text-3)]', text: 'text-[var(--text-3)]', hint: 'Заявка закрыта' },
};

const STEPS: Array<{ id: number; label: string }> = [
  { id: 0, label: 'Отправлена' },
  { id: 1, label: 'В работе' },
  { id: 2, label: 'Результат' },
  { id: 3, label: 'Принята' },
];

function stepOf(status: CoreRequestStatus): number {
  switch (status) {
    case 'draft':
      return -1;
    case 'pending_confirmation':
    case 'submitted':
      return 0;
    case 'accepted':
    case 'waiting_designer':
    case 'returned':
      return 1;
    case 'published':
      return 2;
    case 'approved':
      return 3;
    default:
      return -1;
  }
}

// «02.12.2026 14:00 (МСК+4)». Подпись пояса нужна: в другом поясе «14:00» без неё читается как местное.
export function formatDeadlineInZone(isoOrMs: string | number | undefined, timeZone?: string): string | null {
  if (isoOrMs === undefined || isoOrMs === '') return null;
  const ms = typeof isoOrMs === 'number' ? isoOrMs : Date.parse(isoOrMs);
  if (Number.isNaN(ms)) return null;
  let z;
  try {
    z = toZone(ms, timeZone?.trim() || browserTimeZone());
  } catch {
    z = toZone(ms, 'Europe/Moscow');
  }
  const [y, m, d] = z.date.split('-');
  const datePart = y && m && d ? `${d}.${m}.${y}` : z.date;
  const diff = z.diffFromMoscowHours;
  const zoneLabel = diff === 0 ? 'МСК' : `МСК${diff > 0 ? '+' : '−'}${Math.abs(diff).toString().replace('.', ',')}`;
  return `${datePart} ${z.time} (${zoneLabel})`;
}

export function checkDesignerSubmitLimit(
  requests: readonly ExtendedSelectionRequest[],
  limits?: Limits,
): { allowed: boolean; message?: string } {
  const activeCount = requests.filter((r) => isActiveRequestStatus(resolveCoreStatus(r))).length;
  const res = canSubmitRequest(activeCount, limits);
  return res.allowed ? { allowed: true } : { allowed: false, message: res.message };
}

// Позиция результата называется по id вида `pos-<заявка>-<позиция>`; у позиции заявки id короче.
export function itemForPosition(request: SelectionRequest, positionId: string) {
  return request.items.find((i) => i.id === positionId || positionId.endsWith(`-${i.id}`));
}

export const RequestExternalStatusBar: React.FC<{
  request: ExtendedSelectionRequest;
  designerTimeZone?: string;
}> = ({ request, designerTimeZone }) => {
  const coreStatus = resolveCoreStatus(request);
  const meta = CORE_STATUS_META[coreStatus];
  const isWaiting = coreStatus === 'waiting_designer';
  const deadlineText = formatDeadlineInZone(request.dueAt, designerTimeZone);
  const showDeadline = Boolean(deadlineText) && (coreStatus === 'submitted' || coreStatus === 'accepted' || coreStatus === 'returned');

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs min-w-0">
      <span data-testid="request-external-status" className={`inline-flex items-center gap-1.5 font-semibold ${meta.text}`}>
        <span className={`w-1.5 h-1.5 rounded-full ${meta.dot}`} aria-hidden="true" />
        {REQUEST_EXTERNAL_LABELS[coreStatus]}
      </span>
      {isWaiting && (
        <span data-testid="request-sla-paused" className="inline-flex items-center gap-1 text-[var(--amber-text)] font-medium">
          <PauseCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          срок на паузе: ждём ваш ответ
        </span>
      )}
      {showDeadline && (
        <span data-testid="request-sla-deadline" className="inline-flex items-center gap-1 text-[var(--text-2)] font-mono-tech">
          <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          ответим до {deadlineText}
        </span>
      )}
    </div>
  );
};

export const VerifiedPositionEditWarning: React.FC<{
  systemTag: string;
  onConfirm: () => void;
  onCancel: () => void;
}> = ({ systemTag, onConfirm, onCancel }) => (
  <div
    role="alertdialog"
    data-testid="verified-edit-warning"
    className="p-3 rounded-lg bg-[var(--amber-soft)] border border-[var(--amber)]/40 text-xs space-y-2"
  >
    <div className="flex items-start gap-2 text-[var(--amber-text)] font-semibold">
      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
      <span>Позиция {systemTag} уже проверена ВЕЗА. После изменения её нужно проверить заново.</span>
    </div>
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" data-testid="verified-edit-confirm" onClick={onConfirm} className="px-3 py-1.5 rounded-lg font-semibold bg-[var(--amber)] text-[var(--accent-on)] cursor-pointer">
        Сохранить и отправить на повторную проверку
      </button>
      <button type="button" onClick={onCancel} className="px-3 py-1.5 rounded-lg font-medium bg-[var(--surface)] border border-[var(--line-2)] text-[var(--text)] cursor-pointer">
        Отмена
      </button>
    </div>
  </div>
);

function positionLabelFor(pos: ResultPosition): string {
  if (pos.status === 'waiting') return 'ждёт ответа инженера';
  return POSITION_LABELS[pos.status] ?? pos.status;
}

const RESULT_TONE: Record<ResultPosition['status'], string> = {
  verified: 'text-[var(--green-text)]',
  corrected: 'text-[var(--sky-text)]',
  rejected: 'text-[var(--rose-text)]',
  waiting: 'text-[var(--amber-text)]',
};

export const DesignerRequestFlow: React.FC<DesignerRequestFlowProps> = ({
  request,
  designerTimeZone,
  canWrite = true,
  onDiscuss,
  onStatusChanged,
}) => {
  // После приёмки или возврата сервер уже в новом состоянии, а данные кабинета подтянутся чуть позже:
  // показываем исход сразу, чтобы кнопки не оставались нажимаемыми.
  const [outcome, setOutcome] = useState<{ status: 'approved' | 'returned'; version: number } | null>(null);
  const baseStatus = resolveCoreStatus(request);
  const coreStatus: CoreRequestStatus = outcome && baseStatus === 'published' ? outcome.status : baseStatus;
  const versions = request.resultVersions ?? [];
  const latest = versions.length > 0 ? versions[versions.length - 1] : null;
  const tz = designerTimeZone || browserTimeZone();

  const [confirmApprove, setConfirmApprove] = useState(false);
  const [returnOpen, setReturnOpen] = useState(false);
  const [generalComment, setGeneralComment] = useState('');
  const [posComments, setPosComments] = useState<Record<string, string>>({});
  const [compareN, setCompareN] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const returnRef = useRef<HTMLTextAreaElement | null>(null);
  const uid = useId();

  // Пришла новая версия или выбрана другая заявка — прежний исход и черновики к ней не относятся.
  useEffect(() => {
    setOutcome(null);
    setConfirmApprove(false);
    setReturnOpen(false);
    setGeneralComment('');
    setPosComments({});
    setCompareN(null);
    setError(null);
  }, [request.id, latest?.n]);

  useEffect(() => {
    if (returnOpen) returnRef.current?.focus();
  }, [returnOpen]);

  const approveCheck = useMemo(
    () => (latest ? canApproveVersion(latest) : { ok: false, reason: 'Нет опубликованного результата' }),
    [latest],
  );

  const hasPreliminaryPositions = useMemo(() => {
    if (latest) return latest.positions.some((p) => p.status === 'waiting' || p.status === 'rejected');
    return request.items.some((it) => isPreliminary(request.positionStatuses?.[it.id] ?? 'auto_ok'));
  }, [latest, request.items, request.positionStatuses]);

  const compareDiff = useMemo(() => {
    if (!latest || compareN === null) return [];
    const prev = versions.find((v) => v.n === compareN);
    return prev ? diffVersions(prev, latest) : [];
  }, [latest, versions, compareN]);

  const canActOnResult = canWrite && coreStatus === 'published' && latest !== null && !outcome;
  const step = stepOf(coreStatus);

  const handleApprove = async () => {
    if (!latest) return;
    setError(null);
    setBusy(true);
    try {
      const res = await approveResult(request.id, latest.n);
      setConfirmApprove(false);
      setOutcome({ status: res.status, version: res.approvedVersion });
      onStatusChanged?.({ status: res.status, version: res.approvedVersion });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось принять результат.');
    } finally {
      setBusy(false);
    }
  };

  const handleReturn = async () => {
    if (!latest) return;
    const payload: Array<{ positionId?: string; text: string }> = [];
    if (generalComment.trim()) payload.push({ text: generalComment.trim() });
    for (const [positionId, text] of Object.entries(posComments)) {
      if (text.trim()) payload.push({ positionId, text: text.trim() });
    }
    if (payload.length === 0) {
      setError('Напишите общее замечание или замечание хотя бы к одной позиции.');
      returnRef.current?.focus();
      return;
    }
    setError(null);
    setBusy(true);
    try {
      const res = await returnResult(request.id, latest.n, payload);
      setReturnOpen(false);
      setGeneralComment('');
      setPosComments({});
      setOutcome({ status: res.status, version: res.version });
      onStatusChanged?.({ status: res.status, version: res.version });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось вернуть результат.');
    } finally {
      setBusy(false);
    }
  };

  const latestDate = latest ? formatDeadlineInZone(latest.createdAt, tz) : null;
  const rows: Array<{ positionId: string; pos: ResultPosition | null }> = latest
    ? latest.positions.map((p) => ({ positionId: p.positionId, pos: p }))
    : request.items.map((it) => ({ positionId: it.id, pos: null }));

  return (
    <section data-testid="designer-request-flow" aria-label="Ход заявки" className="bg-[var(--surface)] border border-[var(--line)] rounded-xl min-w-0">
      {/* Ход заявки: четыре этапа и текущее состояние */}
      <div className="px-4 pt-3.5 pb-3 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
          <RequestExternalStatusBar request={{ ...request, coreStatus }} designerTimeZone={tz} />
          {latest && (
            <span className="text-xs font-mono-tech font-semibold text-[var(--text-2)]">
              Изм. {latest.n}
              {latestDate ? ` · ${latestDate}` : ''}
            </span>
          )}
        </div>
        {step >= 0 && (
          <ol className="grid grid-cols-4 gap-1.5" aria-label="Этапы заявки">
            {STEPS.map((s) => {
              const done = s.id < step || (s.id === step && coreStatus === 'approved');
              const current = s.id === step && coreStatus !== 'approved';
              return (
                <li key={s.id} aria-current={current ? 'step' : undefined} className="min-w-0">
                  <div className={`h-1 rounded-full ${done ? 'bg-[var(--accent)]' : current ? 'bg-[var(--accent)]/55' : 'bg-[var(--line)]'}`} />
                  <div className={`mt-1 text-[11px] truncate ${current ? 'font-semibold text-[var(--text)]' : 'text-[var(--text-3)]'}`}>{s.label}</div>
                </li>
              );
            })}
          </ol>
        )}
        <p className="text-xs text-[var(--text-2)]">{CORE_STATUS_META[coreStatus].hint}</p>
        {coreStatus === 'waiting_designer' && onDiscuss && (
          <button
            type="button"
            onClick={onDiscuss}
            data-testid="flow-answer-btn"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-[var(--accent)] text-[var(--accent-on)] hover:bg-[var(--accent-hover)] cursor-pointer"
          >
            <MessageSquare className="w-3.5 h-3.5" aria-hidden="true" />
            Ответить инженеру
          </button>
        )}
      </div>

      {/* Позиции: компактная таблица статусов */}
      <div className="border-t border-[var(--line)]">
        <table className="w-full text-xs">
          <caption className="sr-only">Позиции заявки и их статус проверки</caption>
          <thead>
            <tr className="text-left text-[11px] text-[var(--text-3)]">
              <th scope="col" className="px-4 py-1.5 font-medium w-28">Система</th>
              <th scope="col" className="px-2 py-1.5 font-medium">Решение ВЕЗА</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ positionId, pos }) => {
              const item = itemForPosition(request, positionId);
              const tag = item?.systemTag ?? positionId;
              const prelim = !pos || pos.status === 'waiting' || pos.status === 'rejected';
              return (
                <tr key={positionId} className="border-t border-[var(--line)] align-top">
                  <td className="px-4 py-2 font-mono-tech font-semibold text-[var(--text)]">
                    {tag}
                    {item?.modelHint && <div className="font-sans font-normal text-[11px] text-[var(--text-3)] break-words">{item.modelHint}</div>}
                  </td>
                  <td className="px-2 py-2 space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span className={`font-semibold ${pos ? RESULT_TONE[pos.status] : 'text-[var(--text-2)]'}`}>
                        {pos ? positionLabelFor(pos) : 'в работе у ВЕЗА'}
                      </span>
                      {prelim && <span className="text-[11px] text-[var(--text-3)]">предварительный</span>}
                    </div>
                    {pos?.status === 'corrected' && pos.diff && pos.diff.length > 0 && (
                      <ul className="space-y-0.5 text-[var(--text-2)]">
                        {pos.diff.map((d, i) => (
                          <li key={i} className="break-words">
                            <span className="font-medium text-[var(--text)]">{d.field}:</span> {d.was} → {d.now}
                          </li>
                        ))}
                      </ul>
                    )}
                    {pos && (pos.status === 'corrected' || pos.status === 'rejected') && pos.reason && (
                      <p className="text-[var(--text-2)] break-words">
                        <span className="font-medium text-[var(--text)]">Причина:</span> {pos.reason}
                      </p>
                    )}
                    {pos?.status === 'rejected' && pos.whatToDo && (
                      <p className="text-[var(--amber-text)] break-words">
                        <span className="font-medium">Что сделать:</span> {pos.whatToDo}
                      </p>
                    )}
                    {returnOpen && pos && (
                      <input
                        type="text"
                        aria-label={`Замечание к позиции ${tag}`}
                        value={posComments[positionId] ?? ''}
                        onChange={(e) => setPosComments((prev) => ({ ...prev, [positionId]: e.target.value }))}
                        placeholder={`Замечание к ${tag}`}
                        className="w-full h-8 px-2.5 text-xs bg-[var(--surface)] border border-[var(--line-2)] rounded-md text-[var(--text)] focus:outline-none focus:border-[var(--accent)]"
                      />
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {hasPreliminaryPositions && (
          <p className="px-4 py-2 border-t border-[var(--line)] text-[11px] text-[var(--text-3)]">
            Позиции с пометкой «предварительный» ещё не проверены инженером ВЕЗА; так же они помечаются в ХОВС и спецификации.
          </p>
        )}
      </div>

      {outcome && (
        <div role="status" className="px-4 py-2.5 border-t border-[var(--line)] flex items-center gap-2 text-xs text-[var(--green-text)] font-medium">
          <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
          {outcome.status === 'approved'
            ? `Результат принят: Изм. ${outcome.version} зафиксирована.`
            : `Замечания к Изм. ${outcome.version} отправлены инженеру. Заявка возвращена в работу.`}
        </div>
      )}

      {canActOnResult && latest && (
        <div className="px-4 py-3 border-t border-[var(--line)] space-y-2.5">
          {error && (
            <div role="alert" className="text-xs text-[var(--rose-text)] font-medium">
              {error}
            </div>
          )}
          {confirmApprove ? (
            <div className="p-3 rounded-lg bg-[var(--side)] border border-[var(--line-2)] text-xs space-y-2">
              <p className="font-semibold text-[var(--text)]">Результат будет зафиксирован как Изм. {latest.n}. Это действие не отменяется.</p>
              <div className="flex flex-wrap gap-2">
                <button type="button" autoFocus disabled={busy} data-testid="confirm-approve-result-btn" onClick={() => void handleApprove()} className="px-3 py-1.5 rounded-lg font-semibold bg-[var(--green)] text-[var(--accent-on)] disabled:opacity-50 cursor-pointer">
                  {busy ? 'Принимаем…' : 'Подтвердить приёмку'}
                </button>
                <button type="button" disabled={busy} onClick={() => setConfirmApprove(false)} className="px-3 py-1.5 rounded-lg bg-[var(--surface)] border border-[var(--line-2)] text-[var(--text)] cursor-pointer">
                  Отмена
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={!approveCheck.ok || busy}
                aria-describedby={approveCheck.ok ? undefined : `${uid}-why`}
                data-testid="approve-result-btn"
                onClick={() => {
                  setError(null);
                  setConfirmApprove(true);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-[var(--green)] text-[var(--accent-on)] disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
              >
                <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Принять результат</span>
              </button>
              <button
                type="button"
                disabled={busy}
                aria-expanded={returnOpen}
                data-testid="return-result-toggle-btn"
                onClick={() => {
                  setError(null);
                  setReturnOpen((v) => !v);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-[var(--surface)] border border-[var(--line-2)] text-[var(--text)] hover:bg-[var(--hover)] cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Вернуть с замечанием</span>
              </button>
              {!approveCheck.ok && approveCheck.reason && (
                <span id={`${uid}-why`} className="text-[11px] text-[var(--amber-text)]">
                  {approveCheck.reason}. Принять можно, когда инженер ответит по всем позициям.
                </span>
              )}
            </div>
          )}
          {returnOpen && (
            <div className="p-3 rounded-lg bg-[var(--side)] border border-[var(--line-2)] space-y-2">
              <label htmlFor={`${uid}-gen`} className="block text-xs font-medium text-[var(--text-2)]">
                Общее замечание
              </label>
              <textarea
                id={`${uid}-gen`}
                ref={returnRef}
                rows={2}
                value={generalComment}
                onChange={(e) => setGeneralComment(e.target.value)}
                placeholder="Что не так в результате. Можно вместо этого написать замечания к позициям выше."
                className="w-full p-2 text-xs bg-[var(--surface)] border border-[var(--line-2)] rounded-md text-[var(--text)] focus:outline-none focus:border-[var(--accent)]"
              />
              <div className="flex flex-wrap gap-2">
                <button type="button" disabled={busy} data-testid="submit-return-result-btn" onClick={() => void handleReturn()} className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-[var(--accent)] text-[var(--accent-on)] disabled:opacity-50 cursor-pointer">
                  {busy ? 'Отправляем…' : 'Отправить замечания'}
                </button>
                <button type="button" disabled={busy} onClick={() => setReturnOpen(false)} className="px-3 py-1.5 text-xs rounded-lg bg-[var(--surface)] border border-[var(--line-2)] text-[var(--text)] cursor-pointer">
                  Отмена
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {versions.length > 1 && latest && (
        <div className="px-4 py-3 border-t border-[var(--line)] space-y-2 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <GitCompare className="w-3.5 h-3.5 text-[var(--text-3)]" aria-hidden="true" />
            <span className="font-semibold text-[var(--text)]">Сравнить Изм. {latest.n} с:</span>
            {versions.slice(0, -1).map((v) => (
              <button
                key={v.n}
                type="button"
                aria-pressed={compareN === v.n}
                onClick={() => setCompareN((cur) => (cur === v.n ? null : v.n))}
                className={`px-2 py-0.5 rounded border cursor-pointer ${compareN === v.n ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--accent-text)] font-semibold' : 'bg-[var(--side)] border-[var(--line)] text-[var(--text-2)]'}`}
              >
                Изм. {v.n}
              </button>
            ))}
          </div>
          {compareN !== null && (
            <ul className="list-disc pl-4 text-[11px] text-[var(--text-2)] space-y-0.5">
              {compareDiff.length === 0 ? (
                <li>Изменений относительно Изм. {compareN} нет.</li>
              ) : (
                compareDiff.map((d) => {
                  const tag = itemForPosition(request, d.positionId)?.systemTag ?? d.positionId;
                  return (
                    <li key={d.positionId}>
                      Позиция {tag}: {d.change === 'added' ? 'добавлена' : d.change === 'removed' ? 'удалена' : 'изменена'}
                    </li>
                  );
                })
              )}
            </ul>
          )}
        </div>
      )}
    </section>
  );
};
