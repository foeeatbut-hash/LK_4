import type { Express, Request, Response } from 'express';
import { isE3CommandName } from '../../e3/protocol.js';
import { extractClientIp, type E3BridgeHub } from './hub.js';
import { exchangePairCode, issuePairCode, listUserBridges, revokeBridgeToken } from './pairing.js';
import { listApplyJournal } from './journal.js';
import { loginWait, loginFailed, loginSucceeded, waitText } from '../security.js';
import { isAdminActor } from '../projectAccess.js';

const actor = (req: Request) => {
  const u = (req as any).authUser;
  return u?.id ? { id: String(u.id), name: String(u.name || u.symbol || u.id) } : null;
};
const fail = (res: Response, status: number, code: string, message: string, extra?: Record<string, unknown>) =>
  res.status(status).json({ ok: false, code, message, ...(extra || {}) });

export function registerE3BridgeRoutes(app: Express, hub: E3BridgeHub): void {
  app.post('/api/e3/pair-code', (req, res) => {
    const me = actor(req);
    if (!me) return fail(res, 401, 'UNAUTHORIZED', 'Требуется вход в систему');
    res.json({ ok: true, ...issuePairCode(me.id) });
  });

  app.post('/api/e3/pair', async (req, res) => {
    const addr = req.ip || extractClientIp(req) || 'unknown';
    const rateKey = `e3-pair:${addr}`;
    const waitMs = loginWait(rateKey, addr);
    if (waitMs > 0) {
      res.setHeader('Retry-After', String(Math.ceil(waitMs / 1000)));
      return fail(res, 429, 'RATE_LIMITED', waitText(waitMs));
    }
    try {
      const r = await exchangePairCode(req.body?.code, req.body?.machine);
      if (!r.ok) {
        loginFailed(rateKey, addr);
        const e = r as any;
        return fail(res, 400, e.code, e.message);
      }
      loginSucceeded(rateKey, addr);
      res.json({ ok: true, token: r.token, tokenId: r.tokenId, machine: r.machine });
    } catch (e: any) {
      console.error('[e3bridge/pair]', e?.message || e);
      fail(res, 500, 'PAIR_ERROR', 'Не удалось выполнить привязку моста E3');
    }
  });

  app.get('/api/e3/bridges', async (req, res) => {
    const me = actor(req);
    if (!me) return fail(res, 401, 'UNAUTHORIZED', 'Требуется вход в систему');
    try {
      const saved = await listUserBridges(me.id);
      const online = hub.listOnlineForUser(me.id);
      const byToken = new Map(online.map((o) => [o.tokenId, o]));
      const bridges = saved.map((b) => {
        const live = byToken.get(b.id);
        return {
          id: b.id, machine: live?.machine || b.machine, createdAt: b.createdAt,
          lastSeenAt: live ? new Date().toISOString() : b.lastSeenAt, online: Boolean(live),
          ...(live ? { ip: live.ip, bridgeVersion: live.bridgeVersion, e3: live.e3, connectedAt: live.connectedAt, busy: live.busy, queueLength: live.queueLength } : {}),
        };
      });
      res.json({ ok: true, bridges, online });
    } catch (e: any) {
      console.error('[e3bridge/list]', e?.message || e);
      fail(res, 500, 'BRIDGES_LIST_ERROR', 'Не удалось загрузить список мостов E3');
    }
  });

  app.delete('/api/e3/bridges/:tokenId', async (req, res) => {
    const me = actor(req);
    if (!me) return fail(res, 401, 'UNAUTHORIZED', 'Требуется вход в систему');
    const tokenId = String(req.params.tokenId || '').trim();
    if (!tokenId) return fail(res, 400, 'INVALID_ID', 'Не указан идентификатор моста');
    try {
      const r = await revokeBridgeToken(me.id, tokenId);
      if (!r.revoked) return fail(res, 404, 'BRIDGE_NOT_FOUND', 'Мост E3 не найден или уже отключён');
      const disconnected = hub.disconnectByTokenId(tokenId);
      res.json({ ok: true, id: tokenId, machine: r.machine, disconnected });
    } catch (e: any) {
      console.error('[e3bridge/revoke]', e?.message || e);
      fail(res, 500, 'REVOKE_ERROR', 'Не удалось отключить мост E3');
    }
  });

  app.post('/api/e3/cmd', (req, res) => {
    const me = actor(req);
    if (!me) return fail(res, 401, 'UNAUTHORIZED', 'Требуется вход в систему');
    if (!isE3CommandName(req.body?.name)) return fail(res, 400, 'INVALID_COMMAND', 'Неизвестная команда моста E3');
    const machine = typeof req.body?.machine === 'string' && req.body.machine.trim() ? req.body.machine.trim() : undefined;
    const timeoutMs = typeof req.body?.timeoutMs === 'number' ? req.body.timeoutMs : undefined;
    const r = hub.dispatchCommand({ userId: me.id, userName: me.name, clientIp: extractClientIp(req), name: req.body.name, args: req.body?.args, machine, timeoutMs });
    if (!r.ok) { const e = r as any; return fail(res, e.status, e.code, e.message, e.machines ? { machines: e.machines } : undefined); }
    res.json({ ok: true, id: r.id, machine: r.machine });
  });

  app.post('/api/e3/cmd/:id/cancel', (req, res) => {
    const me = actor(req);
    if (!me) return fail(res, 401, 'UNAUTHORIZED', 'Требуется вход в систему');
    const id = String(req.params.id || '').trim();
    const r = hub.cancelCommand(me.id, id);
    if (!r.ok) { const e = r as any; return fail(res, e.status, e.code, e.message); }
    res.json({ ok: true, id, machine: r.machine });
  });

  app.get('/api/e3/journal', async (req, res) => {
    const me = actor(req);
    if (!me) return fail(res, 401, 'UNAUTHORIZED', 'Требуется вход в систему');
    try {
      const isAdmin = isAdminActor((req as any).authUser);
      const mine = !isAdmin || req.query.mine === '1' || req.query.mine === 'true';
      const lkinNode = typeof req.query.node === 'string' && req.query.node.trim() ? req.query.node.trim() : undefined;
      const items = await listApplyJournal({ ...(mine ? { userId: me.id } : {}), ...(lkinNode ? { lkinNode } : {}), limit: Number(req.query.limit) || 50 });
      res.json({ ok: true, items });
    } catch (e: any) {
      console.error('[e3bridge/journal]', e?.message || e);
      fail(res, 500, 'JOURNAL_ERROR', 'Не удалось загрузить журнал выгрузок E3');
    }
  });
}
