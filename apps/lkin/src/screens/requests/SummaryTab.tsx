import React, { useCallback, useEffect, useState } from 'react';
import * as XLSX from 'xlsx';
import { Download, RefreshCw } from 'lucide-react';

export interface EngineerLoadRow {
  staffId: string;
  staffName: string;
  activeRequests: number;
  activePositions: number;
  overdueRequests: number;
  decidedInPeriod: number;
}

export interface PilotSummary {
  period: { from: string; to: string };
  eventsCount: number;
  requests: { total: number; active: number; closed: number };
  checks: { total: number; autoCount: number; manualCount: number; autoSharePct: number; manualSharePct: number };
  sla: { overdueCount: number; overdueSharePct: number };
  decisions: {
    total: number; verified: number; corrected: number; rejected: number;
    correctedSharePct: number; rejectedSharePct: number; correctedOrRejectedSharePct: number;
  };
  results: { published: number; approved: number; returned: number; approvedSharePct: number; returnedSharePct: number };
  engineers: EngineerLoadRow[];
}

type PeriodPreset = '28d' | '90d' | 'custom';
const toDateInput = (d: Date) => d.toISOString().slice(0, 10);
const presetDates = (preset: Exclude<PeriodPreset, 'custom'>) => {
  const now = new Date();
  const days = preset === '28d' ? 28 : 90;
  return { from: toDateInput(new Date(now.getTime() - days * 86_400_000)), to: toDateInput(now) };
};

export const SummaryTab: React.FC = () => {
  const [preset, setPreset] = useState<PeriodPreset>('28d');
  const [range, setRange] = useState(() => presetDates('28d'));
  const [data, setData] = useState<PilotSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [offline, setOffline] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (from: string, to: string) => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({ from, to });
      const res = await fetch(`/api/portal/summary?${qs.toString()}`, { credentials: 'include' });
      const json = (await res.json().catch(() => null)) as { ok?: boolean; code?: string; message?: string; summary?: PilotSummary } | null;
      if (res.status === 503 || json?.code === 'PORTAL_OFFLINE') { setOffline(true); return; }
      if (!res.ok || !json?.ok || !json.summary) { setError(json?.message || `Ошибка загрузки сводки (${res.status}).`); return; }
      setOffline(false);
      setData(json.summary);
    } catch {
      setOffline(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(range.from, range.to); }, [load, range.from, range.to]);

  const applyPreset = (next: PeriodPreset) => {
    setPreset(next);
    if (next !== 'custom') setRange(presetDates(next));
  };

  const exportXlsx = () => {
    if (!data) return;
    const kpiRows = [
      { Показатель: 'Период с', Значение: range.from },
      { Показатель: 'Период по', Значение: range.to },
      { Показатель: 'Заявок за период', Значение: data.requests.total },
      { Показатель: 'Автопроверок, %', Значение: data.checks.autoSharePct },
      { Показатель: 'Ручных проверок, %', Значение: data.checks.manualSharePct },
      { Показатель: 'Просрочек SLA, шт', Значение: data.sla.overdueCount },
      { Показатель: 'Просрочек SLA, %', Значение: data.sla.overdueSharePct },
      { Показатель: 'Исправлено позиций, %', Значение: data.decisions.correctedSharePct },
      { Показатель: 'Отклонено позиций, %', Значение: data.decisions.rejectedSharePct },
      { Показатель: 'Принятые результаты, %', Значение: data.results.approvedSharePct },
      { Показатель: 'Возвраты результатов, %', Значение: data.results.returnedSharePct },
    ];
    const engRows = data.engineers.map((e) => ({
      Инженер: e.staffName, 'Заявок в работе': e.activeRequests, 'Позиций в работе': e.activePositions,
      'Просрочено SLA': e.overdueRequests, 'Решено за период': e.decidedInPeriod,
    }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(kpiRows), 'Показатели');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(engRows), 'Нагрузка инженеров');
    XLSX.writeFile(wb, `svodka-pilota-${range.from}_${range.to}.xlsx`);
  };

  const isEmpty = data !== null && data.eventsCount === 0 && data.requests.total === 0;

  return (
    <div className="flex flex-col gap-4 p-4 text-[13px] overflow-auto flex-1">
      {offline && <div className="fx-note fx-note-warn border border-[var(--flux-line)] rounded px-3">Нет связи с кабинетом проектировщика. Показаны последние загруженные данные.</div>}
      {error && <div role="alert" className="rounded border border-[var(--flux-line)] bg-[var(--flux-bad-soft)] px-3 py-2 text-[var(--flux-bad-text)]">{error}</div>}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {([['28d', '4 недели'], ['90d', 'Квартал'], ['custom', 'Свой период']] as const).map(([id, label]) => (
            <button key={id} type="button" onClick={() => applyPreset(id)}
              aria-pressed={preset === id} className={`fx-btn fx-btn-sm ${preset === id ? 'fx-btn-primary' : ''}`}>
              {label}
            </button>
          ))}
          {preset === 'custom' && (
            <div className="flex items-center gap-1.5">
              <input type="date" value={range.from} max={range.to} onChange={(e) => setRange((r) => ({ ...r, from: e.target.value }))} className="fx-input h-7" />
              <span>—</span>
              <input type="date" value={range.to} min={range.from} onChange={(e) => setRange((r) => ({ ...r, to: e.target.value }))} className="fx-input h-7" />
            </div>
          )}
        </div>
        <div className="flex items-center gap-2">
          <button type="button" disabled={loading} onClick={() => void load(range.from, range.to)} className="fx-btn fx-btn-sm">
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} /> Обновить
          </button>
          <button type="button" disabled={!data || isEmpty} onClick={exportXlsx} className="fx-btn fx-btn-primary fx-btn-sm">
            <Download className="h-4 w-4" /> Выгрузить .xlsx
          </button>
        </div>
      </div>
      {isEmpty ? (
        <div className="fx-empty py-16"><div className="fx-empty-title">За этот период событий нет</div></div>
      ) : data ? (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
            <KpiCard title="Заявки за период" value={String(data.requests.total)} sub={`в работе: ${data.requests.active} · закрыто: ${data.requests.closed}`} />
            <KpiCard title="Авто / ручные проверки" value={`${data.checks.autoSharePct}% / ${data.checks.manualSharePct}%`} sub={`авто: ${data.checks.autoCount} · инженер: ${data.checks.manualCount}`} />
            <KpiCard title="Просрочки SLA" value={`${data.sla.overdueSharePct}%`} sub={`просрочено заявок: ${data.sla.overdueCount}`} />
            <KpiCard title="Исправлено / отклонено" value={`${data.decisions.correctedOrRejectedSharePct}%`} sub={`испр.: ${data.decisions.corrected} · откл.: ${data.decisions.rejected} из ${data.decisions.total}`} />
            <KpiCard title="Принятые результаты" value={`${data.results.approvedSharePct}%`} sub={`принято: ${data.results.approved} · возврат: ${data.results.returned} из ${data.results.published}`} />
          </div>
          <div className="border border-[var(--flux-line)] rounded-[var(--flux-radius-md)]">
            <div className="border-b border-[var(--flux-line)] px-4 py-2 font-semibold">Нагрузка по инженерам</div>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left">
                <thead>
                  <tr className="border-b border-[var(--flux-line)] bg-[var(--flux-bg)] text-xs text-[var(--flux-text-muted)]">
                    <th className="px-4 py-2">Инженер</th>
                    <th className="px-4 py-2 text-right">Заявок в работе</th>
                    <th className="px-4 py-2 text-right">Позиций в работе</th>
                    <th className="px-4 py-2 text-right">Просрочено SLA</th>
                    <th className="px-4 py-2 text-right">Решено за период</th>
                  </tr>
                </thead>
                <tbody>
                  {data.engineers.length === 0 ? (
                    <tr><td colSpan={5} className="px-4 py-4 text-center text-[var(--flux-text-muted)]">Нет данных по инженерам</td></tr>
                  ) : data.engineers.map((row) => (
                    <tr key={row.staffId} className="border-b border-[var(--flux-line)] last:border-0 tabular-nums">
                      <td className="px-4 py-2 font-medium">{row.staffName}</td>
                      <td className="px-4 py-2 text-right">{row.activeRequests}</td>
                      <td className="px-4 py-2 text-right">{row.activePositions}</td>
                      <td className="px-4 py-2 text-right">{row.overdueRequests}</td>
                      <td className="px-4 py-2 text-right">{row.decidedInPeriod}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
};

const KpiCard: React.FC<{ title: string; value: string; sub: string }> = ({ title, value, sub }) => (
  <div className="border border-[var(--flux-line)] rounded-[var(--flux-radius-md)] bg-[var(--flux-surface)] p-3">
    <div className="text-xs text-[var(--flux-text-muted)]">{title}</div>
    <div className="mt-1 text-xl font-semibold tabular-nums">{value}</div>
    <div className="mt-1 text-xs text-[var(--flux-text-muted)]">{sub}</div>
  </div>
);
