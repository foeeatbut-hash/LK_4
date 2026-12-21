import fs from 'node:fs';
import path from 'node:path';
import type { Express, Response } from 'express';
import type { DomainEvent } from '@veza/core';
import {
  buildSnapshot,
  CATALOG_SNAPSHOT,
  snapshotHash,
  type CatalogComponentRecord,
  type CatalogFamilyRecord,
  type PublishedCatalogSnapshot,
} from '@veza/selection';
import { requireService, type ServiceKeyStore, type ServiceRequest } from './service/keys.js';
import type { ServiceOutbox } from './service/outbox.js';

export const MAX_STORED_SNAPSHOTS = 10;

export interface PublishedCatalogData {
  families: CatalogFamilyRecord[];
  components: CatalogComponentRecord[];
}

export interface SnapshotIndexEntry {
  edition: string;
  hash: string;
  builtAt: string;
  publication?: number;
  file: string;
}

export interface CatalogSnapshotManager {
  publish(records: PublishedCatalogData, publication: number, actorId?: string, now?: Date): PublishedCatalogSnapshot;
  getLatest(): PublishedCatalogSnapshot | null;
  listHistory(): SnapshotIndexEntry[];
}

function formatEdition(publication: number, now: Date): string {
  const d = String(now.getUTCDate()).padStart(2, '0');
  const m = String(now.getUTCMonth() + 1).padStart(2, '0');
  return `ред. ${d}.${m}.${now.getUTCFullYear()} №${publication}`;
}

export function createCatalogSnapshotManager(options: {
  dataDir: string;
  outbox?: Pick<ServiceOutbox, 'enqueue' | 'flush'>;
  log?: (msg: string) => void;
}): CatalogSnapshotManager {
  const dir = path.join(options.dataDir, 'catalog-snapshots');
  const indexPath = path.join(dir, 'index.json');
  const log = options.log ?? ((m: string) => console.log(m));

  const readIndex = (): SnapshotIndexEntry[] => {
    if (!fs.existsSync(indexPath)) return [];
    try {
      const parsed = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
      return Array.isArray(parsed) ? (parsed as SnapshotIndexEntry[]) : [];
    } catch {
      return [];
    }
  };

  const writeAtomic = (target: string, data: unknown): void => {
    fs.mkdirSync(dir, { recursive: true });
    const tmp = `${target}.tmp.${process.pid}.${Date.now()}`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 1), 'utf8');
    fs.renameSync(tmp, target);
  };

  return {
    publish(records, publication, actorId = 'system', now = new Date()): PublishedCatalogSnapshot {
      const builtAt = now.toISOString();
      const edition = formatEdition(publication, now);
      const snapshot = buildSnapshot({
        families: records.families,
        components: records.components,
        base: CATALOG_SNAPSHOT,
        edition,
        editions: {
          'osa-axial': `ВЕЗА ОСА 300/301, ${edition}`,
          'air-valve': `ВЕЗА «Воздушные клапаны», ${edition}`,
          'fire-valve': `ВЕЗА «Противопожарные клапаны», ${edition}`,
          'check-valve': `ВЕЗА «Воздушные клапаны», ${edition}`,
          'hemah-heater': `оценка, ${edition}`,
        },
      });
      const hash = snapshotHash(snapshot);
      const payload: PublishedCatalogSnapshot = { edition, hash, builtAt, publication, snapshot };

      const file = `${publication}-${hash.slice(0, 12)}.json`;
      writeAtomic(path.join(dir, file), payload);

      const nextIndex = [{ edition, hash, builtAt, publication, file }, ...readIndex().filter((e) => e.file !== file)];
      const kept = nextIndex.slice(0, MAX_STORED_SNAPSHOTS);
      const removed = nextIndex.slice(MAX_STORED_SNAPSHOTS);
      writeAtomic(indexPath, kept);
      for (const old of removed) {
        try { fs.unlinkSync(path.join(dir, old.file)); } catch { /* уже удалён */ }
      }

      if (options.outbox) {
        const event: DomainEvent = {
          type: 'catalog.published' as DomainEvent['type'],
          actor: { id: actorId || 'system', role: 'coordinator' },
          at: builtAt,
          projectId: '',
          subject: { kind: 'project', id: hash },
          visibility: 'all',
          payload: { edition, hash, publication, builtAt },
        };
        options.outbox.enqueue(event);
        void options.outbox.flush().catch((e) => log(`[Каталог] Отправка catalog.published отложена: ${String(e)}`));
      }

      return payload;
    },

    getLatest(): PublishedCatalogSnapshot | null {
      const head = readIndex()[0];
      if (!head) return null;
      const fullPath = path.join(dir, head.file);
      if (!fs.existsSync(fullPath)) return null;
      try {
        return JSON.parse(fs.readFileSync(fullPath, 'utf8')) as PublishedCatalogSnapshot;
      } catch {
        return null;
      }
    },

    listHistory(): SnapshotIndexEntry[] {
      return readIndex();
    },
  };
}

export function registerCatalogSnapshotRoutes(
  app: Express,
  deps: {
    keyStore: ServiceKeyStore;
    manager: CatalogSnapshotManager;
    fallbackRead?: () => Promise<PublishedCatalogData | null>;
  },
): void {
  const guard = requireService('lkout_to_lkin', deps.keyStore);

  app.get('/api/service/catalog/snapshot', guard, async (req: ServiceRequest, res: Response) => {
    let latest = deps.manager.getLatest();
    if (!latest && deps.fallbackRead) {
      const records = await deps.fallbackRead();
      if (records) latest = deps.manager.publish(records, 0, 'system');
    }
    if (!latest) {
      res.status(404).json({ ok: false, code: 'NOT_FOUND', message: 'Снимок каталога ещё не собран.' });
      return;
    }
    const have = typeof req.query.have === 'string' ? req.query.have.trim() : '';
    res.setHeader('ETag', latest.hash);
    if (have && have === latest.hash) { res.status(304).end(); return; }
    res.json({ ok: true, ...latest });
  });
}
