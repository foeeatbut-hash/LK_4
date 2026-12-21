import React, { useCallback, useEffect, useState } from 'react';
import { RefreshCw, ShieldCheck } from 'lucide-react';
import { RepLinksPanel } from './RepLinksPanel';

export interface PendingAccessApplication {
  userId: string; fullName: string; email: string; phone: string; orgName: string; inn: string; city: string;
  repStaffId: string; repStaffName: string; region: string; status: 'pending' | 'confirmed' | 'rejected'; createdAt: string;
}

const fmt = (iso: string) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }); };

export const AccessTab: React.FC<{ currentUserId?: string; isCoordinator?: boolean; apiBase?: string }> = ({ currentUserId, isCoordinator = false, apiBase = '/api/portal' }) => {
  const [apps, setApps] = useState<PendingAccessApplication[]>([]);
  const [loading, setLoading] = useState(true);
  const [offline, setOffline] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [crmById, setCrmById] = useState<Record<string, string>>({});
  const [rejectFor, setRejectFor] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  const loadApps = useCallback(async () => {
    setLoading(true); setError(null);
    try {
      const res = await fetch(`${apiBase}/access?status=pending`, { credentials: 'include' });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; code?: string; message?: string; applications?: PendingAccessApplication[] };
      if (res.status === 503 || data.code === 'PORTAL_OFFLINE') { setOffline(true); return; }
      setOffline(false);
      if (!res.ok || !data.ok) throw new Error(data.message || 'Не удалось загрузить анкеты.');
      // Анкеты по моим ссылкам — первыми.
      const list = Array.isArray(data.applications) ? data.applications : [];
      setApps([...list].sort((a, b) => Number(b.repStaffId === currentUserId) - Number(a.repStaffId === currentUserId)));
    } catch (e) { setError(e instanceof Error ? e.message : 'Ошибка загрузки.'); } finally { setLoading(false); }
  }, [apiBase, currentUserId]);

  useEffect(() => { void loadApps(); }, [loadApps]);

  const decide = async (app: PendingAccessApplication, kind: 'confirm' | 'reject', body: Record<string, unknown>) => {
    setBusyId(app.userId); setError(null);
    try {
      const res = await fetch(`${apiBase}/access/${encodeURIComponent(app.userId)}/${kind}`, {
        method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      const d = (await res.json().catch(() => ({}))) as { code?: string; message?: string };
      if (res.status === 503 || d.code === 'PORTAL_OFFLINE') { setOffline(true); return; }
      if (!res.ok) { setError(d.message || 'Не удалось сохранить решение.'); return; }
      setApps((prev) => prev.filter((a) => a.userId !== app.userId));
      setRejectFor(null); setRejectReason('');
    } finally { setBusyId(null); }
  };

  return (
    <div className="p-4 space-y-4 overflow-auto flex-1">
      {offline && <div className="fx-note fx-note-warn">Нет связи с кабинетом проектировщика: действия временно недоступны.</div>}
      <section className="border border-[var(--flux-line)] rounded-[var(--flux-radius-md)] bg-[var(--flux-surface)]">
        <div className="flex items-center justify-between px-4 py-2.5 border-b border-[var(--flux-line)]">
          <div className="flex items-center gap-2"><ShieldCheck className="w-4 h-4 text-[var(--flux-text-muted)]" /><h3 className="text-[13px] font-semibold">Анкеты на подтверждении <span className="tabular-nums text-[var(--flux-text-muted)] font-normal">{apps.length}</span></h3></div>
          <button type="button" onClick={() => void loadApps()} className="fx-btn fx-btn-sm"><RefreshCw className="w-3.5 h-3.5 mr-1" />Обновить</button>
        </div>
        {error && <div role="alert" className="px-4 py-2 fx-error">{error}</div>}
        {loading ? (
          <div className="p-4 space-y-2" aria-busy="true">{[0, 1, 2].map((i) => <div key={i} className="h-10 rounded bg-[var(--flux-sel)] animate-pulse" />)}</div>
        ) : apps.length === 0 ? (
          <div className="fx-empty py-8"><div className="fx-empty-title">Анкет на подтверждении нет</div></div>
        ) : (
          <ul className="divide-y divide-[var(--flux-line)]">
            {apps.map((app) => {
              const mine = app.repStaffId === currentUserId;
              const busy = busyId === app.userId;
              return (
                <li key={app.userId} className="px-4 py-3 text-[13px]">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="font-medium truncate">{app.fullName} <span className="text-[var(--flux-text-muted)] font-normal">· {app.orgName}</span>{mine && <span className="fx-badge fx-badge-accent ml-2">по вашей ссылке</span>}</div>
                      <div className="text-xs text-[var(--flux-text-muted)] tabular-nums">ИНН {app.inn || '—'} · {app.city || '—'} · {app.email} · {app.phone || 'без телефона'}</div>
                      <div className="text-xs text-[var(--flux-text-faint)]">{app.region} · ссылка: {app.repStaffName} · {fmt(app.createdAt)}</div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <input value={crmById[app.userId] ?? ''} onChange={(e) => setCrmById((p) => ({ ...p, [app.userId]: e.target.value }))} placeholder="ID в CRM" aria-label={`ID в CRM для ${app.fullName}`} className="fx-input h-7 w-28" />
                      <button type="button" disabled={offline || busy} onClick={() => void decide(app, 'confirm', { newOrg: { name: app.orgName, city: app.city }, crmId: crmById[app.userId]?.trim() || undefined })} className="fx-btn fx-btn-primary fx-btn-sm">Подтвердить</button>
                      <button type="button" disabled={offline || busy} onClick={() => { setRejectFor(rejectFor === app.userId ? null : app.userId); setRejectReason(''); }} className="fx-btn fx-btn-danger fx-btn-sm">Отклонить…</button>
                    </div>
                  </div>
                  {rejectFor === app.userId && (
                    <form className="mt-2 flex items-center gap-2" onSubmit={(e) => { e.preventDefault(); if (!rejectReason.trim()) { setError('Укажите причину отклонения: проектировщик её увидит.'); return; } void decide(app, 'reject', { reason: rejectReason.trim() }); }}>
                      <input autoFocus value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} placeholder="Причина отклонения *" aria-label="Причина отклонения" className="fx-input h-7 flex-1" />
                      <button type="submit" disabled={busy} className="fx-btn fx-btn-danger-fill fx-btn-sm">Отклонить</button>
                      <button type="button" onClick={() => setRejectFor(null)} className="fx-btn fx-btn-sm">Отмена</button>
                    </form>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>
      <RepLinksPanel currentUserId={currentUserId} isCoordinator={isCoordinator} offline={offline} onOfflineChange={setOffline} apiBase={apiBase} />
    </div>
  );
};
