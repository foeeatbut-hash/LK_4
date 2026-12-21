import type { E3Status } from './bridgeTypes';

export const E3_COMMAND_NAMES = [
  'status', 'projectKey', 'listParts', 'attrDefs', 'preview', 'sheetOccupancy', 'readBound', 'apply', 'cancel',
] as const;

export type E3CommandName = (typeof E3_COMMAND_NAMES)[number];
const COMMAND_SET = new Set<string>(E3_COMMAND_NAMES);
export const isE3CommandName = (v: unknown): v is E3CommandName => typeof v === 'string' && COMMAND_SET.has(v);

export const DEFAULT_COMMAND_TIMEOUT_MS: Record<E3CommandName, number> = {
  status: 5_000, projectKey: 60_000, listParts: 60_000, attrDefs: 60_000,
  sheetOccupancy: 60_000, readBound: 60_000, preview: 30_000, apply: 600_000, cancel: 5_000,
};

export type BridgeHello = { t: 'hello'; bridgeVersion: string; machine: string; user: string; e3: E3Status };
export type BridgeUpdate = { t: 'status'; e3: E3Status };
export type ServerCommand = { t: 'cmd'; id: string; name: E3CommandName; args: unknown; timeoutMs: number };
export type BridgeProgress = { t: 'progress'; id: string; step: number; total: number; note?: string };
export type BridgeResult =
  | { t: 'result'; id: string; ok: true; data: unknown }
  | { t: 'result'; id: string; ok: false; code: string; message: string };
export type ServerCancel = { t: 'cancel'; id: string };
export type BridgeInboundMessage = BridgeHello | BridgeUpdate | BridgeProgress | BridgeResult;
export type BridgeOutboundMessage = ServerCommand | ServerCancel;

const isRec = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isStr = (v: unknown, max = 512): v is string => typeof v === 'string' && v.length > 0 && v.length <= max;

function isE3Status(v: unknown): v is E3Status {
  if (!isRec(v) || !Array.isArray(v.instances)) return false;
  return v.instances.every(
    (x) => isRec(x) && typeof x.version === 'string' &&
      (x.project === undefined || typeof x.project === 'string') &&
      (x.sheet === undefined || typeof x.sheet === 'string') &&
      (x.readOnly === undefined || typeof x.readOnly === 'string'),
  );
}

export function parseBridgeMessage(raw: string): BridgeInboundMessage | null {
  if (typeof raw !== 'string' || !raw.length || raw.length > 10 * 1024 * 1024) return null;
  let d: unknown;
  try { d = JSON.parse(raw); } catch { return null; }
  if (!isRec(d) || typeof d.t !== 'string') return null;

  if (d.t === 'hello') {
    if (!isStr(d.bridgeVersion, 64) || !isStr(d.machine, 128) || typeof d.user !== 'string' || d.user.length > 256 || !isE3Status(d.e3)) return null;
    return { t: 'hello', bridgeVersion: d.bridgeVersion, machine: d.machine, user: d.user, e3: d.e3 };
  }
  if (d.t === 'status') return isE3Status(d.e3) ? { t: 'status', e3: d.e3 } : null;
  if (d.t === 'progress') {
    if (!isStr(d.id, 128) || !Number.isInteger(d.step) || (d.step as number) < 0 || !Number.isInteger(d.total) || (d.total as number) < 0) return null;
    if (d.note !== undefined && (typeof d.note !== 'string' || d.note.length > 1000)) return null;
    return { t: 'progress', id: d.id, step: d.step as number, total: d.total as number, ...(typeof d.note === 'string' ? { note: d.note } : {}) };
  }
  if (d.t === 'result') {
    if (!isStr(d.id, 128) || typeof d.ok !== 'boolean') return null;
    if (d.ok) return { t: 'result', id: d.id, ok: true, data: d.data };
    if (!isStr(d.code, 64) || typeof d.message !== 'string' || d.message.length > 2000) return null;
    return { t: 'result', id: d.id, ok: false, code: d.code, message: d.message };
  }
  return null;
}

export type E3HeaderKind = 'connected' | 'no-e3' | 'no-bridge' | 'wrong-project';
export interface E3HeaderState { kind: E3HeaderKind; text: string; machine?: string; version?: string; project?: string; sheet?: string }

export function formatE3Header(bridge: { machine: string; e3: E3Status } | null, expectedProject?: string | null): E3HeaderState {
  if (!bridge) return { kind: 'no-bridge', text: 'Нет связи с мостом E3' };
  const inst = bridge.e3.instances[0];
  if (!inst) return { kind: 'no-e3', text: `Нет запущенного E3 (${bridge.machine})`, machine: bridge.machine };
  if (expectedProject && inst.project && inst.project !== expectedProject) {
    return { kind: 'wrong-project', text: `Открыт другой проект E3: ${inst.project} (ожидался ${expectedProject})`, machine: bridge.machine, version: inst.version, project: inst.project, sheet: inst.sheet };
  }
  const parts = [bridge.machine, `E3.series ${inst.version}`, ...(inst.project ? [`проект ${inst.project}`] : []), ...(inst.sheet ? [`лист ${inst.sheet}`] : [])];
  return { kind: 'connected', text: `E3 на связи: ${parts.join(' · ')}`, machine: bridge.machine, version: inst.version, project: inst.project, sheet: inst.sheet };
}
