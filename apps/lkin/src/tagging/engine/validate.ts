/**
 * Проверка позиции и набора позиций: схема, исключения, уникальность, родители.
 */
import type { ComposeContext, DictMap, EngineItem, Issue, SchemeDef, TagOverride } from './types';
import { composeTag, parseTag } from './compose';
import { seqGaps } from './counter';
import { tagKeyOf } from './util';

/** Снято ли замечание исключением: по правилу, по коду или по «код@сегмент» */
export function waived(o: TagOverride | null | undefined, i: Issue): boolean {
  if (!o?.waive?.length) return false;
  return o.waive.some((w) => w === i.rule || w === i.code || w === `${i.code}@${i.segment}`);
}

export interface ItemCheck {
  tag: string;
  ok: boolean;
  issues: Issue[];
  /** Позиция держится на исключении */
  exception: boolean;
  values: Record<string, string>;
}

export function overrideExpired(o: TagOverride | null | undefined, date?: string): boolean {
  return !!(o?.expiresAt && date && o.expiresAt < date);
}

/** Проверить одну позицию. Исключение подменяет значения или тег, снимает указанные замечания */
export function validateItem(scheme: SchemeDef, dicts: DictMap, item: Pick<EngineItem, 'attrs' | 'values' | 'tag' | 'override' | 'parentTag'>, opts: { date?: string } = {}): ItemCheck {
  const o = item.override || null;
  const ctx: ComposeContext = { attrs: item.attrs, values: { ...(item.values || {}), ...(o?.mode === 'segments' ? o.values || {} : {}) }, parentTag: item.parentTag, date: opts.date };
  const issues: Issue[] = [];
  if (o?.mode === 'tag') {
    const tag = o.tag || '';
    const p = parseTag(scheme, tag, dicts, { date: opts.date });
    const base = p.candidates[0];
    issues.push(...(base ? base.issues : p.issues).filter((i) => !waived(o, i)));
    if (!tag) issues.push({ code: 'empty-tag', severity: 'error', message: 'Исключение без тега' });
    // нарушения при ручном теге — предупреждения: человек отвечает за исключение
    const down = issues.map((i) => (i.severity === 'error' && i.code !== 'empty-tag' ? { ...i, severity: 'warning' as const, message: `${i.message} (исключение)` } : i));
    if (overrideExpired(o, opts.date)) down.push({ code: 'override-expired', severity: 'warning', message: `Срок исключения истёк ${o.expiresAt}` });
    return { tag, ok: !down.some((i) => i.severity === 'error'), issues: down, exception: true, values: base?.values || {} };
  }
  const r = composeTag(scheme, dicts, ctx);
  issues.push(...r.issues.filter((i) => !waived(o, i)));
  if (o && overrideExpired(o, opts.date)) issues.push({ code: 'override-expired', severity: 'warning', message: `Срок исключения истёк ${o.expiresAt}` });
  return { tag: r.tag, ok: r.complete && !issues.some((i) => i.severity === 'error'), issues, exception: !!o, values: r.values };
}

export interface RegistryCheck {
  byId: Map<string, Issue[]>;
  duplicates: Array<{ tag: string; ids: string[] }>;
  gaps: Array<{ scope: string; segment: string; missing: number[] }>;
  errors: number;
  warnings: number;
}

/** Проверка набора: каждая позиция по своей схеме + уникальность, родители, циклы, пропуски номеров */
export function validateRegistry(
  items: EngineItem[],
  schemeOf: (item: EngineItem) => { scheme: SchemeDef; dicts: DictMap; code?: string } | null,
  opts: { date?: string; externalKeys?: Iterable<string> } = {},
): RegistryCheck {
  const byId = new Map<string, Issue[]>();
  const push = (id: string, i: Issue) => { (byId.get(id) || byId.set(id, []).get(id)!).push(i); };
  const ids = new Map(items.map((i) => [i.id, i]));
  const groups = new Map<string, string[]>();
  const external = new Set<string>([...(opts.externalKeys || [])]);
  const seqUsed = new Map<string, { segment: string; scope: string; nums: number[]; seg: any }>();

  for (const item of items) {
    const ctx = schemeOf(item);
    if (!ctx) { push(item.id, { code: 'binding-none', severity: 'error', message: `Для типа «${item.objectType ?? ''}» нет схемы` }); continue; }
    const { scheme } = ctx;
    const parent = item.parentId ? ids.get(item.parentId) : undefined;
    const check = validateItem(scheme, ctx.dicts, { ...item, parentTag: item.parentTag ?? parent?.tag }, { date: opts.date });
    for (const i of check.issues) push(item.id, i);
    if (item.parentId && !parent && !item.parentTag) push(item.id, { code: 'parent-missing', severity: 'error', message: 'Родитель не найден среди позиций' });
    const tag = item.status === 'retired' ? '' : item.override?.mode === 'tag' ? item.override.tag || '' : item.tag || check.tag;
    if (tag) {
      const u = scheme.uniqueness;
      const scopeKey = u.scope === 'project' ? '' : u.scope === 'scheme' ? `${ctx.code ?? scheme.label}|` : `${item.objectType ?? scheme.objectType}|`;
      const k = scopeKey + tagKeyOf(tag, u);
      const g = groups.get(k) || groups.set(k, []).get(k)!;
      if (!g.length && external.has(tagKeyOf(tag, u))) g.push('#external');
      g.push(item.id);
    }
    for (const seg of scheme.segments) {
      if (seg.kind !== 'seq' || scheme.counters.gaps === 'allow') continue;
      const n = /^\d+$/.test(check.values[seg.key] ?? '') ? parseInt(check.values[seg.key], 10) : NaN;
      if (Number.isNaN(n)) continue;
      const scope = [ctx.code ?? scheme.label, seg.key, ...(seg.scopeBy || []).map((k) => `${k}=${check.values[k] ?? ''}`)].join('|');
      const e = seqUsed.get(scope) || { segment: seg.key, scope, nums: [], seg };
      e.nums.push(n);
      seqUsed.set(scope, e);
    }
  }
  const duplicates: RegistryCheck['duplicates'] = [];
  for (const [k, list] of groups) {
    if (list.length < 2) continue;
    duplicates.push({ tag: ids.get(list.find((x) => x !== '#external')!)?.tag ?? k, ids: list.filter((x) => x !== '#external') });
    for (const id of list.filter((x) => x !== '#external')) push(id, { code: 'duplicate', severity: 'error', message: `Тег «${ids.get(id)?.tag ?? k}» уже занят другой позицией`, hint: `Совпадает с: ${list.filter((x) => x !== id).map((x) => ids.get(x)?.tag ?? 'позиция вне набора').join(', ')}` });
  }
  // циклы родителей
  for (const item of items) {
    const seen = new Set<string>([item.id]);
    let cur = item.parentId ? ids.get(item.parentId) : undefined;
    while (cur) {
      if (seen.has(cur.id)) { push(item.id, { code: 'parent-cycle', severity: 'error', message: 'Родители образуют цикл' }); break; }
      seen.add(cur.id);
      cur = cur.parentId ? ids.get(cur.parentId) : undefined;
    }
  }
  const gaps: RegistryCheck['gaps'] = [];
  for (const e of seqUsed.values()) {
    const missing = seqGaps(e.seg, e.nums);
    if (missing.length) gaps.push({ scope: e.scope, segment: e.segment, missing });
  }
  let errors = 0, warnings = 0;
  for (const list of byId.values()) for (const i of list) i.severity === 'error' ? errors++ : warnings++;
  return { byId, duplicates, gaps, errors, warnings };
}
