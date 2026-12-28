import type { ErrorSettings, ErrorStatus, LogDetails, LogKind } from '../../../shared/errorLog/model';

export interface Problem {
  id: string; kind: LogKind; level: string; section: string; title: string; status: ErrorStatus; count: number; maxMs: number;
  firstAt: string; lastAt: string; lastUser: string; lastComputer: string; lastVersion: string;
  comment: string; changedBy: string; changedAt: string | null; resolvedVersion: string;
}
export interface LogRow {
  id: string; at: string; level: string; kind: LogKind; section: string; source: string; title: string; route: string; status: number; code: string;
  durationMs: number; repeats: number; userName: string; computer: string; version: string; trace: string; errorId: string | null;
}
export interface LogFull extends LogRow { details: LogDetails }
export interface Tally { name: string; count: number }
export interface ProblemFull { group: Problem; cases: LogRow[]; people: Tally[]; computers: Tally[]; versions: Tally[] }
export interface Summary {
  open: Array<{ section: string; kind: LogKind; count: number }>;
  sections: Array<{ section: string; count: number }>;
  here: { waitingBytes: number; lost: number };
}

async function ask<T>(path: string, init?: RequestInit): Promise<T> {
  const r = await fetch(`/api/errors/${path}`, init);
  const body = await r.json().catch(() => null);
  if (!r.ok) throw new Error(body?.error || `Сервер ответил ${r.status}`);
  return body;
}
const send = (method: string, body: unknown): RequestInit => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const query = (values: Record<string, string | number | undefined>) => new URLSearchParams(Object.entries(values).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => [k, String(v)])).toString();

export const errorsApi = {
  summary: () => ask<Summary>('summary'),
  problems: (q: { section?: string; kind?: string; q?: string; solved?: string; skip?: number }) => ask<{ groups: Problem[]; more: boolean }>(`groups?${query(q)}`),
  problem: (id: string) => ask<ProblemFull>(`groups/${encodeURIComponent(id)}`),
  change: (id: string, body: { status?: ErrorStatus; comment?: string }) => ask<{ group: Problem }>(`groups/${encodeURIComponent(id)}`, send('POST', body)),
  logs: (q: { section?: string; kind?: string; q?: string; from?: string; to?: string; before?: string; beforeId?: string }) => ask<{ logs: LogRow[]; more: boolean }>(`logs?${query(q)}`),
  log: (id: string) => ask<{ log: LogFull; linked: LogFull[] }>(`logs/${encodeURIComponent(id)}`),
  settings: () => ask<{ settings: ErrorSettings }>('settings'),
  saveSettings: (settings: ErrorSettings) => ask<{ settings: ErrorSettings }>('settings', send('PUT', { settings })),
};
