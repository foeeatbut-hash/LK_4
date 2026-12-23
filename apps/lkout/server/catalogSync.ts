import fs from 'node:fs';
import path from 'node:path';
import type { EventEnvelope } from '@veza/core';
import {
  CATALOG_SNAPSHOT,
  PROGRAMS,
  resultHash,
  snapshotHash,
  type CatalogSnapshot,
  type ProgramId,
  type ProgramInput,
  type PublishedCatalogSnapshot,
  type Variant,
} from '@veza/selection';
import type { EquipmentPosition } from '../src/types/domain';
import type { ServiceClient } from './service/client';

export const CATALOG_SYNC_INTERVAL_MS = 60 * 60 * 1000;
/** LK-out запускается раньше LK-in: до первой удачной связи пробуем чаще, а не ждём час */
export const CATALOG_RETRY_MS = 30 * 1000;

export interface ReconcilePositionRecord extends EquipmentPosition {
  programId?: ProgramId;
  programInput?: ProgramInput;
  catalogNotice?: string;
  hasNewCatalogEdition?: boolean;
  previousVariantModel?: string;
  previousResultHash?: string;
}

export interface ReconcileRequestRef { id: string; status: string }

export interface CatalogSyncState {
  edition: string;
  hash: string;
  builtAt: string;
  source: 'remote' | 'fallback';
  snapshot: CatalogSnapshot;
}

export function isModelInSnapshot(programId: ProgramId, modelId: string | undefined, snapshot: CatalogSnapshot): boolean {
  if (!modelId) return true;
  if (programId === 'osa-axial') return snapshot.osa.sizes.some((s) => modelId.includes(s.size));
  if (programId === 'air-valve' || programId === 'fire-valve' || programId === 'check-valve') {
    const kind = programId === 'air-valve' ? 'air' : programId === 'fire-valve' ? 'fire' : 'check';
    return snapshot.valves.families.some((f) => f.kind === kind && (modelId === f.id || modelId === f.code || modelId.startsWith(`${f.id}:`) || modelId.startsWith(`${f.code}:`)));
  }
  return snapshot.heaters.ladder.some((l) => modelId.includes(l.id));
}

const isAccepted = (p: ReconcilePositionRecord, r?: ReconcileRequestRef) =>
  p.verification === 'verified' || r?.status === 'closed' || r?.status === 'proposal_ready';

const isSubmittedOpen = (r?: ReconcileRequestRef) =>
  Boolean(r && r.status !== 'draft' && r.status !== 'closed' && r.status !== 'proposal_ready');

export function reconcilePositionWithCatalog(
  pos: ReconcilePositionRecord,
  req: ReconcileRequestRef | undefined,
  snapshot: CatalogSnapshot,
): { changed: boolean; variant?: Variant; notice?: string } {
  if (isAccepted(pos, req)) return { changed: false };

  if (isSubmittedOpen(req)) {
    if (pos.catalogVersion !== snapshot.edition && (!pos.hasNewCatalogEdition || pos.catalogNotice !== 'Есть новая редакция каталога')) {
      pos.hasNewCatalogEdition = true;
      pos.catalogNotice = 'Есть новая редакция каталога';
      return { changed: true, notice: pos.catalogNotice };
    }
    return { changed: false };
  }

  const programId = pos.programId;
  if (!programId || !PROGRAMS[programId]) return { changed: false };

  if (!isModelInSnapshot(programId, pos.selectionId ?? pos.series ?? pos.model, snapshot)) {
    pos.state = 'stale';
    pos.staleReason = 'Снята с каталога';
    pos.catalogNotice = 'Снята с каталога';
    return { changed: true, notice: pos.catalogNotice };
  }

  if (!pos.programInput) return { changed: false };
  const next = PROGRAMS[programId].select(pos.programInput, snapshot).variants[0];
  if (!next) {
    pos.state = 'stale';
    pos.staleReason = 'Снята с каталога';
    pos.catalogNotice = 'Снята с каталога';
    return { changed: true, notice: pos.catalogNotice };
  }

  const nextHash = resultHash(pos.programInput, next);
  if (pos.resultHash && pos.resultHash !== nextHash) {
    pos.previousVariantModel = pos.model;
    pos.previousResultHash = pos.resultHash;
    pos.model = next.designation;
    pos.series = next.series;
    pos.resultHash = nextHash;
    pos.catalogVersion = next.catalogEdition;
    pos.catalogNotice = 'Каталог обновлён: вариант изменился';
    return { changed: true, variant: next, notice: pos.catalogNotice };
  }
  return { changed: false, variant: next };
}

export class CatalogSyncService {
  private readonly filePath: string;
  private readonly client: ServiceClient;
  private readonly intervalMs: number;
  private readonly retryMs: number;
  private readonly onUpdated?: (state: CatalogSyncState) => void;
  private readonly log: (msg: string) => void;
  private active: CatalogSyncState;
  private timer: NodeJS.Timeout | null = null;
  private retry: NodeJS.Timeout | null = null;
  private syncing: Promise<boolean> | null = null;

  constructor(options: {
    dataDir: string;
    client: ServiceClient;
    intervalMs?: number;
    retryMs?: number;
    onUpdated?: (state: CatalogSyncState) => void;
    log?: (msg: string) => void;
  }) {
    this.filePath = path.join(options.dataDir, 'catalog-snapshot.json');
    this.client = options.client;
    this.intervalMs = options.intervalMs ?? CATALOG_SYNC_INTERVAL_MS;
    this.retryMs = options.retryMs ?? CATALOG_RETRY_MS;
    this.onUpdated = options.onUpdated;
    this.log = options.log ?? ((m: string) => console.log(m));
    this.active = this.loadFromDisk() ?? {
      edition: CATALOG_SNAPSHOT.edition,
      hash: snapshotHash(CATALOG_SNAPSHOT),
      builtAt: '',
      source: 'fallback',
      snapshot: CATALOG_SNAPSHOT,
    };
  }

  private loadFromDisk(): CatalogSyncState | null {
    if (!fs.existsSync(this.filePath)) return null;
    try {
      const p = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as PublishedCatalogSnapshot;
      if (!p?.snapshot || p.snapshot.schema !== 1 || !p.hash || snapshotHash(p.snapshot) !== p.hash) return null;
      return { edition: p.edition, hash: p.hash, builtAt: p.builtAt, source: 'remote', snapshot: p.snapshot };
    } catch { return null; }
  }

  private saveToDisk(data: PublishedCatalogSnapshot): void {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    const tmp = `${this.filePath}.tmp.${process.pid}`;
    fs.writeFileSync(tmp, JSON.stringify(data), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmp, this.filePath);
  }

  getState(): CatalogSyncState { return this.active; }
  getSnapshot(): CatalogSnapshot { return this.active.snapshot; }

  async syncNow(): Promise<boolean> {
    if (this.syncing) return this.syncing;
    this.syncing = this.doSync().finally(() => { this.syncing = null; });
    return this.syncing;
  }

  private async doSync(): Promise<boolean> {
    const have = this.active.source === 'remote' ? `?have=${encodeURIComponent(this.active.hash)}` : '';
    try {
      const res = await this.client.serviceCall<PublishedCatalogSnapshot & { ok?: boolean }>(
        `/api/service/catalog/snapshot${have}`, undefined, { kind: 'system' }, { method: 'GET' },
      );
      if (res.status === 304 || !res.ok || !res.data?.snapshot || res.data.snapshot.schema !== 1 || !res.data.hash) return false;
      if (snapshotHash(res.data.snapshot) !== res.data.hash) {
        this.log(`[Каталог] Снимок ${res.data.edition} отклонён: контрольная сумма не совпала`);
        return false;
      }
      const incoming: PublishedCatalogSnapshot = {
        edition: res.data.edition, hash: res.data.hash, builtAt: res.data.builtAt,
        publication: res.data.publication, snapshot: res.data.snapshot,
      };
      this.saveToDisk(incoming);
      this.active = { edition: incoming.edition, hash: incoming.hash, builtAt: incoming.builtAt, source: 'remote', snapshot: incoming.snapshot };
      this.onUpdated?.(this.active);
      return true;
    } catch (err) {
      this.log(`[Каталог] Синхронизация не удалась (${this.active.edition}): ${err instanceof Error ? err.message : String(err)}`);
      this.retrySoon();
      return false;
    }
  }

  /** Только пока служба запущена: разовый вызов syncNow() повторов за собой не оставляет */
  private retrySoon(): void {
    if (!this.timer || this.retry) return;
    this.retry = setTimeout(() => { this.retry = null; void this.syncNow(); }, this.retryMs);
    this.retry.unref();
  }

  async handleEvent(envelope: EventEnvelope): Promise<boolean> {
    if ((envelope.event.type as string) !== 'catalog.published') return false;
    const h = typeof envelope.event.payload?.hash === 'string' ? envelope.event.payload.hash : '';
    if (h && this.active.source === 'remote' && h === this.active.hash) return false;
    return this.syncNow();
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => { void this.syncNow(); }, this.intervalMs);
    this.timer.unref();
    void this.syncNow();
  }

  stop(): void {
    if (this.timer) { clearInterval(this.timer); this.timer = null; }
    if (this.retry) { clearTimeout(this.retry); this.retry = null; }
  }
}
