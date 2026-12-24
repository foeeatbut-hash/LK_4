/** Что лежит в базе о версиях программы и что рабочее место помнит у себя. */

/** Часть программы: свой архив со своим хешем. Не изменилась — заново не выкладывается и не скачивается. */
export type LayerName = 'app' | 'deps' | 'office' | 'media' | 'runtime';

export interface LayerRef {
  name: LayerName;
  /** SHA-256 архива: он же имя части в базе и на диске */
  sha: string;
  /** Размер архива и размер на диске после распаковки */
  size: number; unpacked: number;
  chunkSize: number; chunks: number;
  /** SHA-256 списка хешей кусков. Сам список лежит рядом с кусками под номером LIST_INDEX */
  list: string;
}

export interface ReleaseManifest {
  v: 1; id: string;
  /** Порядковый номер выкладки, растёт на единицу: по нему, а не по «2.1.0», решается, что новее */
  build: number;
  version: string; platform: string; node: string;
  /** Номер схемы базы, который нужен программе (server/schemaVersion.ts) */
  schema: number;
  createdAt: string; author: string; changelog: string;
  layers: LayerRef[];
}

/** Указатель «действующая версия». Номер только растёт: старую запись, даже подписанную, назад не подложить. */
export interface ReleaseHead {
  v: 1; seq: number; releaseId: string; build: number;
  action: 'publish' | 'rollback'; mandatory: boolean;
  at: string; by: string;
}

export interface Signed { payload: string; signature: string }

export const LIST_INDEX = -1;
export const MAX_CHANGELOG = 8000;
export const HEAD_ID = 'lk.update.head';
export const KEY_ID = 'lk.update.key';
export const LOCK_ID = 'lk.update.lock';
export const PC_PREFIX = 'lk.update.pc.';

/** Ошибка, текст которой можно показать человеку как есть */
export class ReleaseError extends Error {
  constructor(message: string, readonly code: string = 'release', readonly retry = false) { super(message); }
}

const SHA = /^[0-9a-f]{64}$/;
const ID = /^[0-9a-f]{8}-[0-9a-f-]{27}$/;
const LAYERS: LayerName[] = ['app', 'deps', 'office', 'media', 'runtime'];
const whole = (n: unknown, max = Number.MAX_SAFE_INTEGER): n is number => Number.isSafeInteger(n) && (n as number) >= 0 && (n as number) <= max;

/** Подпись уже проверена, но значения идут в пути на диске: форма проверяется всё равно. */
export function parseManifest(payload: string): ReleaseManifest {
  const m = JSON.parse(payload) as ReleaseManifest;
  const bad = () => new ReleaseError('Описание версии в базе не читается: возможно, оно от более новой программы.', 'manifest');
  if (m?.v !== 1 || !ID.test(m.id) || !whole(m.build) || !m.build || !whole(m.schema) || typeof m.version !== 'string' || typeof m.platform !== 'string'
    || typeof m.node !== 'string' || typeof m.changelog !== 'string' || !Array.isArray(m.layers)) throw bad();
  const names = new Set<string>();
  for (const l of m.layers) {
    if (!LAYERS.includes(l?.name) || names.has(l.name) || !SHA.test(l.sha) || !SHA.test(l.list) || !whole(l.size) || !whole(l.unpacked)
      || !whole(l.chunkSize) || !l.chunkSize || l.chunks !== Math.ceil(l.size / l.chunkSize)) throw bad();
    names.add(l.name);
  }
  if (!names.has('app') || !names.has('deps') || !names.has('runtime')) throw bad();
  return m;
}

export function parseHead(payload: string): ReleaseHead {
  const h = JSON.parse(payload) as ReleaseHead;
  if (h?.v !== 1 || !whole(h.seq) || !h.seq || !ID.test(h.releaseId) || !whole(h.build) || !['publish', 'rollback'].includes(h.action) || typeof h.mandatory !== 'boolean')
    throw new ReleaseError('Запись о действующей версии не читается.', 'head');
  return h;
}

export const totalSize = (m: ReleaseManifest) => m.layers.reduce((sum, l) => sum + l.size, 0);
export const releaseLabel = (m: { version: string; build: number }) => `${m.version}, выпуск ${m.build}`;
export const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));
