import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RefreshCw, WifiOff } from 'lucide-react';
import { useRealTimeSync } from '../../components/SocketProvider';
import { useAppContext } from '../../store/policyStore';
import { can } from '../../lib/permissions';
import { QueueTab, type EngineerOption, type QueueCard, type QueueFilter } from './QueueTab';
import { MineTab } from './MineTab';
import { AllTab, type AllFilters, type RegistryRequestRow } from './AllTab';
import { AccessTab } from './AccessTab';
import { MessagesTab } from './MessagesTab';
import { SummaryTab } from './SummaryTab';
import { RequestCard } from './RequestCard';
import { RequestTabs } from './RequestTabs';

type TabId = 'queue' | 'mine' | 'all' | 'messages' | 'access' | 'summary';

export default function RequestsScreen() {
  const { user } = useAppContext();
  const { socket } = useRealTimeSync();
  const canAccess = can(user, 'requests.access');
  const canCoordinate = can(user, 'requests.coordinate');
  const canWork = can(user, 'requests.work') || canCoordinate;

  const [tab, setTab] = useState<TabId>('queue');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [offlineMsg, setOfflineMsg] = useState<string | null>(null);
  const [queueFilter, setQueueFilter] = useState<QueueFilter>('all');
  const [eqClass, setEqClass] = useState('');
  const [searchQ, setSearchQ] = useState('');
  const [queueItems, setQueueItems] = useState<QueueCard[]>([]);
  const [mineItems, setMineItems] = useState<QueueCard[]>([]);
  const [allItems, setAllItems] = useState<RegistryRequestRow[]>([]);
  const [allTotal, setAllTotal] = useState(0);
  const [allFilters, setAllFilters] = useState<AllFilters>({ status: '', org: '', engineer: '', from: '', to: '', q: '', page: 1 });
  const [waitingMessages, setWaitingMessages] = useState(0);
  const [messagesTick, setMessagesTick] = useState(0);
  const [loading, setLoading] = useState(true);
  const [newIds, setNewIds] = useState<Set<string>>(new Set());
  const [actionError, setActionError] = useState<string | null>(null);
  const [directoryEngineers, setDirectoryEngineers] = useState<Array<{ staffId: string; name: string }>>([]);
  useEffect(() => {
    if (!canCoordinate) return;
    fetch('/api/portal/engineers', { credentials: 'include' })
      .then((r) => r.json().catch(() => ({})))
      .then((d: { ok?: boolean; engineers?: Array<{ staffId: string; name: string }> }) => {
        if (d.ok && Array.isArray(d.engineers)) setDirectoryEngineers(d.engineers);
      })
      .catch(() => undefined);
  }, [canCoordinate]);
  // Список для «Назначить…»: инженеры, у которых уже есть заявки, и сам координатор, с числом заявок в работе.
  const engineers = useMemo<EngineerOption[]>(() => {
    const map = new Map<string, EngineerOption>();
    for (const d of directoryEngineers) {
      map.set(d.staffId, { staffId: d.staffId, name: d.name, activeCount: 0 });
    }
    for (const it of [...queueItems, ...mineItems]) {
      if (!it.assignedStaffId) continue;
      const cur = map.get(it.assignedStaffId) ?? { staffId: it.assignedStaffId, name: it.assignedStaffName || it.assignedStaffId, activeCount: 0 };
      cur.activeCount += 1;
      map.set(it.assignedStaffId, cur);
    }
    const meId = String((user as { id?: string } | null)?.id ?? '');
    if (meId && !map.has(meId)) map.set(meId, { staffId: meId, name: String((user as { name?: string } | null)?.name || 'Я'), activeCount: 0 });
    return [...map.values()].sort((a, b) => a.activeCount - b.activeCount || a.name.localeCompare(b.name, 'ru'));
  }, [directoryEngineers, queueItems, mineItems, user]);

  const postAction = async (url: string, body: unknown) => {
    setActionError(null);
    try {
      const res = await fetch(url, { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; code?: string; message?: string };
      if (res.status === 503 || data.code === 'PORTAL_OFFLINE') setOfflineMsg(data.message || 'Нет связи с кабинетом проектировщика.');
      else if (!res.ok || data.ok === false) setActionError(data.message || 'Не удалось выполнить действие.');
    } catch { setOfflineMsg('Нет связи с кабинетом проектировщика.'); }
  };

  const queueAbortRef = useRef<AbortController | null>(null);
  const queueSeqRef = useRef(0);
  const allAbortRef = useRef<AbortController | null>(null);
  const allSeqRef = useRef(0);

  useEffect(() => () => {
    queueAbortRef.current?.abort();
    allAbortRef.current?.abort();
  }, []);

  const loadQueue = useCallback(async () => {
    queueAbortRef.current?.abort();
    const controller = new AbortController();
    queueAbortRef.current = controller;
    const seq = ++queueSeqRef.current;
    setLoading(true);
    try {
      const qs = new URLSearchParams({ filter: tab === 'mine' ? 'mine' : queueFilter });
      if (eqClass) qs.set('class', eqClass);
      if (searchQ.trim()) qs.set('q', searchQ.trim());
      const res = await fetch(`/api/portal/queue?${qs.toString()}`, { credentials: 'include', signal: controller.signal });
      if (seq !== queueSeqRef.current) return;
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; code?: string; message?: string; items?: QueueCard[] };
      if (seq !== queueSeqRef.current) return;
      if (res.status === 503 || data.code === 'PORTAL_OFFLINE') { setOfflineMsg(data.message || 'Нет связи с кабинетом проектировщика.'); return; }
      setOfflineMsg(null);
      if (!res.ok) { setActionError(data.message || `Ошибка загрузки (${res.status}).`); return; }
      setActionError(null);
      if (Array.isArray(data.items)) {
        if (tab === 'mine') setMineItems(data.items); else setQueueItems(data.items);
      }
    } catch (err: any) {
      if (err?.name === 'AbortError' || seq !== queueSeqRef.current) return;
      setOfflineMsg('Нет связи с кабинетом проектировщика.');
    } finally {
      if (seq === queueSeqRef.current) setLoading(false);
    }
  }, [tab, queueFilter, eqClass, searchQ]);

  const loadAll = useCallback(async () => {
    allAbortRef.current?.abort();
    const controller = new AbortController();
    allAbortRef.current = controller;
    const seq = ++allSeqRef.current;
    setLoading(true);
    try {
      const qs = new URLSearchParams({ page: String(allFilters.page) });
      if (allFilters.status) qs.set('status', allFilters.status);
      if (allFilters.org) qs.set('org', allFilters.org);
      if (allFilters.engineer) qs.set('engineer', allFilters.engineer);
      if (allFilters.from) qs.set('from', allFilters.from);
      if (allFilters.to) qs.set('to', allFilters.to);
      if (allFilters.q) qs.set('q', allFilters.q);
      const res = await fetch(`/api/portal/requests?${qs.toString()}`, { credentials: 'include', signal: controller.signal });
      if (seq !== allSeqRef.current) return;
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; code?: string; message?: string; items?: RegistryRequestRow[]; total?: number };
      if (seq !== allSeqRef.current) return;
      if (res.status === 503 || data.code === 'PORTAL_OFFLINE') { setOfflineMsg(data.message || 'Нет связи с кабинетом проектировщика.'); return; }
      setOfflineMsg(null);
      if (!res.ok) { setActionError(data.message || `Ошибка загрузки (${res.status}).`); return; }
      setActionError(null);
      if (Array.isArray(data.items)) { setAllItems(data.items); setAllTotal(data.total ?? data.items.length); }
    } catch (err: any) {
      if (err?.name === 'AbortError' || seq !== allSeqRef.current) return;
      setOfflineMsg('Нет связи с кабинетом проектировщика.');
    } finally {
      if (seq === allSeqRef.current) setLoading(false);
    }
  }, [allFilters]);

  useEffect(() => {
    if (tab === 'queue' || tab === 'mine') void loadQueue();
    else if (tab === 'all') void loadAll();
  }, [tab, loadQueue, loadAll]);

  useEffect(() => {
    if (!socket) return;
    const onChanged = (payload: { requestId?: string; kind?: string }) => {
      if (payload?.kind === 'message.sent') { setMessagesTick((n) => n + 1); return; }
      if (payload?.kind === 'request.submitted' && payload.requestId) {
        setNewIds((prev) => new Set(prev).add(payload.requestId!));
      }
      if (tab === 'queue' || tab === 'mine') void loadQueue();
      else if (tab === 'all') void loadAll();
    };
    socket.on('portal:changed', onChanged);
    return () => { socket.off('portal:changed', onChanged); };
  }, [socket, tab, loadQueue, loadAll]);

  // Счётчик на вкладке «Сообщения» виден и тогда, когда открыта другая вкладка.
  useEffect(() => {
    if (tab === 'messages') return;
    const controller = new AbortController();
    fetch('/api/portal/threads?filter=waiting', { credentials: 'include', signal: controller.signal })
      .then((r) => r.json().catch(() => ({})))
      .then((d: { ok?: boolean; waiting?: number }) => { if (d.ok) setWaitingMessages(d.waiting ?? 0); })
      .catch(() => undefined);
    return () => controller.abort();
  }, [tab, messagesTick]);

  const openCard = (id: string) => {
    setNewIds((prev) => { const next = new Set(prev); next.delete(id); return next; });
    setSelectedId(id);
  };

  const handleAccept = async (id: string) => {
    await postAction(`/api/portal/requests/${encodeURIComponent(id)}/accept`, {});
    await loadQueue();
  };

  const handleAssign = async (id: string, staff: EngineerOption) => {
    await postAction(`/api/portal/requests/${encodeURIComponent(id)}/assign`, { staffId: staff.staffId, name: staff.name });
    await loadQueue();
  };

  const tabs: Array<{ id: TabId; label: string }> = [
    { id: 'queue', label: 'Очередь' },
    { id: 'mine', label: 'Мои' },
    { id: 'all', label: 'Все заявки' },
    { id: 'messages', label: 'Сообщения' },
    ...(canAccess ? [{ id: 'access' as const, label: 'Доступ' }] : []),
    ...(canCoordinate ? [{ id: 'summary' as const, label: 'Сводка' }] : []),
  ];

  return (
    <div className="flex flex-col h-full bg-[var(--flux-surface)] text-[var(--flux-text)]">
      <div className="flex items-end justify-between gap-2 pr-4">
        <div className="flex-1 min-w-0">
          <RequestTabs
            label="Разделы заявок"
            value={selectedId ? null : tab}
            onChange={(id) => { setSelectedId(null); setTab(id); }}
            tabs={tabs.map((t) => ({ ...t, count: t.id === 'queue' ? queueItems.length : t.id === 'messages' && waitingMessages > 0 ? waitingMessages : undefined }))}
          />
        </div>
        {/* У «Доступа» и «Сводки» своя кнопка обновления */}
        {tab !== 'access' && tab !== 'summary' && <button type="button" onClick={() => (tab === 'messages' ? setMessagesTick((n) => n + 1) : tab === 'all' ? void loadAll() : void loadQueue())} className="fx-btn fx-btn-sm mb-1 shrink-0"><RefreshCw className="w-3.5 h-3.5 mr-1" />Обновить</button>}
      </div>

      {offlineMsg && (
        <div className="flex items-center gap-2 px-4 py-2 text-xs bg-[var(--flux-sel)] text-[var(--flux-text)] border-b border-[var(--flux-line)]">
          <WifiOff className="w-3.5 h-3.5 shrink-0 text-[var(--flux-warn)]" /><span>{offlineMsg}</span>
        </div>
      )}

      {actionError && (
        <div role="alert" className="flex items-center justify-between gap-2 px-4 py-2 text-xs bg-[var(--flux-bad-soft)] text-[var(--flux-bad-text)] border-b border-[var(--flux-line)]">
          <span>{actionError}</span>
          <button type="button" className="fx-btn fx-btn-sm" onClick={() => setActionError(null)}>Закрыть</button>
        </div>
      )}

      {selectedId ? (
        <RequestCard requestId={selectedId} onBack={() => setSelectedId(null)} />
      ) : tab === 'queue' ? (
        <QueueTab items={queueItems} loading={loading} offline={Boolean(offlineMsg)} filter={queueFilter} onFilterChange={setQueueFilter} eqClass={eqClass} onClassChange={setEqClass} query={searchQ} onQueryChange={setSearchQ} canCoordinate={canCoordinate} engineers={engineers} newIds={newIds} onOpen={openCard} onAccept={handleAccept} onAssign={handleAssign} />
      ) : tab === 'mine' ? (
        <MineTab items={mineItems} loading={loading} offline={Boolean(offlineMsg)} eqClass={eqClass} onClassChange={setEqClass} query={searchQ} onQueryChange={setSearchQ} canCoordinate={canCoordinate} engineers={engineers} newIds={newIds} onOpen={openCard} onAccept={handleAccept} onAssign={handleAssign} />
      ) : tab === 'all' ? (
        <AllTab items={allItems} total={allTotal} pageSize={25} loading={loading} filters={allFilters} onFiltersChange={(p) => setAllFilters((prev) => ({ ...prev, ...p }))} onOpen={openCard} />
      ) : tab === 'messages' ? (
        <MessagesTab canReply={canWork} refreshKey={messagesTick} onWaitingChange={setWaitingMessages} onOffline={setOfflineMsg} onOpenRequest={openCard} />
      ) : tab === 'access' ? (
        <AccessTab currentUserId={(user as any)?.id} isCoordinator={canCoordinate} />
      ) : (
        <SummaryTab />
      )}
    </div>
  );
}
