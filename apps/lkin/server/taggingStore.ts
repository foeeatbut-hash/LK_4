/**
 * «Тегирование»: чтение и запись общих сущностей (схемы, справочники, позиции стенда).
 * Вся логика правил — в чистом ядре `src/tagging/engine`; здесь только база.
 */
import type { Request, Response } from 'express';
import { AppError, getPrisma, sendError } from './context.js';
import {
  checksum, compareVersion, composeTag, counterScopeKey, allocateMany, tagKeyOf, validateItem,
  type ComposeResult, type DictItem, type DictMap, type Dictionary, type EngineItem, type SchemeDef, type SeqSegment,
  type TagOverride,
} from '../src/tagging/engine/index.js';

export const parseJson = <T>(raw: unknown, fallback: T): T => {
  if (typeof raw !== 'string' || !raw) return fallback;
  try { return JSON.parse(raw) as T; } catch { return fallback; }
};

export const actorOf = (req: Request): { id: string; name: string } => {
  const u = (req as any).authUser || {};
  return { id: String(u.id || ''), name: String(u.name || u.symbol || '') };
};

/** Обёртка маршрута: ошибка с кодом отдаётся как есть, прочее — общим текстом */
export const handle = (fn: (req: Request, res: Response) => Promise<unknown>) => async (req: Request, res: Response) => {
  try { await fn(req, res); } catch (e) { sendError(res, e); }
};

export const bad = (message: string, status = 400): never => { throw new AppError(status, message); };

export interface SchemeRow { id: string; projectId: string | null; code: string; name: string; objectType: string; extendsId: string | null; overlayJson: string; archived: boolean; rev: number }
export interface VersionRow { id: string; schemeId: string; version: string; status: string; definitionJson: string; changelog: string; approvalRef: string; checksum: string; rev: number; publishedAt: Date | null; createdAt: Date; updatedAt: Date }

export const defOf = (v: Pick<VersionRow, 'definitionJson'>): SchemeDef => parseJson<SchemeDef>(v.definitionJson, null as unknown as SchemeDef);

export const dictItemOf = (r: any): DictItem => ({
  code: r.code, name: r.name || '', ...(r.nameEn ? { nameEn: r.nameEn } : {}), ...(r.parentCode ? { parent: r.parentCode } : {}),
  ...(r.groupName ? { group: r.groupName } : {}), ...(r.validFrom ? { validFrom: r.validFrom } : {}), ...(r.validTo ? { validTo: r.validTo } : {}),
  ...(r.status && r.status !== 'active' ? { status: r.status } : {}), ...(parseJson<string[]>(r.aliasesJson, []).length ? { aliases: parseJson<string[]>(r.aliasesJson, []) } : {}),
  ...(r.replacedBy ? { replacedBy: r.replacedBy } : {}),
});

export const dictRowData = (it: DictItem, dictId: string, sort: number) => ({
  dictId, code: String(it.code).trim(), name: it.name || '', nameEn: it.nameEn || '', parentCode: it.parent || '', groupName: it.group || '',
  validFrom: it.validFrom || '', validTo: it.validTo || '', status: it.status || 'active', aliasesJson: JSON.stringify(it.aliases || []),
  replacedBy: it.replacedBy || '', sort,
});

/** Справочники, видимые проекту: библиотечные, поверх них проектные с тем же кодом */
export async function loadDictMap(db: any, projectId: string | null): Promise<DictMap> {
  const rows = await db.tagDict.findMany({ where: { OR: [{ projectId: null }, ...(projectId ? [{ projectId }] : [])] } });
  rows.sort((a: any, b: any) => (a.projectId ? 1 : 0) - (b.projectId ? 1 : 0));
  const byCode = new Map<string, any>();
  for (const r of rows) byCode.set(r.code, r);
  const ids = [...byCode.values()].map((r) => r.id);
  const items = ids.length ? await db.tagDictItem.findMany({ where: { dictId: { in: ids } }, orderBy: { sort: 'asc' } }) : [];
  const out: DictMap = {};
  for (const r of byCode.values()) {
    out[r.code] = { code: r.code, name: r.name, external: r.external, items: items.filter((i: any) => i.dictId === r.id).map(dictItemOf) } as Dictionary;
  }
  return out;
}

export function latestOf(versions: VersionRow[], status: 'published' | 'any' = 'published'): VersionRow | null {
  const list = versions.filter((v) => (status === 'any' ? true : v.status === 'published'));
  return list.sort((a, b) => compareVersion(b.version, a.version))[0] || null;
}

/** Схема проекта для типа объекта и дисциплины: по привязкам, закреплённая или последняя опубликованная версия */
export async function activeFor(db: any, projectId: string, objectType: string, discipline = ''): Promise<{ scheme: SchemeRow; version: VersionRow; def: SchemeDef } | null> {
  const bindings = await db.tagBinding.findMany({ where: { projectId } });
  const exact = bindings.find((b: any) => b.objectType === objectType && b.discipline === discipline)
    || bindings.find((b: any) => b.objectType === objectType && !b.discipline)
    || bindings.find((b: any) => b.objectType === '*');
  if (!exact) return null;
  const scheme = await db.tagScheme.findUnique({ where: { id: exact.schemeId } });
  if (!scheme) return null;
  const versions: VersionRow[] = await db.tagSchemeVersion.findMany({ where: { schemeId: scheme.id } });
  const version = exact.pinnedVersion ? versions.find((v) => v.version === exact.pinnedVersion) || null : latestOf(versions);
  if (!version) return null;
  return { scheme, version, def: defOf(version) };
}

export function engineItemOf(r: any, parentTag?: string): EngineItem {
  const ov = parseJson<TagOverride | null>(r.overrideJson, null);
  return {
    id: r.id, tag: r.tag, objectType: r.objectType, attrs: parseJson(r.attrsJson, {}), values: parseJson(r.valuesJson, {}),
    parentId: r.parentId, parentTag, status: r.status, override: ov, docs: r.docs, version: r.rev,
  };
}

export const itemOut = (r: any) => ({
  id: r.id, objectType: r.objectType, schemeId: r.schemeId, schemeVersion: r.schemeVersion, attrs: parseJson(r.attrsJson, {}), values: parseJson(r.valuesJson, {}),
  tag: r.tag, parentId: r.parentId, status: r.status, override: parseJson<TagOverride | null>(r.overrideJson, null), docs: r.docs, rev: r.rev,
  updatedAt: r.updatedAt, createdAt: r.createdAt,
});

export async function addHistory(db: any, row: { projectId: string; itemId: string; kind: string; before?: unknown; after?: unknown; reason?: string; migrationId?: string | null }, actor: { id: string; name: string }): Promise<void> {
  await db.tagHistory.create({
    data: {
      projectId: row.projectId, itemId: row.itemId, kind: row.kind, userId: actor.id || null, userName: actor.name,
      beforeJson: row.before === undefined ? '' : JSON.stringify(row.before), afterJson: row.after === undefined ? '' : JSON.stringify(row.after),
      reason: row.reason || '', migrationId: row.migrationId || null,
    },
  });
}

/** Собрать тег позиции по схеме проекта; не пишет */
export function composeFor(def: SchemeDef, dicts: DictMap, it: { attrs: Record<string, string>; values: Record<string, string>; override?: TagOverride | null; parentTag?: string }, date: string): { tag: string; compose: ComposeResult; exception: boolean } {
  const o = it.override || null;
  if (o?.mode === 'tag') {
    const check = validateItem(def, dicts, { attrs: it.attrs, values: it.values, override: o, parentTag: it.parentTag, tag: o.tag }, { date });
    return { tag: o.tag || '', compose: { tag: o.tag || '', preview: o.tag || '', complete: true, ok: check.ok, parts: [], values: check.values, issues: check.issues, needsCounters: [] }, exception: true };
  }
  const values = { ...it.values, ...(o?.mode === 'segments' ? o.values || {} : {}) };
  const compose = composeTag(def, dicts, { attrs: it.attrs, values, parentTag: it.parentTag, date });
  return { tag: compose.tag, compose, exception: !!o };
}

const isUnique = (e: any) => e?.code === 'P2002' || /UNIQUE|unique constraint/i.test(String(e?.message || ''));

/**
 * Выдать номера в области счётчика. Атомарно: условное обновление счётчика по `rev`
 * в транзакции, при проигрыше гонки — повтор (до 5 раз).
 */
export async function allocateNumbers(projectId: string, schemeId: string, schemeCode: string, def: SchemeDef, seg: SeqSegment, values: Record<string, string>, count: number, owner?: string): Promise<Array<{ n: number; text: string }>> {
  const prisma = getPrisma();
  const scopeKey = counterScopeKey(schemeCode, seg, values);
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      return await prisma.$transaction(async (tx: any) => {
        const rows = await tx.tagSandboxItem.findMany({ where: { projectId, schemeId }, select: { valuesJson: true } });
        const used: number[] = [];
        for (const r of rows) {
          const v = parseJson<Record<string, string>>(r.valuesJson, {});
          if (counterScopeKey(schemeCode, seg, v) === scopeKey && /^\d+$/.test(v[seg.key] ?? '')) used.push(parseInt(v[seg.key], 10));
        }
        const counter = await tx.tagCounter.findUnique({ where: { projectId_scopeKey: { projectId, scopeKey } } });
        const state = { used, reserved: parseJson(counter?.reservedJson, []), floor: counter ? counter.next - 1 : undefined };
        const allocs = allocateMany(seg, state, def.counters, count, { values, owner });
        const good = allocs.filter((a) => a.ok) as Array<{ ok: true; n: number; text: string }>;
        if (!good.length) throw new AppError(409, (allocs[0] as any)?.message || 'Диапазон номеров исчерпан');
        const next = Math.max(...good.map((a) => a.n)) + 1;
        if (counter) {
          const upd = await tx.tagCounter.updateMany({ where: { id: counter.id, rev: counter.rev }, data: { next: Math.max(next, counter.next), rev: { increment: 1 } } });
          if (!upd.count) throw Object.assign(new Error('retry'), { retry: true });
        } else await tx.tagCounter.create({ data: { projectId, scopeKey, next } });
        return good.map((a) => ({ n: a.n, text: a.text }));
      });
    } catch (e: any) {
      if (e?.retry || isUnique(e)) continue;
      throw e;
    }
  }
  throw new AppError(409, 'Счётчик занят другими запросами, повторите');
}

export const checksumOf = (def: SchemeDef) => checksum(def);
export const keyOfTag = (def: SchemeDef | null, tag: string) => tagKeyOf(tag, def?.uniqueness);
export const today = () => new Date().toISOString().slice(0, 10);

/** Что видит клиент о праве: для скрытия кнопок (сервер всё равно проверяет) */
export type Rev = number | undefined;
export function checkRev(current: number, sent: Rev, what: string): void {
  if (sent !== undefined && sent !== current) throw new AppError(409, `${what}: запись изменил другой человек. Обновите страницу и повторите правку.`);
}
