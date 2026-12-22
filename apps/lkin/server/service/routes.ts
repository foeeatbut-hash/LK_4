import type { Express, Request, Response } from 'express';
import type { EventEnvelope } from '@veza/core';
import { createServiceKeyStore, IdempotencyCache, requireService, type ServiceRequest } from './keys';
import { createServiceClient, PeerHealthMonitor } from './client';
import { ServiceOutbox } from './outbox';
import { ServiceInbox, type InboxEventHandler } from './inbox';

export interface LkinServiceRuntime {
  keyStore: ReturnType<typeof createServiceKeyStore>;
  client: ReturnType<typeof createServiceClient>;
  outbox: ServiceOutbox;
  inbox: ServiceInbox;
  peerMonitor: PeerHealthMonitor;
  stop: () => void;
}

export function registerServiceRoutes(
  app: Express,
  options: {
    dataDir: string;
    appVersion: () => string;
    lkoutUrl?: string;
    onEvent?: InboxEventHandler;
    log?: (msg: string) => void;
  },
): LkinServiceRuntime {
  const lkoutUrl = (options.lkoutUrl || process.env.LKOUT_SERVICE_URL || process.env.LKOUT_URL || 'http://127.0.0.1:3000').replace(/\/+$/, '');
  const log = options.log ?? ((m: string) => console.log(m));
  const keyStore = createServiceKeyStore(options.dataDir);
  const client = createServiceClient(lkoutUrl, 'lkin_to_lkout', keyStore);
  const idempotency = new IdempotencyCache();
  const outbox = new ServiceOutbox({
    source: 'lkin',
    dataDir: options.dataDir,
    client,
    log,
  });
  const inbox = new ServiceInbox({
    dataDir: options.dataDir,
    onEvent: options.onEvent,
  });
  const peerMonitor = new PeerHealthMonitor(lkoutUrl, (st) => {
    log(`[Связь] LKOUT (${st.peerUrl}): ${st.peerOnline ? 'доступен' : 'недоступен'}`);
  });

  app.get('/api/service/health', (_req: Request, res: Response) => {
    res.json({ ok: true, version: options.appVersion() });
  });

  // Состояние связи для раздела «Настройки → Кабинет проектировщика» (ключи не возвращаются).
  app.get('/api/service/status', (_req: Request, res: Response) => {
    const peer = peerMonitor.getState();
    res.json({
      ok: true,
      peerOnline: peer.peerOnline,
      peerUrl: peer.peerUrl,
      peerVersion: peer.peerVersion,
      lastCheckedAt: peer.lastCheckedAt,
      outboxPending: outbox.pendingCount(),
      outboxFailed: outbox.failedCount(),
    });
  });

  const guard = requireService('lkout_to_lkin', keyStore);

  app.post('/api/service/events', guard, async (req: ServiceRequest, res: Response) => {
    const reqId = req.serviceRequestId || '';
    const cacheKey = reqId ? `POST:/api/service/events:${reqId}` : '';
    if (cacheKey) {
      const cached = idempotency.get(cacheKey);
      if (cached) {
        res.status(cached.status).json(cached.body);
        return;
      }
    }
    const events = Array.isArray(req.body?.events) ? (req.body.events as EventEnvelope[]) : null;
    if (!events) {
      res.status(400).json({ ok: false, code: 'VALIDATION', message: 'Ожидается массив events.' });
      return;
    }
    const acceptedIds = await inbox.receive(events, req.serviceActor!);
    const body = { ok: true, acceptedIds };
    if (cacheKey) idempotency.set(cacheKey, 200, body);
    res.json(body);
  });

  let pingCounter = 0;
  app.post('/api/service/ping', guard, (req: ServiceRequest, res: Response) => {
    const reqId = req.serviceRequestId || '';
    const cacheKey = reqId ? `POST:/api/service/ping:${reqId}` : '';
    if (cacheKey) {
      const cached = idempotency.get(cacheKey);
      if (cached) {
        res.status(cached.status).json(cached.body);
        return;
      }
    }
    pingCounter += 1;
    const body = { ok: true, count: pingCounter, actor: req.serviceActor };
    if (cacheKey) idempotency.set(cacheKey, 200, body);
    res.json(body);
  });

  outbox.start();
  peerMonitor.start();

  return {
    keyStore,
    client,
    outbox,
    inbox,
    peerMonitor,
    stop() {
      outbox.stop();
      inbox.stop();
      peerMonitor.stop();
    },
  };
}
