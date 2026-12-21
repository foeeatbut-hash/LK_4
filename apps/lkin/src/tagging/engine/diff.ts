/**
 * Разность схем и справочников, пакеты, перенос между проектами с картой кодов.
 */
import type { DictItem, Dictionary, DictMap, SchemeDef, Segment } from './types';
import { canonicalJson, checksum, clone, levenshtein } from './util';
import { bumpVersion } from './scheme';

export type ChangeKind =
  | 'meta' | 'segment-added' | 'segment-removed' | 'segment-moved' | 'segment-changed'
  | 'rule-added' | 'rule-removed' | 'rule-changed';

export interface SchemeChange {
  kind: ChangeKind;
  key?: string;
  field?: string;
  before?: unknown;
  after?: unknown;
  /** Меняет ли изменение форму существующих тегов */
  breaking: boolean;
  text: string;
}

export interface SchemeDiff {
  changes: SchemeChange[];
  breaking: boolean;
  bump: 'none' | 'patch' | 'minor' | 'major';
}

const COSMETIC_SEG = new Set(['label', 'hint']);
const SHAPE_META = ['separator', 'case', 'maxLength', 'charset'] as const;

export function diffSchemes(a: SchemeDef, b: SchemeDef): SchemeDiff {
  const changes: SchemeChange[] = [];
  for (const f of SHAPE_META) {
    if (canonicalJson(a[f]) !== canonicalJson(b[f])) changes.push({ kind: 'meta', field: f, before: a[f], after: b[f], breaking: true, text: `Изменено «${f}»: ${a[f] ?? '—'} → ${b[f] ?? '—'}` });
  }
  for (const f of ['label', 'description', 'sample', 'uniqueness', 'counters', 'parent'] as const) {
    if (canonicalJson(a[f]) !== canonicalJson(b[f])) changes.push({ kind: 'meta', field: f, before: a[f], after: b[f], breaking: f === 'uniqueness' || f === 'parent', text: `Изменено «${f}»` });
  }
  const ak = a.segments.map((s) => s.key), bk = b.segments.map((s) => s.key);
  for (const s of b.segments) if (!ak.includes(s.key)) changes.push({ kind: 'segment-added', key: s.key, after: s, breaking: !s.optional, text: `Добавлен сегмент «${s.label}» (${s.key})${s.optional ? ', необязательный' : ''}` });
  for (const s of a.segments) if (!bk.includes(s.key)) changes.push({ kind: 'segment-removed', key: s.key, before: s, breaking: true, text: `Удалён сегмент «${s.label}» (${s.key})` });
  const common = ak.filter((k) => bk.includes(k));
  const orderA = common, orderB = bk.filter((k) => ak.includes(k));
  if (orderA.join() !== orderB.join()) changes.push({ kind: 'segment-moved', breaking: true, text: 'Изменён порядок сегментов' });
  for (const k of common) {
    const sa = a.segments.find((s) => s.key === k)! as unknown as Record<string, unknown>;
    const sb = b.segments.find((s) => s.key === k)! as unknown as Record<string, unknown>;
    for (const f of new Set([...Object.keys(sa), ...Object.keys(sb)])) {
      if (canonicalJson(sa[f]) === canonicalJson(sb[f])) continue;
      const cosmetic = COSMETIC_SEG.has(f);
      const loosen = f === 'optional' && sb[f] === true;
      changes.push({ kind: 'segment-changed', key: k, field: f, before: sa[f], after: sb[f], breaking: !cosmetic && !loosen && !(f === 'limit' && isSuperset(sb[f], sa[f])), text: `Сегмент «${k}»: изменено «${f}»` });
    }
  }
  const ra = new Map(a.rules.map((r) => [r.id, r])), rb = new Map(b.rules.map((r) => [r.id, r]));
  for (const [id, r] of rb) {
    if (!ra.has(id)) changes.push({ kind: 'rule-added', key: id, after: r, breaking: r.severity !== 'warning', text: `Добавлено правило «${id}»` });
    else if (canonicalJson(ra.get(id)) !== canonicalJson(r)) changes.push({ kind: 'rule-changed', key: id, before: ra.get(id), after: r, breaking: true, text: `Изменено правило «${id}»` });
  }
  for (const [id, r] of ra) if (!rb.has(id)) changes.push({ kind: 'rule-removed', key: id, before: r, breaking: false, text: `Снято правило «${id}»` });
  const breaking = changes.some((c) => c.breaking);
  const bump = !changes.length ? 'none' : breaking ? 'major' : changes.some((c) => c.kind !== 'meta' || c.field !== 'label' && c.field !== 'description' && c.field !== 'sample') ? 'minor' : 'patch';
  return { changes, breaking, bump };
}

const isSuperset = (big: unknown, small: unknown) => Array.isArray(big) && Array.isArray(small) && small.every((x) => big.includes(x));

export function suggestBump(prevVersion: string, a: SchemeDef, b: SchemeDef): string {
  const d = diffSchemes(a, b);
  return d.bump === 'none' ? prevVersion : bumpVersion(prevVersion, d.bump);
}

/** Соответствие ключей сегментов старой и новой схемы: по ключу, затем по подписи, затем по виду и месту */
export function suggestSegmentMap(a: SchemeDef, b: SchemeDef): Record<string, string> {
  const out: Record<string, string> = {};
  const usedNew = new Set<string>();
  const lower = (s: string) => s.trim().toLowerCase();
  for (const s of a.segments) if (b.segments.some((x) => x.key === s.key)) { out[s.key] = s.key; usedNew.add(s.key); }
  for (const s of a.segments) {
    if (out[s.key]) continue;
    const m = b.segments.find((x) => !usedNew.has(x.key) && lower(x.label) === lower(s.label));
    if (m) { out[s.key] = m.key; usedNew.add(m.key); }
  }
  a.segments.forEach((s, i) => {
    if (out[s.key]) return;
    const m = b.segments.find((x, j) => !usedNew.has(x.key) && x.kind === s.kind && Math.abs(i - j) <= 1 && (s.kind !== 'dict' || (x as { dictionary?: string }).dictionary === (s as { dictionary?: string }).dictionary));
    if (m) { out[s.key] = m.key; usedNew.add(m.key); }
  });
  return Object.fromEntries(Object.entries(out).filter(([k, v]) => k !== v));
}

// ── Справочники ────────────────────────────────────────────────────────────

export interface DictDiff {
  added: string[];
  removed: string[];
  renamed: Array<{ code: string; before: string; after: string }>;
  statusChanged: Array<{ code: string; before: string; after: string }>;
  replaced: Array<{ code: string; to: string }>;
  same: boolean;
}

const up = (s: string) => s.toUpperCase();

export function diffDictionaries(a: Dictionary, b: Dictionary): DictDiff {
  const ia = new Map(a.items.map((i) => [up(i.code), i])), ib = new Map(b.items.map((i) => [up(i.code), i]));
  const d: DictDiff = { added: [], removed: [], renamed: [], statusChanged: [], replaced: [], same: false };
  for (const [k, i] of ib) {
    const o = ia.get(k);
    if (!o) { d.added.push(i.code); continue; }
    if (o.name !== i.name) d.renamed.push({ code: i.code, before: o.name, after: i.name });
    if ((o.status || 'active') !== (i.status || 'active')) d.statusChanged.push({ code: i.code, before: o.status || 'active', after: i.status || 'active' });
    if (i.replacedBy && i.replacedBy !== o.replacedBy) d.replaced.push({ code: i.code, to: i.replacedBy });
  }
  for (const [k, i] of ia) if (!ib.has(k)) d.removed.push(i.code);
  d.same = !d.added.length && !d.removed.length && !d.renamed.length && !d.statusChanged.length && !d.replaced.length;
  return d;
}

// ── Пакеты ─────────────────────────────────────────────────────────────────

export const PACKAGE_FORMAT = 'lk.tagging.package/1';

export interface PackageScheme { code: string; name: string; objectType: string; version: string; changelog?: string; def: SchemeDef }
export interface TaggingPackage {
  format: typeof PACKAGE_FORMAT;
  name: string;
  schemes: PackageScheme[];
  dictionaries: Dictionary[];
  bindings?: Array<{ objectType: string; discipline?: string; schemeCode: string; pinnedVersion?: string }>;
  checksum: string;
}

const bodyOf = (p: Omit<TaggingPackage, 'checksum'>) => ({ format: p.format, name: p.name, schemes: p.schemes, dictionaries: p.dictionaries, bindings: p.bindings || [] });

export function buildPackage(p: Omit<TaggingPackage, 'format' | 'checksum'>): TaggingPackage {
  const full = { format: PACKAGE_FORMAT as typeof PACKAGE_FORMAT, ...p };
  return { ...full, checksum: checksum(bodyOf(full)) };
}

export function readPackage(raw: unknown): { pkg: TaggingPackage; checksumOk: boolean } {
  const p = raw as TaggingPackage;
  if (!p || typeof p !== 'object' || typeof p.format !== 'string' || !p.format.startsWith('lk.tagging.package/')) throw new Error('Это не пакет схем тегов');
  if (p.format !== PACKAGE_FORMAT) throw new Error(`Формат пакета ${p.format} не поддерживается: нужен ${PACKAGE_FORMAT}`);
  if (!Array.isArray(p.schemes) || !Array.isArray(p.dictionaries)) throw new Error('В пакете нет схем или справочников');
  return { pkg: p, checksumOk: checksum(bodyOf(p)) === p.checksum };
}

export const schemeChecksum = (def: SchemeDef): string => checksum(def);

// ── Перенос ────────────────────────────────────────────────────────────────

export interface CodeMappingRow {
  dictionary: string;
  from: string;
  to: string | null;
  how: 'same' | 'alias' | 'name' | 'similar' | 'none';
  confidence: number;
}

export interface TransferPlan {
  schemes: Array<{ code: string; action: 'add' | 'same' | 'diverge'; diff?: SchemeDiff; sourceVersion: string; targetVersion?: string }>;
  dictionaries: Array<{ code: string; action: 'add' | 'same' | 'diverge'; diff?: DictDiff }>;
  codeMapping: CodeMappingRow[];
  unmapped: CodeMappingRow[];
  /** Пакет, готовый к вводу в приёмник: новые версии-черновики и добавленные справочники */
  result: TaggingPackage;
}

const normName = (s?: string) => String(s ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

function mapCodes(dictCode: string, src: Dictionary, tgt: Dictionary): CodeMappingRow[] {
  const out: CodeMappingRow[] = [];
  const names = new Map<string, DictItem>();
  for (const i of tgt.items) { const n = normName(i.name) || normName(i.nameEn); if (n) names.set(n, i); }
  for (const s of src.items) {
    const same = tgt.items.find((t) => up(t.code) === up(s.code));
    if (same) { out.push({ dictionary: dictCode, from: s.code, to: same.code, how: 'same', confidence: 1 }); continue; }
    const alias = tgt.items.find((t) => (t.aliases || []).some((a) => up(a) === up(s.code)) || (s.aliases || []).some((a) => up(a) === up(t.code)));
    if (alias) { out.push({ dictionary: dictCode, from: s.code, to: alias.code, how: 'alias', confidence: 0.95 }); continue; }
    const byName = names.get(normName(s.name)) || names.get(normName(s.nameEn));
    if (byName) { out.push({ dictionary: dictCode, from: s.code, to: byName.code, how: 'name', confidence: 0.8 }); continue; }
    let best: { it: DictItem; sim: number } | null = null;
    const sn = normName(s.name);
    if (sn.length >= 4) for (const t of tgt.items) {
      const tn = normName(t.name);
      if (!tn) continue;
      const sim = 1 - levenshtein(sn, tn) / Math.max(sn.length, tn.length);
      if (sim > 0.8 && (!best || sim > best.sim)) best = { it: t, sim };
    }
    if (best) out.push({ dictionary: dictCode, from: s.code, to: best.it.code, how: 'similar', confidence: Math.round(best.sim * 100) / 100 });
    else out.push({ dictionary: dictCode, from: s.code, to: null, how: 'none', confidence: 0 });
  }
  return out;
}

/** Сравнить пакет-источник с состоянием приёмника и подготовить перенос */
export function planTransfer(source: TaggingPackage, target: { schemes: PackageScheme[]; dictionaries: Dictionary[] } | null): TransferPlan {
  const tSchemes = new Map((target?.schemes || []).map((s) => [s.code, s]));
  const tDicts = new Map((target?.dictionaries || []).map((d) => [d.code, d]));
  const schemes: TransferPlan['schemes'] = [];
  const dictionaries: TransferPlan['dictionaries'] = [];
  const codeMapping: CodeMappingRow[] = [];
  const outSchemes: PackageScheme[] = [];
  const outDicts: Dictionary[] = [];
  for (const d of source.dictionaries) {
    const t = tDicts.get(d.code);
    if (!t) { dictionaries.push({ code: d.code, action: 'add' }); outDicts.push(clone(d)); continue; }
    const diff = diffDictionaries(t, d);
    dictionaries.push({ code: d.code, action: diff.same ? 'same' : 'diverge', diff });
    if (!diff.same) { outDicts.push(clone(d)); codeMapping.push(...mapCodes(d.code, d, t).filter((m) => m.how !== 'same')); }
  }
  for (const s of source.schemes) {
    const t = tSchemes.get(s.code);
    if (!t) { schemes.push({ code: s.code, action: 'add', sourceVersion: s.version }); outSchemes.push(clone(s)); continue; }
    if (schemeChecksum(t.def) === schemeChecksum(s.def)) { schemes.push({ code: s.code, action: 'same', sourceVersion: s.version, targetVersion: t.version }); continue; }
    schemes.push({ code: s.code, action: 'diverge', diff: diffSchemes(t.def, s.def), sourceVersion: s.version, targetVersion: t.version });
    outSchemes.push(clone(s));
  }
  return {
    schemes, dictionaries, codeMapping, unmapped: codeMapping.filter((m) => !m.to),
    result: buildPackage({ name: source.name, schemes: outSchemes, dictionaries: outDicts, bindings: source.bindings }),
  };
}

/** Применить карту кодов к схеме источника: ограничения `limit` и таблицы `allowed` получают целевые коды */
export function remapScheme(def: SchemeDef, mapping: CodeMappingRow[]): SchemeDef {
  const out = clone(def);
  const m = new Map(mapping.filter((r) => r.to).map((r) => [`${r.dictionary}|${up(r.from)}`, r.to!]));
  out.segments = out.segments.map((s: Segment) => {
    if (s.kind === 'dict' && s.limit) return { ...s, limit: s.limit.map((c) => m.get(`${s.dictionary}|${up(c)}`) ?? c) };
    return s;
  });
  return out;
}

export type { DictMap };
