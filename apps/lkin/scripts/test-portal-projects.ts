import assert from 'node:assert/strict';
import express from 'express';
import { createServer, type Server } from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DomainEvent } from '@veza/core';
import { registerServiceRoutes } from '../server/service/routes';
import { createServiceKeyStore } from '../server/service/keys';
import { createServiceClient } from '../server/service/client';
import { ServiceOutbox } from '../server/service/outbox';
import {
  createPortalProjectHandler,
  isDesignerProject,
  type PortalProjectRecord,
  type PortalProjectsDb,
} from '../server/portalProjects';

function listen(server: Server, port = 0): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') return reject(new Error('Нет порта'));
      resolve(addr.port);
    });
  });
}

function closeServer(server: Server): Promise<void> {
  return new Promise((resolve) => server.close(() => resolve()));
}

function makeMockDb() {
  const projects = new Map<string, PortalProjectRecord>();
  const folders = new Map<string, string[]>();
  let seq = 0;

  const db: PortalProjectsDb = {
    project: {
      async findFirst({ where }) {
        for (const p of projects.values()) {
          if (p.externalId === where.externalId) return { ...p };
        }
        return null;
      },
      async create({ data }) {
        const ext = (data.externalId as string | null) ?? null;
        if (ext) {
          for (const p of projects.values()) {
            if (p.externalId === ext) {
              const e = new Error('Unique constraint') as Error & { code: string };
              e.code = 'P2002';
              throw e;
            }
          }
        }
        const rec: PortalProjectRecord = {
          id: String(data.id),
          version: 1,
          name: String(data.name),
          code: String(data.code ?? ''),
          customer: String(data.customer ?? ''),
          contractor: String(data.contractor ?? ''),
          description: String(data.description ?? ''),
          info: String(data.info ?? ''),
          status: String(data.status ?? 'ACTIVE'),
          system: Boolean(data.system),
          origin: String(data.origin ?? 'internal'),
          externalId: ext,
          externalOrgId: (data.externalOrgId as string | null) ?? null,
          externalOrgName: (data.externalOrgName as string | null) ?? null,
        };
        projects.set(rec.id, rec);
        return { ...rec };
      },
      async update({ where, data }) {
        const cur = projects.get(where.id);
        if (!cur) throw new Error(`Project ${where.id} not found`);
        const next: PortalProjectRecord = {
          ...cur,
          version: cur.version + 1,
          name: data.name !== undefined ? String(data.name) : cur.name,
          code: data.code !== undefined ? String(data.code) : cur.code,
          customer: data.customer !== undefined ? String(data.customer) : cur.customer,
          description: data.description !== undefined ? String(data.description) : cur.description,
          status: data.status !== undefined ? String(data.status) : cur.status,
          externalOrgId:
            data.externalOrgId !== undefined
              ? (data.externalOrgId as string | null)
              : cur.externalOrgId,
          externalOrgName:
            data.externalOrgName !== undefined
              ? (data.externalOrgName as string | null)
              : cur.externalOrgName,
        };
        projects.set(next.id, next);
        return { ...next };
      },
    },
  };

  const ensureFolders = async (_db: PortalProjectsDb, projectId: string): Promise<number> => {
    if (folders.has(projectId)) return 0;
    folders.set(projectId, ['01 Исходные данные', '02 Расчёты', 'ВЕЗА (внутреннее)']);
    return 3;
  };
  const generateId = async (): Promise<string> => `PRJ-${++seq}`;
  return { db, projects, folders, ensureFolders, generateId };
}

function makeProjectEvent(
  type: 'project.created' | 'project.updated' | 'project.archived',
  projectId: string,
  payload: Record<string, unknown>,
): DomainEvent {
  return {
    type: type as DomainEvent['type'],
    actor: { id: 'u-des-1', role: 'designer' },
    at: new Date().toISOString(),
    projectId,
    subject: { kind: 'project', id: projectId },
    visibility: 'all',
    payload: { externalId: projectId, ...payload },
  };
}

async function main(): Promise<void> {
  const lkinDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lkin-r14-'));
  const lkoutDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lkout-r14-'));
  const keysFile = path.join(lkinDir, 'service-keys.json');
  fs.writeFileSync(
    keysFile,
    JSON.stringify({
      lkoutToLkin: { current: 'r14_lkout_to_lkin_key_0123456789abcdef01234' },
      lkinToLkout: { current: 'r14_lkin_to_lkout_key_0123456789abcdef01234' },
    }),
    'utf8',
  );
  process.env.SERVICE_KEYS_FILE = keysFile;

  const mock = makeMockDb();
  let groupCalls = 0;
  const handler = createPortalProjectHandler({
    getPrisma: () => mock.db,
    ensureFolders: mock.ensureFolders,
    generateId: mock.generateId,
    enableProjectGroup: false,
    groupHooks: {
      async ensure() { groupCalls++; },
      async rename() { groupCalls++; },
      async archive() { groupCalls++; },
    },
    log: () => {},
  });

  const app = express();
  app.use(express.json());
  const runtime = registerServiceRoutes(app, {
    dataDir: lkinDir,
    appVersion: () => 'r14-test',
    lkoutUrl: 'http://127.0.0.1:9',
    onEvent: async (env, actor) => {
      await handler(env, actor);
    },
    log: () => {},
  });
  const server = createServer(app);
  const port = await listen(server, 0);
  await closeServer(server);

  const senderKeys = createServiceKeyStore(lkoutDir, keysFile);
  const client = createServiceClient(`http://127.0.0.1:${port}`, 'lkout_to_lkin', senderKeys);
  const outbox = new ServiceOutbox({
    source: 'lkout',
    dataDir: lkoutDir,
    client,
    retryDelayMs: () => 0,
    log: () => {},
  });

  try {
    outbox.enqueue(
      makeProjectEvent('project.created', 'proj-ext-1', {
        name: 'БЦ Север',
        code: '2026-ОВ-101',
        externalOrgId: 'org-42',
        externalOrgName: 'ООО ПроектСтрой',
      }),
    );
    const offlineFlush = await outbox.flush();
    assert.equal(offlineFlush.delivered, 0);
    assert.equal(mock.projects.size, 0);

    const server2 = createServer(app);
    await listen(server2, port);
    try {
      const onlineFlush = await outbox.flush(Date.now() + 1_000);
      assert.equal(onlineFlush.delivered, 1);
      assert.equal(mock.projects.size, 1);

      const created = [...mock.projects.values()][0];
      assert.equal(created.origin, 'designer');
      assert.equal(created.externalId, 'proj-ext-1');
      assert.equal(created.externalOrgName, 'ООО ПроектСтрой');
      assert.equal(created.code, '2026-ОВ-101');
      assert.equal(isDesignerProject(created), true);
      assert.equal(mock.folders.get(created.id)?.includes('ВЕЗА (внутреннее)'), true);
      assert.equal(groupCalls, 0);

      outbox.enqueue(
        makeProjectEvent('project.created', 'proj-ext-1', {
          name: 'БЦ Север (дубль)',
          code: 'DUP',
        }),
      );
      await outbox.flush(Date.now() + 2_000);
      assert.equal(mock.projects.size, 1);
      assert.equal(mock.projects.get(created.id)?.name, 'БЦ Север');

      outbox.enqueue(
        makeProjectEvent('project.updated', 'proj-ext-1', {
          name: 'БЦ Север — Корпус 2',
          code: '2026-ОВ-101-К2',
        }),
      );
      await outbox.flush(Date.now() + 3_000);
      assert.equal(mock.projects.get(created.id)?.name, 'БЦ Север — Корпус 2');
      assert.equal(mock.projects.get(created.id)?.code, '2026-ОВ-101-К2');

      outbox.enqueue(makeProjectEvent('project.archived', 'proj-ext-1', { archived: true }));
      await outbox.flush(Date.now() + 4_000);
      assert.equal(mock.projects.get(created.id)?.status, 'ARCHIVED');
    } finally {
      await closeServer(server2);
    }

    console.log('TEST_PORTAL_PROJECTS_ALL_PASSED');
  } finally {
    runtime.stop();
    outbox.stop();
    fs.rmSync(lkinDir, { recursive: true, force: true });
    fs.rmSync(lkoutDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
