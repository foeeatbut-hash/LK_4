import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type { RequestStatus, ResultVersion } from '@veza/core';
import { SlaBar, type StaffSlaView } from './SlaBar';
import { DecisionDialog, type DecisionMode, type DecisionPayload } from './DecisionDialog';
import { PositionsTable, type StaffPositionItem } from './PositionsTable';
import { ResultVersions } from './ResultVersions';
import { RequestTabs } from './RequestTabs';

export type RequestCreationMode = 'by_files' | 'from_systems' | 'manual_params';
export type ExternalCloudProvider = 'yandex_disk' | 'google_drive' | 'mail_cloud' | 'onedrive' | 'external';
export type ExternalLinkStatus = 'unchecked' | 'available' | 'access_denied' | 'expired';
export type AttachmentStorageKind = 'uploaded' | 'external_link';

export interface RequestAttachmentItem {
  id?: string;
  refId?: string;
  fileId?: string;
  name?: string;
  label?: string;
  mime?: string;
  size?: number;
  uploadedAt?: string;
  uploadedBy?: string;
  storageKind?: AttachmentStorageKind;
  externalUrl?: string;
  externalProvider?: ExternalCloudProvider;
  declaredSizeLabel?: string;
  accessNote?: string;
  linkStatus?: ExternalLinkStatus;
}

export interface RequestEventItem { id?: string; at?: string; createdAt?: string; actorName?: string; summary?: string; type?: string }
export interface StaffRequestDetail {
  id: string; code: string; title: string; projectId: string; projectName: string; orgName: string;
  status: RequestStatus; externalLabel: string; turn?: 'veza' | 'designer';
  creationMode?: RequestCreationMode;
  attachments?: RequestAttachmentItem[];
  assignedStaffId?: string | null; assignedStaffName?: string | null; approvedVersion?: number;
  sla: StaffSlaView; positions: StaffPositionItem[]; resultVersions: ResultVersion[]; events: RequestEventItem[]; allowed: string[];
}

const INTERNAL_STATUS_LABELS: Record<RequestStatus, string> = {
  draft: 'Черновик', submitted: 'Поступила', pending_confirmation: 'Ждёт подтверждения доступа',
  accepted: 'В работе', waiting_designer: 'Ждёт ответа проектировщика', published: 'Результат опубликован',
  approved: 'Принята проектировщиком', returned: 'Возвращена на доработку', closed: 'Закрыта',
};

const CREATION_MODE_LABELS: Record<RequestCreationMode, string> = {
  by_files: 'По файлам',
  from_systems: 'Из систем проекта',
  manual_params: 'Ручные параметры',
};

const LINK_STATUS_LABELS: Record<ExternalLinkStatus, { label: string; badgeClass: string }> = {
  available: { label: 'Доступна', badgeClass: 'fx-badge fx-badge-ok' },
  access_denied: { label: 'Нет доступа', badgeClass: 'fx-badge fx-badge-bad' },
  expired: { label: 'Истекла', badgeClass: 'fx-badge fx-badge-bad' },
  unchecked: { label: 'Не проверена', badgeClass: 'fx-badge' },
};

function isLoopbackOrPrivateHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host === '[::1]' ||
    host === '::1' ||
    host === '0.0.0.0'
  ) {
    return true;
  }
  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const a = Number(ipv4Match[1]);
    const b = Number(ipv4Match[2]);
    if (a === 127 || a === 10 || a === 0) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 169 && b === 254) return true;
  }
  return false;
}

function detectCloudProviderFromHost(hostname: string): ExternalCloudProvider {
  const host = hostname.toLowerCase();
  if (
    host === 'disk.yandex.ru' ||
    host === 'disk.yandex.com' ||
    host === 'yadi.sk' ||
    host.endsWith('.disk.yandex.ru')
  ) {
    return 'yandex_disk';
  }
  if (
    host === 'drive.google.com' ||
    host === 'docs.google.com' ||
    host.endsWith('.drive.google.com')
  ) {
    return 'google_drive';
  }
  if (host === 'cloud.mail.ru' || host.endsWith('.cloud.mail.ru')) {
    return 'mail_cloud';
  }
  if (
    host === '1drv.ms' ||
    host === 'onedrive.live.com' ||
    host.endsWith('.sharepoint.com')
  ) {
    return 'onedrive';
  }
  return 'external';
}

function getCloudProviderLabel(provider?: ExternalCloudProvider): string {
  switch (provider) {
    case 'yandex_disk': return 'Яндекс Диск';
    case 'google_drive': return 'Google Диск';
    case 'mail_cloud': return 'Облако Mail';
    case 'onedrive': return 'OneDrive';
    default: return 'Внешняя ссылка';
  }
}

type ValidatedExternalLink =
  | { ok: true; url: string; hostname: string; provider: ExternalCloudProvider; trusted: boolean }
  | { ok: false; error: string };

export function validateExternalHttpsUrl(raw?: string): ValidatedExternalLink {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return { ok: false, error: 'Ссылка не указана.' };

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'Некорректный формат ссылки.' };
  }

  if (parsed.protocol !== 'https:') {
    return { ok: false, error: 'Разрешены только защищённые ссылки https://.' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: 'Ссылки с логином или паролем в адресе запрещены.' };
  }

  const hostLower = parsed.hostname.toLowerCase();
  if (!hostLower || !hostLower.includes('.') || isLoopbackOrPrivateHost(hostLower)) {
    return { ok: false, error: 'Локальные или некорректные домены запрещены.' };
  }

  const provider = detectCloudProviderFromHost(hostLower);
  return {
    ok: true,
    url: parsed.toString(),
    hostname: hostLower,
    provider,
    trusted: provider !== 'external',
  };
}

interface NormalizedAttachment {
  key: string;
  id: string;
  name: string;
  mime: string;
  size: number;
  uploadedAt: string;
  uploadedBy: string;
  isExternalLink: boolean;
  externalUrl?: string;
  externalProvider?: ExternalCloudProvider;
  declaredSizeLabel?: string;
  accessNote?: string;
  linkStatus?: ExternalLinkStatus;
}

function normalizeAttachment(raw: RequestAttachmentItem, idx: number): NormalizedAttachment {
  const id = String(raw.id || raw.refId || raw.fileId || `att-${idx}`);
  const isExternalLink = raw.storageKind === 'external_link' || Boolean(raw.externalUrl);
  const externalUrl = raw.externalUrl ? String(raw.externalUrl).trim() : undefined;
  const name = String(raw.name || raw.label || externalUrl || id);
  const key = isExternalLink && externalUrl ? `ext:${externalUrl}` : `file:${id}`;
  return {
    key,
    id,
    name,
    mime: String(raw.mime || 'application/octet-stream'),
    size: Number(raw.size ?? 0),
    uploadedAt: String(raw.uploadedAt || ''),
    uploadedBy: String(raw.uploadedBy || ''),
    isExternalLink,
    externalUrl,
    externalProvider: raw.externalProvider,
    declaredSizeLabel: raw.declaredSizeLabel?.trim() || undefined,
    accessNote: raw.accessNote?.trim() || undefined,
    linkStatus: raw.linkStatus,
  };
}

export interface RequestCardProps { requestId: string; onBack?: () => void }

export const RequestCard: React.FC<RequestCardProps> = ({ requestId, onBack }) => {
  const [data, setData] = useState<StaffRequestDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [offlineMsg, setOfflineMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<'positions' | 'versions' | 'files' | 'journal'>('positions');
  const [files, setFiles] = useState<RequestAttachmentItem[]>([]);
  const [filesLoaded, setFilesLoaded] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [askOpen, setAskOpen] = useState(false);
  const [askText, setAskText] = useState('');
  const [closeOpen, setCloseOpen] = useState(false);
  const [closeReason, setCloseReason] = useState('');
  const [dialog, setDialog] = useState<{ pos: StaffPositionItem; mode: DecisionMode } | null>(null);
  const [pendingExternalLink, setPendingExternalLink] = useState<{ name: string; url: string; hostname: string } | null>(null);

  const load = useCallback(async (signal?: AbortSignal) => {
    setError(null);
    try {
      const res = await fetch(`/api/portal/requests/${encodeURIComponent(requestId)}`, { credentials: 'include', signal });
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; code?: string; message?: string; request?: StaffRequestDetail };
      if (signal?.aborted) return;
      if (res.status === 503 || json.code === 'PORTAL_OFFLINE') { setOfflineMsg(json.message || 'Нет связи с кабинетом проектировщика.'); return; }
      if (!res.ok || !json.ok || !json.request) { setError(json.message || 'Не удалось загрузить заявку.'); return; }
      setOfflineMsg(null); setData(json.request);
    } catch (err) {
      if (signal?.aborted || (err as { name?: string })?.name === 'AbortError') return;
      setOfflineMsg('Нет связи с кабинетом проектировщика.');
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, [requestId]);

  useEffect(() => {
    const controller = new AbortController();
    setData(null);
    setFiles([]);
    setFilesLoaded(false);
    setError(null);
    setLoading(true);
    void load(controller.signal);
    return () => { controller.abort(); };
  }, [load]);

  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;
    setFiles([]);
    setFilesLoaded(false);
    fetch(`/api/portal/requests/${encodeURIComponent(requestId)}/files`, { credentials: 'include', signal: controller.signal })
      .then((r) => r.json().catch(() => ({})))
      .then((j: { ok?: boolean; files?: RequestAttachmentItem[] }) => {
        if (!cancelled && j.ok && Array.isArray(j.files)) setFiles(j.files);
      })
      .catch(() => undefined)
      .finally(() => { if (!cancelled) setFilesLoaded(true); });
    return () => { cancelled = true; controller.abort(); };
  }, [requestId]);

  const allAttachments = useMemo<NormalizedAttachment[]>(() => {
    const merged: NormalizedAttachment[] = [];
    const seen = new Set<string>();
    const sources: RequestAttachmentItem[] = [
      ...(Array.isArray(data?.attachments) ? data.attachments : []),
      ...files,
    ];
    sources.forEach((raw, idx) => {
      const item = normalizeAttachment(raw, idx);
      if (seen.has(item.key)) return;
      seen.add(item.key);
      merged.push(item);
    });
    return merged;
  }, [data?.attachments, files]);

  const handleOpenExternalLink = useCallback((item: NormalizedAttachment) => {
    const check = validateExternalHttpsUrl(item.externalUrl);
    if (check.ok === false) { // `=== false` сужает тип и без strictNullChecks
      setError(`Невозможно открыть ссылку «${item.name}»: ${check.error}`);
      return;
    }
    if (check.trusted) {
      window.open(check.url, '_blank', 'noopener,noreferrer');
      return;
    }
    setPendingExternalLink({ name: item.name, url: check.url, hostname: check.hostname });
  }, []);

  const postJson = async (url: string, body: Record<string, unknown>, key: string): Promise<boolean> => {
    setBusyAction(key); setError(null);
    try {
      const res = await fetch(url, { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; code?: string; message?: string };
      if (res.status === 503 || json.code === 'PORTAL_OFFLINE') { setOfflineMsg(json.message || 'Нет связи с кабинетом.'); return false; }
      if (!res.ok || !json.ok) { setError(json.message || 'Ошибка операции.'); return false; }
      await load(); return true;
    } catch { setOfflineMsg('Нет связи с кабинетом.'); return false; } finally { setBusyAction(null); }
  };

  if (loading && !data) return <div className="p-6 text-xs text-[var(--flux-text-muted)]">Загрузка заявки…</div>;
  if (!data) return <div className="p-6 text-xs text-[var(--flux-bad-text)]" role="alert">{error || offlineMsg || 'Заявка не найдена.'}</div>;

  const readOnly = Boolean(offlineMsg);
  const creationModeLabel = data.creationMode ? CREATION_MODE_LABELS[data.creationMode] : null;

  return (
    <div className="flex flex-col flex-1 min-h-0 overflow-auto p-4 space-y-4">
      {offlineMsg && <div role="status" className="fx-note fx-note-warn border border-[var(--flux-line)] rounded px-3">{offlineMsg} Показаны последние загруженные данные, действия отключены.</div>}
      {error && <div role="alert" className="rounded border border-[var(--flux-line)] bg-[var(--flux-bad-soft)] px-3 py-2 text-xs text-[var(--flux-bad-text)]">{error}</div>}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--flux-line)] pb-3">
        <div className="flex items-center gap-3">
          {onBack && <button type="button" onClick={onBack} className="fx-btn fx-btn-sm">← К списку</button>}
          <div>
            <div className="flex flex-wrap items-center gap-2 font-semibold text-sm">
              <span>{data.code} · {data.projectName || data.title}</span>
              {creationModeLabel && (
                <span className="fx-badge font-normal">{creationModeLabel}</span>
              )}
            </div>
            <div className="text-xs text-[var(--flux-text-muted)]">{data.orgName} · {INTERNAL_STATUS_LABELS[data.status]} (проектировщик видит: {data.externalLabel})</div>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <SlaBar sla={data.sla} />
          {!readOnly && data.allowed.includes('accept') && <button type="button" disabled={busyAction !== null} onClick={() => void postJson(`/api/portal/requests/${data.id}/accept`, {}, 'accept')} className="fx-btn fx-btn-primary fx-btn-sm">Принять</button>}
          {!readOnly && data.allowed.includes('ask') && <button type="button" disabled={busyAction !== null} aria-expanded={askOpen} onClick={() => setAskOpen((v) => !v)} className="fx-btn fx-btn-sm">Вопрос проектировщику…</button>}
          {!readOnly && data.allowed.includes('close') && <button type="button" disabled={busyAction !== null} aria-expanded={closeOpen} onClick={() => setCloseOpen((v) => !v)} className="fx-btn fx-btn-danger fx-btn-sm">Закрыть заявку…</button>}
        </div>
      </div>

      {closeOpen && (
        <form className="flex gap-2" onSubmit={async (e) => { e.preventDefault(); if (!closeReason.trim()) { setError('Укажите причину закрытия: проектировщик её увидит.'); return; } if (await postJson(`/api/portal/requests/${data.id}/close`, { reason: closeReason.trim() }, 'close')) { setCloseReason(''); setCloseOpen(false); } }}>
          <input autoFocus value={closeReason} onChange={(e) => setCloseReason(e.target.value)} placeholder="Причина закрытия *" aria-label="Причина закрытия" className="fx-input h-7 flex-1" />
          <button type="submit" disabled={busyAction !== null} className="fx-btn fx-btn-danger-fill fx-btn-sm">Закрыть</button>
          <button type="button" onClick={() => setCloseOpen(false)} className="fx-btn fx-btn-sm">Отмена</button>
        </form>
      )}

      {askOpen && (
        <div className="flex gap-2">
          <input autoFocus aria-label="Вопрос проектировщику" value={askText} onChange={(e) => setAskText(e.target.value)} placeholder="Текст вопроса проектировщику…" className="fx-input h-7 flex-1" onKeyDown={(e) => { if (e.key === 'Enter' && askText.trim() && busyAction === null) e.currentTarget.nextElementSibling instanceof HTMLButtonElement && e.currentTarget.nextElementSibling.click(); }} />
          <button type="button" disabled={!askText.trim() || busyAction !== null} onClick={async () => { if (await postJson(`/api/portal/requests/${data.id}/ask`, { text: askText.trim() }, 'ask')) { setAskText(''); setAskOpen(false); } }} className="fx-btn fx-btn-primary fx-btn-sm">Отправить</button>
        </div>
      )}

      <div className="-mx-4">
        <RequestTabs
          label="Разделы заявки"
          value={tab}
          onChange={(id: 'positions' | 'versions' | 'files' | 'journal') => setTab(id)}
          tabs={[
            { id: 'positions' as const, label: 'Позиции', count: data.positions.length },
            { id: 'versions' as const, label: 'Версии', count: data.resultVersions.length },
            { id: 'files' as const, label: 'Файлы', count: allAttachments.length },
            { id: 'journal' as const, label: 'Журнал', count: data.events.length },
          ]}
        />
      </div>

      {tab === 'positions' && (
        <>
          {data.creationMode === 'by_files' && data.positions.length === 0 && allAttachments.length > 0 && (
            <div className="fx-note border border-[var(--flux-line)] rounded px-3 py-2 text-xs flex items-center justify-between gap-3">
              <span>Заявка создана в режиме «По файлам» — исходные материалы и облачные ссылки находятся на вкладке «Файлы» ({allAttachments.length}).</span>
              <button type="button" onClick={() => setTab('files')} className="fx-btn fx-btn-sm shrink-0">Открыть файлы</button>
            </div>
          )}
          <PositionsTable positions={data.positions} busyId={busyAction} readOnly={readOnly}
            onTake={(pid) => void postJson(`/api/portal/positions/${pid}/take`, {}, pid)}
            onVerify={(pid) => void postJson(`/api/portal/positions/${pid}/decide`, { decision: 'verified' }, pid)}
            onOpenDecision={(pos, mode) => setDialog({ pos, mode })} />
        </>
      )}

      {tab === 'files' && (
        <div className="border border-[var(--flux-line)] rounded-[var(--flux-radius-md)] bg-[var(--flux-surface)]">
          {!filesLoaded && allAttachments.length === 0 ? (
            <div className="p-4 text-xs text-[var(--flux-text-muted)]">Загрузка файлов…</div>
          ) : allAttachments.length === 0 ? (
            <div className="fx-empty py-8">
              <div className="fx-empty-title">Проектировщик не приложил файлы</div>
              <div className="fx-empty-text">Когда проектировщик прикрепит файлы или облачные ссылки к заявке или переписке, они появятся здесь.</div>
            </div>
          ) : (
            <div className="divide-y divide-[var(--flux-line)]">
              {allAttachments.map((f) => {
                if (f.isExternalLink) {
                  const check = validateExternalHttpsUrl(f.externalUrl);
                  const effectiveProvider = check.ok ? check.provider : (f.externalProvider ?? 'external');
                  const providerLabel = getCloudProviderLabel(effectiveProvider);
                  const statusMeta = f.linkStatus ? LINK_STATUS_LABELS[f.linkStatus] : null;
                  return (
                    <div key={f.key} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs bg-[var(--flux-sel)]/40">
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="fx-badge fx-badge-accent">{providerLabel}</span>
                          {statusMeta && <span className={statusMeta.badgeClass}>{statusMeta.label}</span>}
                          <span className="font-medium truncate">{f.name}</span>
                        </div>
                        {f.externalUrl && (
                          <div className="font-mono text-[11px] truncate text-[var(--flux-text-muted)]" title={f.externalUrl}>
                            {f.externalUrl}
                          </div>
                        )}
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[var(--flux-text-muted)]">
                          {f.declaredSizeLabel && <span>Размер: {f.declaredSizeLabel}</span>}
                          {f.accessNote && <span>Доступ: {f.accessNote}</span>}
                          {f.uploadedBy && <span>· {f.uploadedBy}</span>}
                          {check.ok === false && <span className="text-[var(--flux-bad-text)]">{check.error}</span>}
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={!check.ok}
                        title={check.ok === true ? (check.trusted ? `Открыть ${providerLabel}` : `Внешний домен: ${check.hostname}`) : check.ok === false ? check.error : ''}
                        onClick={() => handleOpenExternalLink(f)}
                        className="fx-btn fx-btn-primary fx-btn-sm shrink-0"
                      >
                        Открыть ссылку
                      </button>
                    </div>
                  );
                }

                return (
                  <div key={f.key} className="flex items-center justify-between gap-3 px-4 py-2.5 text-xs">
                    <div className="min-w-0">
                      <div className="font-medium truncate">{f.name}</div>
                      <div className="text-[var(--flux-text-muted)]">
                        {f.size > 0 ? `${Math.max(1, Math.round(f.size / 1024))} КБ` : ''}{f.uploadedBy ? ` · ${f.uploadedBy}` : ''}
                      </div>
                    </div>
                    <a
                      href={`/api/portal/requests/${encodeURIComponent(data.id)}/files/${encodeURIComponent(f.id)}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="fx-btn fx-btn-sm shrink-0"
                    >
                      Скачать
                    </a>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {pendingExternalLink && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Переход по внешней ссылке"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
        >
          <div className="w-full max-w-md rounded-[var(--flux-radius-md)] border border-[var(--flux-line)] bg-[var(--flux-surface)] p-4 shadow-lg space-y-3 text-xs">
            <div className="font-semibold text-sm">Переход на сторонний домен</div>
            <p className="text-[var(--flux-text-muted)]">
              Ссылка «{pendingExternalLink.name}» ведёт на нестандартный внешний домен <b>{pendingExternalLink.hostname}</b> (не относится к доверенным облачным хранилищам). Убедитесь, что вы доверяете источнику.
            </p>
            <div className="rounded border border-[var(--flux-line)] bg-[var(--flux-sel)] px-2.5 py-1.5 font-mono text-[11px] break-all">
              {pendingExternalLink.url}
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <button type="button" onClick={() => setPendingExternalLink(null)} className="fx-btn fx-btn-sm">
                Отмена
              </button>
              <button
                type="button"
                onClick={() => {
                  window.open(pendingExternalLink.url, '_blank', 'noopener,noreferrer');
                  setPendingExternalLink(null);
                }}
                className="fx-btn fx-btn-primary fx-btn-sm"
              >
                Открыть ссылку
              </button>
            </div>
          </div>
        </div>
      )}

      {tab === 'versions' && (
        <ResultVersions versions={data.resultVersions} positions={data.positions} approvedVersion={data.approvedVersion}
          canPublish={data.allowed.includes('publish')} readOnly={readOnly} busy={busyAction === 'publish'}
          onPublish={async (note) => { await postJson(`/api/portal/requests/${data.id}/publish`, note ? { note } : {}, 'publish'); }} />
      )}
      {tab === 'journal' && (
        <div className="space-y-1 text-xs">
          {data.events.length === 0 && <div className="fx-empty py-8"><div className="fx-empty-title">Событий пока нет</div></div>}
          {data.events.map((ev, idx) => { const t = new Date(ev.at || ev.createdAt || ''); return <div key={ev.id ?? idx} className="flex gap-3 border-b border-[var(--flux-line)] px-1 py-1.5"><span className="w-32 shrink-0 tabular-nums text-[var(--flux-text-muted)]">{Number.isNaN(t.getTime()) ? '' : t.toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</span><span><b>{ev.actorName || 'Система'}</b> · {ev.summary || ev.type}</span></div>; })}
        </div>
      )}

      {dialog && (
        <DecisionDialog open={Boolean(dialog)} mode={dialog.mode} positionLabel={dialog.pos.systemTag} busy={busyAction === dialog.pos.id}
          onClose={() => setDialog(null)}
          onSubmit={async (payload: DecisionPayload) => { if (await postJson(`/api/portal/positions/${dialog.pos.id}/decide`, payload as unknown as Record<string, unknown>, dialog.pos.id)) setDialog(null); }} />
      )}
    </div>
  );
};
