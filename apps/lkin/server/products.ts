/**
 * Записи «Каталога» в базе данных: общая база и база проекта.
 *
 * Готовые изделия лежат в программе (catalog/products/data.json), здесь только
 * то, что внесли люди. Другим частям сервера нужна `productLibrary`: она отдаёт
 * каталог целиком, с исключениями проекта поверх общей базы.
 */
import { randomUUID } from 'node:crypto';
import { AppError } from './context.js';
import { withDbLock } from './dbLock.js';
import { RecordGone, VersionConflict, inTransaction } from './versionGuard.js';
import { editChangedText } from '../src/lib/refusalTexts.js';
import data from '../catalog/products/data.json';
import { ProductLibrary, buildProductBase, flat, type Fact, type ProductBase, type ProductData, type ProductRecord } from '../catalog/products/library.js';

/** За один раз: столько строк человек ещё проверяет глазами перед добавлением */
export const MAX_RECORDS = 1000;
const MAX_FACTS = 200;
const LOCK = 'catalog-products';

let base: ProductBase | null = null;
const productBase = () => (base ||= buildProductBase(data as unknown as ProductData));

const recordOf = (row: any): ProductRecord => {
  const { facts = [], full = false } = JSON.parse(row.dataJson || '{}');
  return { id: row.id, version: row.version, base: row.projectId ? 'project' : 'common', baseId: row.baseId || '', brand: row.brand, title: row.title, maker: row.maker,
    section: row.section, subsection: row.subsection, note: row.note, url: row.url, full, facts };
};

/** Записи общей базы и, если проект назван, его собственные */
export async function productRecords(db: any, projectId: string | null): Promise<ProductRecord[]> {
  const rows = await db.catalogProduct.findMany({
    where: { deletedAt: null, ...(projectId ? { OR: [{ projectId: null }, { projectId }] } : { projectId: null }) }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  return rows.map(recordOf);
}

/** Каталог для проекта: поиск, подбор, разбор марок (методы ProductLibrary) */
export async function productLibrary(db: any, projectId: string | null): Promise<ProductLibrary> {
  return new ProductLibrary(productBase(), await productRecords(db, projectId));
}

// ── Проверка присланного ───────────────────────────────────────────

export interface ProductInput extends Omit<ProductRecord, 'id' | 'version' | 'base'> { id: string; version: number }
export interface RecordRef { id: string; version: number }

const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

function listOf(raw: unknown): any[] {
  if (!Array.isArray(raw) || !raw.length) throw new AppError(400, 'Нечего записывать');
  if (raw.length > MAX_RECORDS) throw new AppError(400, `За один раз можно записать не больше ${MAX_RECORDS} изделий`);
  return raw;
}

export function parseInputs(raw: unknown): ProductInput[] {
  return listOf(raw).map((r) => {
    const facts: Fact[] = (Array.isArray(r?.facts) ? r.facts : []).slice(0, MAX_FACTS)
      .map((x: any): Fact => [text(x?.[0], 300), text(x?.[1], 4000)]).filter((x: Fact) => x[0] && x[1]);
    const url = text(r?.url, 2000);
    const input: ProductInput = {
      id: text(r?.id, 100), version: Number(r?.version) || 0, baseId: text(r?.baseId, 150), brand: text(r?.brand, 300), title: text(r?.title, 1000), maker: text(r?.maker, 300),
      section: text(r?.section, 300), subsection: text(r?.subsection, 300), note: text(r?.note, 10000), url: /^https?:\/\//i.test(url) ? url : '', full: !!r?.full, facts,
    };
    if (!input.brand && !input.title) throw new AppError(400, 'Нужна марка или название');
    if (!input.section) throw new AppError(400, `Не указан раздел: ${input.brand || input.title}`);
    if (input.id && input.version < 1) throw new AppError(400, 'Не указана версия записи');
    return input;
  });
}

export function parseRefs(raw: unknown): RecordRef[] {
  return listOf(raw).map((r) => {
    const ref = { id: text(r?.id, 100), version: Number(r?.version) || 0 };
    if (!ref.id || ref.version < 1) throw new AppError(400, 'Не указана запись или её версия');
    return ref;
  });
}

// ── Запись ─────────────────────────────────────────────────────────

const named = (r: { brand: string; title: string; maker: string }) => ({ brand: r.brand || r.title, maker: r.maker });
const key = (r: { brand: string; maker: string }) => `${flat(r.brand)}|${flat(r.maker)}`;

/** Одна марка одного изготовителя стоит в каждой базе один раз. Сторожит замок: база данных таких повторов не запрещает */
async function assertUnique(tx: any, projectId: string | null, ids: Set<string>, inputs: { brand: string; title: string; maker: string }[]): Promise<void> {
  const rows = await tx.catalogProduct.findMany({ where: { projectId, deletedAt: null }, select: { id: true, brand: true, title: true, maker: true } });
  const busy = new Set<string>(rows.filter((r: any) => !ids.has(r.id)).map((r: any) => key(named(r))));
  if (!projectId) for (const o of productBase().items) busy.add(key(o));
  for (const r of inputs) {
    const k = key(named(r));
    if (busy.has(k)) throw new AppError(409, `Такое изделие уже есть ${projectId ? 'в каталоге проекта' : 'в общей базе'}: ${named(r).brand}`);
    busy.add(k);
  }
}

/** Записать, только если запись та же, какой её видел человек. updateMany: update с лишним условием на MySQL молча пишет ноль строк */
async function change(tx: any, projectId: string | null, ref: RecordRef, deleted: boolean, values: any): Promise<void> {
  const done = await tx.catalogProduct.updateMany({ where: { id: ref.id, projectId, version: ref.version, deletedAt: deleted ? { not: null } : null }, data: { ...values, version: { increment: 1 } } });
  if (done.count === 1) return;
  const now = await tx.catalogProduct.findUnique({ where: { id: ref.id } });
  if (!now || now.projectId !== projectId || (now.deletedAt && !deleted)) throw new RecordGone('product', false, now?.brand || now?.title);
  throw new VersionConflict(editChangedText('product', now.brand || now.title), recordOf(now));
}

const work = <T>(db: any, fn: (tx: any) => Promise<T>) => withDbLock(LOCK, () => inTransaction(db, fn, { timeout: 60_000 }));

/** Новые записи и правки одним действием: или всё, или ничего. Отдаёт id в том же порядке */
export function saveProducts(db: any, projectId: string | null, inputs: ProductInput[], actorId: string): Promise<string[]> {
  return work(db, async (tx) => {
    await assertUnique(tx, projectId, new Set(inputs.map((r) => r.id).filter(Boolean)), inputs);
    const bases = [...new Set(inputs.map((r) => r.baseId).filter(Boolean))];
    if (bases.length) {
      if (!projectId) throw new AppError(400, 'Исключение бывает только у проекта');
      const ready = new Set(productBase().items.map((o) => o.id));
      const own = await tx.catalogProduct.findMany({ where: { id: { in: bases }, projectId: null }, select: { id: true } });
      for (const r of own) ready.add(r.id);
      if (bases.some((id) => !ready.has(id))) throw new AppError(404, 'Общей записи, которую вы меняете для проекта, уже нет');
    }
    // Убранное исключение лежит в базе и занимает своё место: такое же не заводим заново, а возвращаем
    const old = bases.length ? await tx.catalogProduct.findMany({ where: { projectId, baseId: { in: bases } } }) : [];
    const byBase = new Map<string, any>(old.map((r: any) => [r.baseId, r]));
    const ids: string[] = [], fresh: any[] = [];
    for (const r of inputs) {
      const { id, version, baseId, facts, full, ...rest } = r;
      const values = { ...rest, dataJson: JSON.stringify({ facts, full }), updatedById: actorId }, twin = baseId ? byBase.get(baseId) : null;
      if (id) { await change(tx, projectId, { id, version }, false, values); ids.push(id); continue; }
      if (twin && !twin.deletedAt) throw new AppError(409, `В проекте уже есть своя запись: ${r.brand || r.title}`);
      if (twin) { await change(tx, projectId, twin, true, { ...values, deletedAt: null }); ids.push(twin.id); continue; }
      const next = randomUUID();
      fresh.push({ id: next, projectId, baseId: baseId || null, ...values, createdById: actorId });
      ids.push(next);
    }
    if (fresh.length) await tx.catalogProduct.createMany({ data: fresh });
    return ids;
  });
}

export function removeProducts(db: any, projectId: string | null, refs: RecordRef[], actorId: string): Promise<void> {
  return work(db, async (tx) => { for (const r of refs) await change(tx, projectId, r, false, { deletedAt: new Date(), updatedById: actorId }); });
}

export function restoreProducts(db: any, projectId: string | null, refs: RecordRef[], actorId: string): Promise<void> {
  return work(db, async (tx) => {
    const rows = await tx.catalogProduct.findMany({ where: { id: { in: refs.map((r) => r.id) }, projectId } });
    await assertUnique(tx, projectId, new Set(refs.map((r) => r.id)), rows);
    for (const r of refs) await change(tx, projectId, r, true, { deletedAt: null, updatedById: actorId });
  });
}

/** Самостоятельное изделие проекта становится общим */
export function moveToCommon(db: any, projectId: string, ref: RecordRef, actorId: string): Promise<void> {
  return work(db, async (tx) => {
    const row = await tx.catalogProduct.findFirst({ where: { id: ref.id, projectId, deletedAt: null } });
    if (!row) throw new RecordGone('product');
    if (row.baseId) throw new AppError(400, 'Исключение проекта нельзя перенести: общая запись уже есть');
    await assertUnique(tx, null, new Set(), [row]);
    await change(tx, projectId, ref, false, { projectId: null, updatedById: actorId });
  });
}

