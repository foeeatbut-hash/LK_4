/**
 * План миграции между версиями схемы: пересчёт тегов набора позиций,
 * классификация, конфликты, решения, итоговая проверка уникальности, откат.
 * Ничего не пишет. Описание — docs/lkin/tagging.md, раздел 6.
 */
import type { DictMap, EngineItem, Issue, SchemeDef, TagOverride } from './types';
import { composeTag, parseTag } from './compose';
import { lookupCode } from './dictionary';
import { waived } from './validate';
import { seqMax, seqText } from './scheme';
import { tagKeyOf } from './util';

export type RowStatus = 'unchanged' | 'auto' | 'kept' | 'conflict' | 'blocked' | 'deferred' | 'resolved';

export type ReasonCode =
  | 'duplicate' | 'invalid' | 'missing-code' | 'retired-code' | 'missing-attr' | 'seq-range'
  | 'override-conflict' | 'parent-changed' | 'parent-cycle' | 'unparsed' | 'reason-required'
  | 'override-expired' | 'counter-collision';

export interface Reason {
  code: ReasonCode;
  message: string;
  segment?: string;
  value?: string;
  with?: string[];
  /** info — не требует решения */
  level: 'hard' | 'info';
}

export type ResolutionAction = 'accept' | 'keep-alias' | 'keep-old' | 'renumber' | 'set-values' | 'defer' | 'unblock' | 'map-code';

export interface Resolution {
  itemId?: string;
  action: ResolutionAction;
  values?: Record<string, string>;
  reason?: string;
  /** map-code */
  dictionary?: string;
  from?: string;
  to?: string;
}

export interface MigOptions {
  /** старый ключ сегмента → новый */
  segmentMap?: Record<string, string>;
  /** справочник → {старый код → новый} */
  codeMap?: Record<string, Record<string, string>>;
  includeFrozen?: boolean;
  date?: string;
  /** Ключи уникальности тегов вне плана и псевдонимов (занимают имена) */
  externalKeys?: string[];
  resolutions?: Resolution[];
  /** Высшие номера вне плана по области счётчика */
  seqFloor?: Record<string, number>;
  schemeCode?: string;
}

export interface MigInput {
  from: SchemeDef;
  to: SchemeDef;
  fromDicts: DictMap;
  toDicts: DictMap;
  items: EngineItem[];
  options?: MigOptions;
}

export interface PlanRow {
  itemId: string;
  oldTag: string;
  newTag: string;
  /** Тег после применения плана с учётом решений */
  finalTag: string;
  oldValues: Record<string, string>;
  newValues: Record<string, string>;
  changed: string[];
  status: RowStatus;
  reasons: Reason[];
  resolution?: Resolution;
  docs: number;
  version?: number;
  alias?: { oldTag: string; kind: 'renamed' | 'kept-alias' };
  newOverride?: TagOverride;
  unblocked?: boolean;
}

export interface PlanSummary {
  total: number;
  unchanged: number;
  auto: number;
  kept: number;
  conflict: number;
  blocked: number;
  deferred: number;
  resolved: number;
  /** Позиций, у которых тег изменится */
  willChange: number;
  documents: number;
  byReason: Partial<Record<ReasonCode, number>>;
}

export interface MigrationPlan {
  rows: PlanRow[];
  summary: PlanSummary;
  ready: boolean;
  aliases: Array<{ itemId: string; oldTag: string; newTag: string; kind: 'renamed' | 'kept-alias' }>;
  codeMap: Record<string, Record<string, string>>;
}

const hard = (code: ReasonCode, message: string, extra: Partial<Reason> = {}): Reason => ({ code, message, level: 'hard', ...extra });
const info = (code: ReasonCode, message: string, extra: Partial<Reason> = {}): Reason => ({ code, message, level: 'info', ...extra });

function reasonOfIssue(i: Issue): Reason | null {
  if (i.severity !== 'error') return null;
  switch (i.code) {
    case 'dict-unknown': return hard('missing-code', i.message, { segment: i.segment, value: i.value });
    case 'dict-retired': case 'dict-expired': case 'dict-notyet': return hard('retired-code', i.message, { segment: i.segment, value: i.value });
    case 'missing-required': case 'missing-attr': case 'parent-missing': return hard('missing-attr', i.message, { segment: i.segment });
    case 'seq-range': case 'seq-format': return hard('seq-range', i.message, { segment: i.segment, value: i.value });
    default: return hard('invalid', i.message, { segment: i.segment, value: i.value });
  }
}

const upper = (s: string) => String(s ?? '').toUpperCase();

function mapCode(codeMap: Record<string, Record<string, string>>, dict: string, v: string): string {
  const m = codeMap[dict];
  if (!m) return v;
  const key = Object.keys(m).find((k) => upper(k) === upper(v));
  return key ? m[key] : v;
}

/** Порядок «родитель → потомок»; позиции на цикле — в cyc */
function orderItems(items: EngineItem[]): { order: EngineItem[]; cyc: Set<string> } {
  const byId = new Map(items.map((i) => [i.id, i]));
  const state = new Map<string, 0 | 1 | 2>();
  const order: EngineItem[] = [];
  const cyc = new Set<string>();
  const visit = (it: EngineItem, stack: string[]) => {
    const st = state.get(it.id);
    if (st === 2) return;
    if (st === 1) { for (const id of stack.slice(stack.indexOf(it.id))) cyc.add(id); return; }
    state.set(it.id, 1);
    const p = it.parentId ? byId.get(it.parentId) : undefined;
    if (p) visit(p, [...stack, it.id]);
    state.set(it.id, 2);
    order.push(it);
  };
  for (const it of items) visit(it, []);
  return { order, cyc };
}

interface Pass { rows: Map<string, PlanRow>; order: EngineItem[] }

function computePass(input: MigInput, codeMap: Record<string, Record<string, string>>, assigned: Map<string, Record<string, string>>, resByItem: Map<string, Resolution>): Pass {
  const { from, to, fromDicts, toDicts, items } = input;
  const opts = input.options || {};
  const segMap = opts.segmentMap || {};
  const inverse: Record<string, string> = {};
  for (const [o, n] of Object.entries(segMap)) inverse[n] = o;
  const { order, cyc } = orderItems(items);
  const rows = new Map<string, PlanRow>();

  for (const item of order) {
    const reasons: Reason[] = [];
    const res = resByItem.get(item.id);
    const oldTag = item.tag || '';
    let oldValues = { ...(item.values || {}) };
    if (!Object.keys(oldValues).length && oldTag && !item.override) {
      const p = parseTag(from, oldTag, fromDicts, { date: opts.date });
      if (p.candidates[0] && p.ok) oldValues = p.candidates[0].values;
      else reasons.push(hard('unparsed', 'Тег не разобран по прежней схеме: значения сегментов неизвестны'));
    }
    const parentRow = item.parentId ? rows.get(item.parentId) : undefined;
    const parentTag = parentRow ? parentRow.finalTag || parentRow.oldTag : item.parentTag;
    const parentUnsolved = !!parentRow && parentRow.status === 'conflict' && !parentRow.newTag;

    // значения по новым ключам, коды через карту и замены
    const values: Record<string, string> = {};
    for (const seg of to.segments) {
      const ok = inverse[seg.key] ?? seg.key;
      let v = oldValues[ok] ?? oldValues[seg.key] ?? '';
      if (v && seg.kind === 'dict') {
        v = mapCode(codeMap, seg.dictionary, v);
        const hit = lookupCode(toDicts[seg.dictionary], v, opts.date, { followReplaced: true });
        if (hit.item && hit.via === 'replaced') v = hit.code;
      }
      if (v) values[seg.key] = v;
    }
    if (res?.action === 'set-values' && res.values) Object.assign(values, res.values);
    const forced = assigned.get(item.id);
    if (forced) Object.assign(values, forced);

    if (item.parentId && cyc.has(item.id)) reasons.push(hard('parent-cycle', 'Позиция входит в цикл родителей'));
    if (parentUnsolved) reasons.push(hard('parent-changed', 'Родитель ещё не решён: тег потомка зависит от тега родителя'));

    let newTag = '';
    let newValues = values;
    const o = item.override || null;
    let kept = false;
    if (!cyc.has(item.id) && !parentUnsolved) {
      if (o?.mode === 'tag') {
        const p = parseTag(to, o.tag || '', toDicts, { date: opts.date });
        const issues = (p.candidates[0]?.issues || p.issues).filter((i) => i.severity === 'error' && !waived(o, i));
        if (!o.tag) reasons.push(hard('override-conflict', 'Исключение без тега'));
        else if (issues.length) reasons.push(hard('override-conflict', `Исключение нарушает новую схему: ${issues[0].message}`, { segment: issues[0].segment }));
        else { newTag = o.tag; kept = true; if (p.candidates[0]) newValues = p.candidates[0].values; }
      } else {
        const r = composeTag(to, toDicts, { attrs: item.attrs, values: { ...values, ...(o?.mode === 'segments' ? o.values || {} : {}) }, parentTag, date: opts.date });
        newValues = r.values;
        const errors = r.issues.filter((i) => !waived(o, i));
        const rs = errors.map(reasonOfIssue).filter((x): x is Reason => !!x);
        if (o) {
          if (rs.length) reasons.push(hard('override-conflict', `Исключение нарушает новое правило: ${rs[0].message}`, { segment: rs[0].segment }));
          else kept = true;
        } else reasons.push(...rs);
        if (!rs.length && r.tag) newTag = r.tag;
        else if (!rs.length && !r.tag) reasons.push(hard('missing-attr', 'Тег не собран: не хватает значений'));
      }
      if (o?.expiresAt && opts.date && o.expiresAt < opts.date) reasons.push(info('override-expired', `Срок исключения истёк ${o.expiresAt}`));
    }
    if (newTag && parentRow && parentRow.finalTag !== parentRow.oldTag && newTag !== oldTag) reasons.push(info('parent-changed', 'Тег изменился вслед за тегом родителя'));

    const changed = to.segments.map((s) => s.key).filter((k) => (newValues[k] ?? '') !== (oldValues[inverse[k] ?? k] ?? ''));
    const blockedByStatus = (item.status === 'frozen' || item.status === 'issued') && !opts.includeFrozen && res?.action !== 'unblock';
    const hasHard = reasons.some((r) => r.level === 'hard');
    let status: RowStatus;
    if (blockedByStatus) status = 'blocked';
    else if (hasHard) status = 'conflict';
    else if (kept) status = 'kept';
    else status = newTag === oldTag ? 'unchanged' : 'auto';

    rows.set(item.id, {
      itemId: item.id, oldTag, newTag, finalTag: newTag || oldTag, oldValues, newValues, changed, status, reasons,
      docs: item.docs ?? 0, version: item.version, ...(res?.action === 'unblock' ? { unblocked: true } : {}),
    });
  }
  return { rows, order };
}

/** Рассчитать план. Чистая функция: те же входные данные дают тот же план */
export function planMigration(input: MigInput): MigrationPlan {
  const opts = input.options || {};
  const resolutions = opts.resolutions || [];
  const codeMap: Record<string, Record<string, string>> = {};
  for (const [d, m] of Object.entries(opts.codeMap || {})) codeMap[d] = { ...m };
  for (const r of resolutions) if (r.action === 'map-code' && r.dictionary && r.from && r.to) (codeMap[r.dictionary] ||= {})[r.from] = r.to;
  const resByItem = new Map<string, Resolution>();
  for (const r of resolutions) if (r.itemId) resByItem.set(r.itemId, r);

  let pass = computePass(input, codeMap, new Map(), resByItem);

  // «Новый номер»: выдать номер в области, затем пересчитать (потомки зависят от тегов родителей)
  const renumber = [...resByItem.values()].filter((r) => r.action === 'renumber');
  if (renumber.length) {
    const assigned = new Map<string, Record<string, string>>();
    const used = new Map<string, number>();
    const seqSegs = input.to.segments.filter((s) => s.kind === 'seq');
    const scopeOf = (seg: any, v: Record<string, string>) => [seg.key, ...(seg.scopeBy || []).map((k: string) => `${k}=${v[k] ?? ''}`)].join('|');
    const renumIds = new Set(renumber.map((r) => r.itemId));
    for (const [id, row] of pass.rows) {
      if (renumIds.has(id)) continue;
      for (const seg of seqSegs) {
        const n = /^\d+$/.test(row.newValues[seg.key] ?? '') ? parseInt(row.newValues[seg.key], 10) : NaN;
        if (!Number.isNaN(n)) { const k = scopeOf(seg, row.newValues); used.set(k, Math.max(used.get(k) ?? -Infinity, n)); }
      }
    }
    for (const [k, v] of Object.entries(opts.seqFloor || {})) used.set(k, Math.max(used.get(k) ?? -Infinity, v));
    for (const r of renumber) {
      const row = pass.rows.get(r.itemId!);
      if (!row) continue;
      const patch: Record<string, string> = {};
      for (const seg of seqSegs) {
        if (seg.kind !== 'seq') continue;
        const vals = { ...row.newValues };
        const k = scopeOf(seg, vals);
        const hi = used.get(k);
        const startN = seg.start ?? seg.min ?? 1;
        const step = seg.step ?? 1;
        const n = hi === undefined || hi === -Infinity ? startN : Math.max(startN, hi + step);
        if (n > seqMax(seg)) continue;
        used.set(k, n);
        patch[seg.key] = seqText(seg, n);
      }
      assigned.set(r.itemId!, patch);
    }
    pass = computePass(input, codeMap, assigned, resByItem);
  }

  const rows = pass.order.map((it) => pass.rows.get(it.id)!);

  // решения по позициям
  for (const row of rows) {
    const res = resByItem.get(row.itemId);
    if (!res) continue;
    row.resolution = res;
    const needsDecision = row.status === 'conflict' || row.status === 'blocked';
    switch (res.action) {
      case 'defer':
        row.status = 'deferred'; row.finalTag = row.oldTag; break;
      case 'keep-old':
        if (!res.reason?.trim()) { row.reasons.push(hard('reason-required', 'Для исключения нужна причина')); row.status = 'conflict'; break; }
        row.status = 'resolved'; row.finalTag = row.oldTag;
        row.reasons = row.reasons.filter((r) => r.level === 'info');
        row.newOverride = { mode: 'tag', tag: row.oldTag, reason: res.reason.trim(), scope: 'locked' };
        break;
      case 'keep-alias':
        if (row.newTag && !row.reasons.some((r) => r.level === 'hard' && r.code !== 'duplicate')) {
          row.alias = { oldTag: row.oldTag, kind: 'kept-alias' };
          if (row.status === 'conflict') row.status = 'resolved';
        }
        break;
      case 'set-values': case 'renumber':
        if (row.status === 'auto' || row.status === 'unchanged') row.status = row.newTag === row.oldTag ? 'unchanged' : 'resolved';
        else if (row.status === 'kept') row.status = 'resolved';
        break;
      case 'unblock':
        if (!needsDecision || row.status !== 'blocked') break;
        break;
      default: break;
    }
    if ((res.action === 'set-values' || res.action === 'renumber' || res.action === 'keep-alias') && row.status === 'auto') row.status = 'resolved';
  }
  // set-values/renumber/unblock, у которых конфликт снялся при пересчёте, отмечены как «решено»
  for (const row of rows) {
    const res = resByItem.get(row.itemId);
    if (res && ['set-values', 'renumber', 'unblock'].includes(res.action) && (row.status === 'auto' || row.status === 'kept')) row.status = 'resolved';
  }

  // итоговые теги и уникальность на всём наборе
  const finalOf = (r: PlanRow): string => {
    if (r.status === 'blocked' || r.status === 'deferred') return r.oldTag;
    if (r.resolution?.action === 'keep-old' && r.status === 'resolved') return r.oldTag;
    return r.newTag || r.oldTag;
  };
  const uniq = input.to.uniqueness;
  const keyOf = (t: string) => tagKeyOf(t, uniq);
  const external = new Set((opts.externalKeys || []).map((k) => k));
  const groups = new Map<string, PlanRow[]>();
  for (const r of rows) {
    r.finalTag = finalOf(r);
    if (!r.finalTag) continue;
    const k = keyOf(r.finalTag);
    (groups.get(k) || groups.set(k, []).get(k)!).push(r);
  }
  for (const [k, list] of groups) {
    const ext = external.has(k);
    if (list.length < 2 && !ext) continue;
    const owners = list.filter((r) => r.finalTag === r.oldTag);
    let flaggedSet: PlanRow[];
    if (ext) { flaggedSet = list.filter((r) => r.finalTag !== r.oldTag); if (!flaggedSet.length) flaggedSet = list; }
    else flaggedSet = owners.length === 1 ? list.filter((r) => !owners.includes(r)) : list;
    for (const r of flaggedSet) {
      r.reasons.push(hard('duplicate', `Тег «${r.finalTag}» занят${ext ? ' позицией или псевдонимом вне плана' : ' другой позицией плана'}`, { with: list.filter((x) => x !== r).map((x) => x.itemId), value: r.finalTag }));
      if (r.status !== 'blocked' && r.status !== 'deferred') r.status = 'conflict';
    }
  }
  for (const r of rows) {
    if (r.status === 'unchanged' || r.status === 'auto' || r.status === 'resolved' || r.status === 'kept') {
      if (r.finalTag !== r.oldTag && !r.alias && r.status !== 'kept') r.alias = { oldTag: r.oldTag, kind: 'renamed' };
    }
    if (r.status === 'conflict' || r.status === 'blocked' || r.status === 'deferred') delete r.alias;
  }

  const summary: PlanSummary = { total: rows.length, unchanged: 0, auto: 0, kept: 0, conflict: 0, blocked: 0, deferred: 0, resolved: 0, willChange: 0, documents: 0, byReason: {} };
  for (const r of rows) {
    summary[r.status]++;
    if (r.status !== 'conflict' && r.status !== 'blocked' && r.status !== 'deferred' && r.finalTag !== r.oldTag) { summary.willChange++; summary.documents += r.docs; }
    for (const re of r.reasons) if (re.level === 'hard') summary.byReason[re.code] = (summary.byReason[re.code] || 0) + 1;
  }
  const aliases = rows.filter((r) => r.alias).map((r) => ({ itemId: r.itemId, oldTag: r.alias!.oldTag, newTag: r.finalTag, kind: r.alias!.kind }));
  return { rows, summary, ready: summary.conflict === 0, aliases, codeMap };
}

/** План с добавленными решениями: единая точка для интерфейса (пересчёт после каждого решения) */
export function resolve(input: MigInput, more: Resolution[]): MigrationPlan {
  const base = input.options?.resolutions || [];
  // решение по позиции заменяет прежнее; map-code копится
  const kept = base.filter((r) => !(r.itemId && more.some((m) => m.itemId === r.itemId)));
  return planMigration({ ...input, options: { ...input.options, resolutions: [...kept, ...more] } });
}

/** Массовое решение по отбору строк плана */
export function bulkResolutions(plan: MigrationPlan, filter: (r: PlanRow) => boolean, make: (r: PlanRow) => Resolution): Resolution[] {
  return plan.rows.filter(filter).map(make);
}

/** Применять нечего или есть неразрешённое — причина отказа применения, иначе null */
export function applyBlocker(plan: MigrationPlan): string | null {
  if (!plan.rows.length) return 'В плане нет позиций';
  if (!plan.ready) return `Не решено конфликтов: ${plan.summary.conflict}`;
  return null;
}

/** Устарел ли план: позиции, изменённые после расчёта */
export function staleItems(plan: MigrationPlan, current: Array<{ id: string; version?: number; tag?: string }>): string[] {
  const cur = new Map(current.map((c) => [c.id, c]));
  const out: string[] = [];
  for (const r of plan.rows) {
    const c = cur.get(r.itemId);
    if (!c) { out.push(r.itemId); continue; }
    if (r.version !== undefined && c.version !== undefined && c.version !== r.version) out.push(r.itemId);
    else if (c.tag !== undefined && c.tag !== r.oldTag) out.push(r.itemId);
  }
  return out;
}

export interface RollbackPlan {
  restore: Array<{ itemId: string; toTag: string; fromTag: string }>;
  skipped: Array<{ itemId: string; reason: string }>;
}

/** Откат: вернуть теги тех позиций, что с момента применения не менялись */
export function planRollback(rows: Array<Pick<PlanRow, 'itemId' | 'oldTag' | 'finalTag' | 'status'>>, current: Array<{ id: string; tag: string }>): RollbackPlan {
  const cur = new Map(current.map((c) => [c.id, c.tag]));
  const out: RollbackPlan = { restore: [], skipped: [] };
  for (const r of rows) {
    if (!['auto', 'resolved', 'unchanged', 'kept'].includes(r.status)) continue;
    const t = cur.get(r.itemId);
    if (t === undefined) out.skipped.push({ itemId: r.itemId, reason: 'позиция удалена' });
    else if (t !== r.finalTag) out.skipped.push({ itemId: r.itemId, reason: `тег изменён после миграции: ${t}` });
    else out.restore.push({ itemId: r.itemId, toTag: r.oldTag, fromTag: r.finalTag });
  }
  return out;
}
