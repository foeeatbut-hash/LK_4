import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Ban, Check, Copy, Link2, Plus } from 'lucide-react';

export interface RepLink {
  id: string; token?: string; tokenPrefix?: string; staffId: string; staffName: string; region: string;
  orgHint?: string; createdAt: string; expiresAt: string; revokedAt?: string; uses: number;
}
export interface RepLinksPanelProps { currentUserId?: string; isCoordinator?: boolean; offline?: boolean; portalBaseUrl?: string; onOfflineChange?: (offline: boolean) => void; apiBase?: string }
const formatDate = (iso: string) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? '—' : d.toLocaleDateString('ru-RU'); };

function readVitePortalPublicUrl(): string {
  const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
  const candidate =
    env?.VITE_LKOUT_PUBLIC_URL ||
    env?.VITE_PORTAL_PUBLIC_URL ||
    env?.VITE_LKOUT_URL ||
    '';
  return candidate.trim().replace(/\/+$/, '');
}

function resolveFallbackPortalBaseUrl(): string {
  if (typeof window === 'undefined') return 'http://localhost:3000';
  const host = window.location.hostname;
  if (host === 'localhost' || host === '127.0.0.1') {
    return `${window.location.protocol}//${host}:3000`;
  }
  return window.location.origin;
}

export const RepLinksPanel: React.FC<RepLinksPanelProps> = ({ currentUserId, isCoordinator = false, offline = false, portalBaseUrl, onOfflineChange, apiBase = '/api/portal' }) => {
  const [links, setLinks] = useState<RepLink[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [region, setRegion] = useState('');
  const [orgHint, setOrgHint] = useState('');
  const [expiresInDays, setExpiresInDays] = useState<30 | 90 | 180>(90);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [createdOnce, setCreatedOnce] = useState<{ id: string; url: string; region: string } | null>(null);
  const [backendPortalUrl, setBackendPortalUrl] = useState<string>('');

  const vitePortalUrl = useMemo(() => readVitePortalPublicUrl(), []);
  const effectivePortalBaseUrl = useMemo(() => {
    const chosen =
      portalBaseUrl?.trim() ||
      backendPortalUrl.trim() ||
      vitePortalUrl ||
      resolveFallbackPortalBaseUrl();
    return chosen.replace(/\/+$/, '');
  }, [portalBaseUrl, backendPortalUrl, vitePortalUrl]);

  useEffect(() => {
    if (portalBaseUrl?.trim()) return;
    let cancelled = false;
    fetch(`${apiBase}/config`, { credentials: 'include' })
      .then((r) => (r.ok ? r.json().catch(() => ({})) : {}))
      .then((cfg: { ok?: boolean; portalPublicUrl?: string }) => {
        if (!cancelled && cfg.ok && typeof cfg.portalPublicUrl === 'string' && cfg.portalPublicUrl.trim()) {
          setBackendPortalUrl(cfg.portalPublicUrl.trim().replace(/\/+$/, ''));
        }
      })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [apiBase, portalBaseUrl]);

  const onOfflineChangeRef = useRef(onOfflineChange);
  onOfflineChangeRef.current = onOfflineChange;

  const loadLinks = useCallback(async () => {
    setLoading(true); setError(null);
    try {
      const res = await fetch(`${apiBase}/rep-links`, { credentials: 'include' });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; code?: string; message?: string; links?: RepLink[]; portalPublicUrl?: string };
      if (res.status === 503 || data.code === 'PORTAL_OFFLINE') { onOfflineChangeRef.current?.(true); return; }
      onOfflineChangeRef.current?.(false);
      if (!res.ok || !data.ok) throw new Error(data.message || 'Не удалось загрузить ссылки.');
      if (typeof data.portalPublicUrl === 'string' && data.portalPublicUrl.trim()) {
        setBackendPortalUrl(data.portalPublicUrl.trim().replace(/\/+$/, ''));
      }
      setLinks(Array.isArray(data.links) ? data.links : []);
    } catch (e) { setError(e instanceof Error ? e.message : 'Ошибка загрузки ссылок.'); } finally { setLoading(false); }
  }, [apiBase]);

  useEffect(() => { void loadLinks(); }, [loadLinks]);

  const visibleLinks = useMemo(() => (!isCoordinator && currentUserId ? links.filter((l) => l.staffId === currentUserId) : links), [links, currentUserId, isCoordinator]);

  const buildRepRegisterUrl = useCallback(
    (token: string, overrideBaseUrl?: string) => {
      const base = (overrideBaseUrl?.trim() || effectivePortalBaseUrl).replace(/\/+$/, '');
      return `${base}/cabinet/register?rep=${encodeURIComponent(token)}`;
    },
    [effectivePortalBaseUrl],
  );

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (offline || busy || !region.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`${apiBase}/rep-links`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ region: region.trim(), orgHint: orgHint.trim() || undefined, expiresInDays }) });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; link?: RepLink; message?: string; portalPublicUrl?: string };
      if (res.ok && data.ok && data.link) {
        if (typeof data.portalPublicUrl === 'string' && data.portalPublicUrl.trim()) {
          setBackendPortalUrl(data.portalPublicUrl.trim().replace(/\/+$/, ''));
        }
        setLinks((prev) => [data.link!, ...prev]);
        if (data.link.token) {
          const resolvedBase = portalBaseUrl?.trim() || data.portalPublicUrl?.trim() || effectivePortalBaseUrl;
          setCreatedOnce({ id: data.link.id, region: data.link.region, url: buildRepRegisterUrl(data.link.token, resolvedBase) });
        }
        setRegion(''); setOrgHint(''); setShowForm(false);
      } else {
        setError(data.message || 'Не удалось создать ссылку.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ошибка сети при создании ссылки.');
    } finally {
      setBusy(false);
    }
  };

  const handleRevoke = async (link: RepLink) => {
    if (offline || busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`${apiBase}/rep-links/${encodeURIComponent(link.id)}`, { method: 'DELETE', credentials: 'include' });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; link?: RepLink; message?: string };
      if (res.ok && data.ok && data.link) setLinks((prev) => prev.map((x) => (x.id === link.id ? data.link! : x)));
      else setError(data.message || 'Не удалось отозвать ссылку.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ошибка сети при отзыве ссылки.');
    } finally {
      setBusy(false);
    }
  };

  const handleCopy = async (link: RepLink) => {
    try {
      if (!link.token) return;
      await navigator.clipboard.writeText(buildRepRegisterUrl(link.token));
      setCopiedId(link.id); setTimeout(() => setCopiedId(null), 1500);
    } catch { setError('Браузер не дал скопировать ссылку: разрешите доступ к буферу обмена.'); }
  };

  const nowMs = Date.now();
  return (
    <section className="border border-[var(--flux-line)] rounded-[var(--flux-radius-md)] bg-[var(--flux-surface)]">
      <div className="flex items-center justify-between px-4 py-2.5 border-b border-[var(--flux-line)]">
        <div className="flex items-center gap-2"><Link2 className="w-4 h-4 text-[var(--flux-text-muted)]" /><h3 className="text-[13px] font-semibold">Ссылки представителя</h3></div>
        <button type="button" disabled={offline} aria-expanded={showForm} onClick={() => setShowForm((v) => !v)} className="fx-btn fx-btn-primary fx-btn-sm"><Plus className="w-3.5 h-3.5 mr-1" />Новая ссылка</button>
      </div>
      {showForm && (
        <form onSubmit={handleCreate} className="px-4 py-3 border-b border-[var(--flux-line)] grid grid-cols-1 sm:grid-cols-[1fr_1fr_auto_auto] gap-2 items-end">
          <div className="fx-field"><label htmlFor="rl-region" className="fx-label">Регион *</label><input id="rl-region" autoFocus required value={region} onChange={(e) => setRegion(e.target.value)} className="fx-input h-7" /></div>
          <div className="fx-field"><label htmlFor="rl-org" className="fx-label">Подсказка организации</label><input id="rl-org" value={orgHint} onChange={(e) => setOrgHint(e.target.value)} className="fx-input h-7" /></div>
          <div className="fx-field"><label htmlFor="rl-days" className="fx-label">Действует</label>
            <select id="rl-days" value={expiresInDays} onChange={(e) => setExpiresInDays(Number(e.target.value) as 30 | 90 | 180)} className="fx-input h-7"><option value={30}>30 дней</option><option value={90}>90 дней</option><option value={180}>180 дней</option></select></div>
          <button type="submit" disabled={offline || busy} className="fx-btn fx-btn-primary fx-btn-sm h-7">Создать</button>
        </form>
      )}
      {createdOnce && (
        <div role="status" className="px-4 py-2.5 border-b border-[var(--flux-line)] bg-[var(--flux-sel)] flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="min-w-0">
            <div className="font-medium">Ссылка для региона «{createdOnce.region}» создана — скопируйте её сейчас (повторно токен не показывается):</div>
            <div className="font-mono text-[11px] truncate text-[var(--flux-text-muted)]">{createdOnce.url}</div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button type="button" onClick={() => { try { if (!navigator.clipboard?.writeText) { setError('Браузер не дал скопировать ссылку: разрешите доступ к буферу обмена.'); return; } void navigator.clipboard.writeText(createdOnce.url).then(() => { setCopiedId(createdOnce.id); setTimeout(() => setCopiedId(null), 1500); }).catch(() => { setError('Браузер не дал скопировать ссылку: разрешите доступ к буферу обмена.'); }); } catch { setError('Браузер не дал скопировать ссылку: разрешите доступ к буферу обмена.'); } }} className="fx-btn fx-btn-primary fx-btn-sm">
              {copiedId === createdOnce.id ? 'Скопировано' : 'Скопировать ссылку'}
            </button>
            <button type="button" onClick={() => setCreatedOnce(null)} className="fx-btn fx-btn-sm">Скрыть</button>
          </div>
        </div>
      )}
      {error && <div role="alert" className="px-4 py-2 fx-error">{error}</div>}
      {loading ? (
        <div className="p-4 space-y-2" aria-busy="true">{[0, 1].map((i) => <div key={i} className="h-8 rounded bg-[var(--flux-sel)] animate-pulse" />)}</div>
      ) : visibleLinks.length === 0 ? (
        <div className="fx-empty py-8"><div className="fx-empty-title">Ссылок пока нет</div><div className="fx-empty-text">Создайте ссылку и передайте её проектировщику региона.</div></div>
      ) : (
        <table className="fx-table w-full">
          <thead><tr><th>Регион</th><th>Организация</th><th className="w-28">Создана</th><th className="w-28">Действует до</th><th className="w-16 text-right">Исп.</th><th className="w-48 text-right">Действия</th></tr></thead>
          <tbody>
            {visibleLinks.map((link) => {
              const expired = Date.parse(link.expiresAt) < nowMs;
              const dead = Boolean(link.revokedAt) || expired;
              return (
                <tr key={link.id} className={dead ? 'opacity-60' : ''}>
                  <td className="font-medium">{link.region}{link.revokedAt && <span className="fx-badge fx-badge-bad ml-2">отозвана</span>}{!link.revokedAt && expired && <span className="fx-badge ml-2">истекла</span>}</td>
                  <td className="text-[var(--flux-text-muted)]">{link.orgHint || '—'}</td>
                  <td className="tabular-nums text-[var(--flux-text-muted)]">{formatDate(link.createdAt)}</td>
                  <td className="tabular-nums">{formatDate(link.expiresAt)}</td>
                  <td className="text-right tabular-nums">{link.uses}</td>
                  <td className="text-right">
                    <div className="inline-flex gap-1">
                      {link.token ? <button type="button" disabled={dead} onClick={() => void handleCopy(link)} className="fx-btn fx-btn-sm">{copiedId === link.id ? <><Check className="w-3 h-3 mr-1" />Скопировано</> : <><Copy className="w-3 h-3 mr-1" />Скопировать</>}</button> : <span className="font-mono text-[11px] text-[var(--flux-text-muted)] px-1.5 self-center" title="Токен хранится в виде хеша">{link.tokenPrefix ? `${link.tokenPrefix}…` : 'хеш'}</span>}
                      {!link.revokedAt && <button type="button" disabled={offline || busy} onClick={() => void handleRevoke(link)} className="fx-btn fx-btn-danger fx-btn-sm"><Ban className="w-3 h-3 mr-1" />Отозвать</button>}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </section>
  );
};
