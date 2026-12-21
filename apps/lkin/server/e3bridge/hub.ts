import crypto from 'node:crypto';
import type { IncomingMessage, Server as HttpServer } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocketServer, WebSocket, type RawData } from 'ws';
import type { E3Status } from '../../e3/bridgeTypes.js';
import {
  DEFAULT_COMMAND_TIMEOUT_MS, parseBridgeMessage,
  type BridgeInboundMessage, type E3CommandName, type ServerCancel, type ServerCommand,
} from '../../e3/protocol.js';
import { pushToUser } from '../context.js';
import { touchBridgeToken, verifyBridgeToken } from './pairing.js';
import { recordApplyFinish, recordApplyProgress, recordApplyStart } from './journal.js';

export const BRIDGE_WS_PATH = '/api/e3/bridge';
export const MAX_BRIDGE_QUEUE = 5;

export interface HubOptions {
  helloTimeoutMs?: number; pingIntervalMs?: number; pongTimeoutMs?: number;
  commandTimeouts?: Partial<Record<E3CommandName, number>>;
}

export interface OnlineBridgeInfo {
  connectionId: string; tokenId: string; machine: string; ip: string;
  bridgeVersion: string; e3: E3Status; connectedAt: string; busy: boolean; queueLength: number;
}

export type DispatchResult =
  | { ok: true; id: string; machine: string }
  | { ok: false; status: number; code: string; message: string; machines?: Array<{ machine: string; ip: string; e3: E3Status; connectedAt: string }> };

interface QueuedCmd {
  id: string; userId: string; userName: string; name: E3CommandName; args: unknown;
  timeoutMs: number; cancelRequested: boolean; lastStep: number; totalSteps: number;
  timer: ReturnType<typeof setTimeout> | null;
}

interface BridgeConn {
  connectionId: string; tokenId: string; userId: string; machine: string; ip: string;
  bridgeVersion: string; e3: E3Status; connectedAt: string; ws: WebSocket;
  lastPongAt: number; pingTimer: ReturnType<typeof setInterval> | null;
  active: QueuedCmd | null; queue: QueuedCmd[];
}

export function normalizeIp(raw: string | undefined | null): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (s.startsWith('::ffff:')) return s.slice(7);
  return s === '::1' ? '127.0.0.1' : s;
}

export function extractClientIp(req: IncomingMessage): string {
  const remote = normalizeIp(req.socket?.remoteAddress);
  if (remote === '127.0.0.1') {
    const fwd = req.headers['x-forwarded-for'];
    const first = Array.isArray(fwd) ? fwd[0] : typeof fwd === 'string' ? fwd.split(',')[0] : '';
    const parsed = normalizeIp(first);
    if (parsed) return parsed;
  }
  return remote;
}

function applyMeta(args: unknown, e3: E3Status) {
  const o = args && typeof args === 'object' && !Array.isArray(args) ? (args as Record<string, unknown>) : {};
  const steps = Array.isArray(args) ? args : Array.isArray(o.steps) ? o.steps : [];
  return {
    e3Project: (typeof o.e3Project === 'string' && o.e3Project) || e3.instances[0]?.project || '',
    lkinNode: String(o.lkinNode ?? o.projectId ?? o.nodeId ?? ''),
    totalSteps: steps.length,
  };
}

function rejectUpgrade(socket: Duplex, statusLine: string, code: string, message: string): void {
  try {
    socket.write(`HTTP/1.1 ${statusLine}\r\nContent-Type: application/json; charset=utf-8\r\nConnection: close\r\n\r\n${JSON.stringify({ ok: false, code, message })}`);
  } catch { /* closed */ }
  socket.destroy();
}

export class E3BridgeHub {
  private readonly wss = new WebSocketServer({ noServer: true });
  private readonly byUser = new Map<string, Map<string, BridgeConn>>();
  private readonly byToken = new Map<string, Set<BridgeConn>>();
  private readonly cmdOwner = new Map<string, { userId: string; conn: BridgeConn }>();
  private readonly helloMs: number;
  private readonly pingMs: number;
  private readonly pongMs: number;
  private readonly timeouts: Record<E3CommandName, number>;

  constructor(opts: HubOptions = {}) {
    this.helloMs = opts.helloTimeoutMs ?? 5_000;
    this.pingMs = opts.pingIntervalMs ?? 20_000;
    this.pongMs = opts.pongTimeoutMs ?? 60_000;
    this.timeouts = { ...DEFAULT_COMMAND_TIMEOUT_MS, ...(opts.commandTimeouts || {}) };
  }

  attach(httpServer: HttpServer): void {
    httpServer.on('upgrade', (req, socket, head) => {
      if ((req.url || '').split('?')[0].replace(/\/+$/, '') !== BRIDGE_WS_PATH) return;
      void this.handleUpgrade(req, socket, head);
    });
  }

  private async handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): Promise<void> {
    const m = /^Bridge\s+(\S+)$/i.exec(String(req.headers.authorization || '').trim());
    if (!m) return rejectUpgrade(socket, '401 Unauthorized', 'UNAUTHORIZED', 'Требуется заголовок Authorization: Bridge <токен>');
    let rec;
    try { rec = await verifyBridgeToken(m[1]); }
    catch { return rejectUpgrade(socket, '503 Service Unavailable', 'STORAGE_ERROR', 'Не удалось проверить токен моста'); }
    if (!rec) return rejectUpgrade(socket, '401 Unauthorized', 'INVALID_TOKEN', 'Токен моста недействителен или отозван');
    const ip = extractClientIp(req);
    this.wss.handleUpgrade(req, socket, head, (ws) => this.onOpen(ws, rec.id, rec.userId, rec.machine, ip));
  }

  private onOpen(ws: WebSocket, tokenId: string, userId: string, boundMachine: string, ip: string): void {
    let conn: BridgeConn | null = null;
    const helloTimer = setTimeout(() => { if (!conn) { try { ws.close(4001, 'Не получено приветствие hello'); } catch { ws.terminate(); } } }, this.helloMs);
    ws.on('pong', () => { if (conn) conn.lastPongAt = Date.now(); });
    ws.on('message', (raw: RawData) => {
      const msg = parseBridgeMessage(typeof raw === 'string' ? raw : Buffer.isBuffer(raw) ? raw.toString('utf8') : String(raw));
      if (!msg) { if (!conn) { clearTimeout(helloTimer); ws.close(4002, 'Неверный формат сообщения'); } return; }
      if (!conn) {
        if (msg.t !== 'hello') { clearTimeout(helloTimer); ws.close(4001, 'Первым сообщением должно быть hello'); return; }
        clearTimeout(helloTimer);
        conn = this.register(ws, tokenId, userId, msg.machine || boundMachine, ip, msg.bridgeVersion, msg.e3);
        void touchBridgeToken(tokenId).catch(() => {});
        this.pushStatus(userId);
        return;
      }
      this.onMessage(conn, msg);
    });
    const drop = () => { clearTimeout(helloTimer); if (conn) this.unregister(conn); };
    ws.on('close', drop);
    ws.on('error', drop);
  }

  private register(ws: WebSocket, tokenId: string, userId: string, machine: string, ip: string, bridgeVersion: string, e3: E3Status): BridgeConn {
    const conn: BridgeConn = {
      connectionId: crypto.randomUUID(), tokenId, userId, machine, ip, bridgeVersion, e3,
      connectedAt: new Date().toISOString(), ws, lastPongAt: Date.now(), pingTimer: null, active: null, queue: [],
    };
    if (!this.byUser.has(userId)) this.byUser.set(userId, new Map());
    this.byUser.get(userId)!.set(conn.connectionId, conn);
    if (!this.byToken.has(tokenId)) this.byToken.set(tokenId, new Set());
    this.byToken.get(tokenId)!.add(conn);

    conn.pingTimer = setInterval(() => {
      if (ws.readyState !== WebSocket.OPEN) return;
      if (Date.now() - conn.lastPongAt > this.pongMs) { ws.terminate(); return; }
      try { ws.ping(); } catch { ws.terminate(); }
    }, this.pingMs);
    conn.pingTimer.unref?.();
    return conn;
  }

  private unregister(conn: BridgeConn): void {
    const um = this.byUser.get(conn.userId);
    if (!um?.delete(conn.connectionId)) return;
    if (um.size === 0) this.byUser.delete(conn.userId);
    const ts = this.byToken.get(conn.tokenId);
    if (ts) { ts.delete(conn); if (ts.size === 0) this.byToken.delete(conn.tokenId); }
    if (conn.pingTimer) { clearInterval(conn.pingTimer); conn.pingTimer = null; }

    if (conn.active) {
      const c = conn.active;
      conn.active = null;
      if (c.timer) clearTimeout(c.timer);
      this.cmdOwner.delete(c.id);
      const message = c.name === 'apply'
        ? `Связь с мостом E3 потеряна: прервано на шаге ${c.lastStep}`
        : 'Связь с мостом E3 потеряна во время выполнения команды';
      if (c.name === 'apply') void recordApplyFinish(c.id, 'INTERRUPTED', `Прервано на шаге ${c.lastStep}`, c.lastStep).catch(() => {});
      pushToUser(c.userId, 'e3:result', { t: 'result', id: c.id, ok: false, code: 'BRIDGE_DISCONNECTED', message });
    }
    while (conn.queue.length > 0) {
      const q = conn.queue.shift()!;
      this.cmdOwner.delete(q.id);
      pushToUser(q.userId, 'e3:result', { t: 'result', id: q.id, ok: false, code: 'BRIDGE_DISCONNECTED', message: 'Мост E3 отключился до начала команды' });
    }
    this.pushStatus(conn.userId);
  }

  private onMessage(conn: BridgeConn, msg: BridgeInboundMessage): void {
    conn.lastPongAt = Date.now();
    if (msg.t === 'status') { conn.e3 = msg.e3; this.pushStatus(conn.userId); return; }
    if (msg.t === 'progress') {
      if (conn.active?.id !== msg.id) return;
      conn.active.lastStep = msg.step;
      conn.active.totalSteps = msg.total;
      if (conn.active.name === 'apply') void recordApplyProgress(msg.id, msg.step, msg.total).catch(() => {});
      pushToUser(conn.userId, 'e3:progress', msg);
      return;
    }
    if (msg.t === 'result') {
      if (conn.active?.id !== msg.id) return;
      const c = conn.active;
      conn.active = null;
      if (c.timer) clearTimeout(c.timer);
      this.cmdOwner.delete(c.id);
      if (c.name === 'apply') {
        if (msg.ok) void recordApplyFinish(c.id, 'DONE', 'Выполнено', c.totalSteps || c.lastStep).catch(() => {});
        else { const em = msg as { code?: string; message?: string }; if (em.code === 'CANCELLED' || c.cancelRequested) void recordApplyFinish(c.id, 'CANCELLED', `Отменено на шаге ${c.lastStep}`, c.lastStep).catch(() => {}); else void recordApplyFinish(c.id, 'FAILED', `Ошибка на шаге ${c.lastStep}: ${em.message || ''}`, c.lastStep).catch(() => {}); }
      }
      pushToUser(conn.userId, 'e3:result', msg);
      this.pump(conn);
    }
  }

  private pump(conn: BridgeConn): void {
    if (conn.active || conn.queue.length === 0 || conn.ws.readyState !== WebSocket.OPEN) return;
    const next = conn.queue.shift()!;
    conn.active = next;
    if (next.name === 'apply') {
      const m = applyMeta(next.args, conn.e3);
      next.totalSteps = m.totalSteps;
      void recordApplyStart({ commandId: next.id, userId: next.userId, userName: next.userName, machine: conn.machine, ...m }).catch(() => {});
    }
    next.timer = setTimeout(() => {
      if (conn.active !== next) return;
      conn.active = null;
      this.cmdOwner.delete(next.id);
      this.send(conn, { t: 'cancel', id: next.id });
      if (next.name === 'apply') void recordApplyFinish(next.id, 'FAILED', `Превышено время ожидания на шаге ${next.lastStep}`, next.lastStep).catch(() => {});
      pushToUser(next.userId, 'e3:result', { t: 'result', id: next.id, ok: false, code: 'TIMEOUT', message: 'Превышено время ожидания ответа от моста E3' });
      this.pump(conn);
    }, next.timeoutMs);
    next.timer.unref?.();
    this.send(conn, { t: 'cmd', id: next.id, name: next.name, args: next.args, timeoutMs: next.timeoutMs });
  }

  private send(conn: BridgeConn, payload: ServerCommand | ServerCancel): void {
    if (conn.ws.readyState !== WebSocket.OPEN) return;
    try { conn.ws.send(JSON.stringify(payload)); } catch { conn.ws.terminate(); }
  }

  private pushStatus(userId: string): void {
    pushToUser(userId, 'e3:bridge:status', { bridges: this.listOnlineForUser(userId) });
  }

  listOnlineForUser(userId: string): OnlineBridgeInfo[] {
    const um = this.byUser.get(userId);
    return um ? [...um.values()].map((c) => ({
      connectionId: c.connectionId, tokenId: c.tokenId, machine: c.machine, ip: c.ip,
      bridgeVersion: c.bridgeVersion, e3: c.e3, connectedAt: c.connectedAt,
      busy: c.active !== null, queueLength: c.queue.length,
    })) : [];
  }

  private pickBridge(userId: string, clientIp: string, machine?: string): { ok: true; conn: BridgeConn } | Extract<DispatchResult, { ok: false }> {
    const list = [...(this.byUser.get(userId)?.values() || [])];
    if (!list.length) return { ok: false, status: 503, code: 'NO_BRIDGE', message: 'Мост E3 не подключён' };
    if (machine) {
      const found = list.find((c) => c.machine === machine);
      return found ? { ok: true, conn: found } : { ok: false, status: 404, code: 'BRIDGE_NOT_FOUND', message: `Мост E3 на «${machine}» не подключён` };
    }
    if (list.length === 1) return { ok: true, conn: list[0] };
    const byIp = clientIp ? list.filter((c) => c.ip === clientIp) : [];
    if (byIp.length === 1) return { ok: true, conn: byIp[0] };
    return {
      ok: false, status: 409, code: 'CHOOSE_MACHINE',
      message: 'Подключено несколько мостов E3 — выберите компьютер',
      machines: list.map((c) => ({ machine: c.machine, ip: c.ip, e3: c.e3, connectedAt: c.connectedAt })),
    };
  }

  dispatchCommand(input: {
    userId: string; userName: string; clientIp: string; name: E3CommandName; args: unknown; machine?: string; timeoutMs?: number;
  }): DispatchResult {
    if (input.name === 'cancel') {
      const targetId = input.args && typeof input.args === 'object' && 'id' in (input.args as any) ? String((input.args as any).id || '') : '';
      const r = this.cancelCommand(input.userId, targetId);
      return r.ok ? { ok: true, id: targetId, machine: (r as any).machine } : (r as Extract<DispatchResult, { ok: false }>);
    }
    const picked = this.pickBridge(input.userId, input.clientIp, input.machine);
    if (!picked.ok) return picked as Extract<DispatchResult, { ok: false }>;
    const conn = (picked as { ok: true; conn: BridgeConn }).conn;
    if (conn.userId !== input.userId) return { ok: false, status: 403, code: 'FORBIDDEN', message: 'Нельзя отправлять команды на чужой мост E3' };
    if (conn.active && conn.queue.length >= MAX_BRIDGE_QUEUE) {
      return { ok: false, status: 429, code: 'QUEUE_FULL', message: `Очередь команд моста переполнена (максимум ${MAX_BRIDGE_QUEUE})` };
    }
    const def = this.timeouts[input.name];
    const reqMs = typeof input.timeoutMs === 'number' && Number.isFinite(input.timeoutMs) ? Math.floor(input.timeoutMs) : def;
    const cmd: QueuedCmd = {
      id: crypto.randomUUID(), userId: input.userId, userName: input.userName,
      name: input.name, args: input.args ?? null, timeoutMs: Math.min(Math.max(reqMs, 500), def),
      cancelRequested: false, lastStep: 0, totalSteps: 0, timer: null,
    };
    this.cmdOwner.set(cmd.id, { userId: input.userId, conn });
    conn.queue.push(cmd);
    this.pump(conn);
    return { ok: true, id: cmd.id, machine: conn.machine };
  }

  cancelCommand(userId: string, commandId: string): { ok: true; machine: string } | { ok: false; status: number; code: string; message: string } {
    if (!commandId) return { ok: false, status: 400, code: 'INVALID_ID', message: 'Не указан идентификатор команды' };
    const owner = this.cmdOwner.get(commandId);
    if (!owner || owner.userId !== userId) return { ok: false, status: 404, code: 'COMMAND_NOT_FOUND', message: 'Команда не найдена или уже завершена' };
    const { conn } = owner;
    if (conn.active?.id === commandId) {
      conn.active.cancelRequested = true;
      this.send(conn, { t: 'cancel', id: commandId });
      return { ok: true, machine: conn.machine };
    }
    const idx = conn.queue.findIndex((c) => c.id === commandId);
    if (idx !== -1) {
      const [rem] = conn.queue.splice(idx, 1);
      this.cmdOwner.delete(rem.id);
      pushToUser(userId, 'e3:result', { t: 'result', id: rem.id, ok: false, code: 'CANCELLED', message: 'Команда отменена до запуска' });
      return { ok: true, machine: conn.machine };
    }
    return { ok: false, status: 404, code: 'COMMAND_NOT_FOUND', message: 'Команда не найдена или уже завершена' };
  }

  disconnectByTokenId(tokenId: string): number {
    const set = this.byToken.get(tokenId);
    if (!set?.size) return 0;
    let n = 0;
    for (const c of [...set]) {
      n++;
      try { c.ws.close(4003, 'Токен моста отозван'); } catch { c.ws.terminate(); }
      this.unregister(c);
    }
    return n;
  }
}

export function attachE3BridgeHub(httpServer: HttpServer, opts?: HubOptions): E3BridgeHub {
  const hub = new E3BridgeHub(opts);
  hub.attach(httpServer);
  return hub;
}
