/**
 * Схема: проверка описания, построение регулярного выражения, наложения
 * (наследование), выбор схемы по привязке, номера версий.
 */
import type {
  Binding, DictMap, Issue, Rule, SchemeDef, SchemeOverlay, Segment, SeqSegment,
} from './types';
import { clone, validRegex } from './util';

const KEY_RE = /^[A-Za-z][A-Za-z0-9_]*$/;
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\/-]/g, '\\$&');

export function emptyScheme(objectType: string, label: string): SchemeDef {
  return {
    format: 1, objectType, label, separator: '-', case: 'upper', segments: [], rules: [],
    uniqueness: { scope: 'project', caseSensitive: false },
    counters: { gaps: 'allow', reuse: 'never' },
  };
}

export const seqText = (seg: SeqSegment, n: number): string => (seg.pad === false ? String(n) : String(n).padStart(seg.digits, '0'));
export const seqMax = (seg: SeqSegment): number => seg.max ?? 10 ** seg.digits - 1;
export const seqStart = (seg: SeqSegment, values: Record<string, string> = {}): number => {
  if (seg.startBy) {
    const v = seg.startBy.map[values[seg.startBy.key] ?? ''];
    if (v !== undefined) return v;
  }
  return seg.start ?? seg.min ?? 1;
};

const issue = (code: string, message: string, segment?: string, severity: 'error' | 'warning' = 'error'): Issue =>
  ({ code, severity, message, segment });

/** Проверка описания схемы перед сохранением и публикацией */
export function validateScheme(def: SchemeDef, dicts?: DictMap): Issue[] {
  const out: Issue[] = [];
  if (def.format !== 1) out.push(issue('scheme-format', 'Неизвестный формат схемы'));
  if (!def.objectType?.trim()) out.push(issue('scheme-type', 'Не указан тип объекта'));
  if (!def.segments?.length) out.push(issue('scheme-empty', 'В схеме нет сегментов'));
  if (def.maxLength !== undefined && !(def.maxLength > 0)) out.push(issue('scheme-maxlen', 'Предел длины должен быть больше нуля'));
  if (def.charset && !validRegex(def.charset)) out.push(issue('scheme-charset', 'Набор символов — неверное регулярное выражение'));
  const keys = new Map<string, number>();
  def.segments.forEach((s, i) => {
    if (!KEY_RE.test(s.key || '')) out.push(issue('segment-key', `Ключ сегмента «${s.key}» недопустим: латиница, цифры и «_», начинается с буквы`, s.key));
    if (keys.has(s.key)) out.push(issue('segment-dup', `Ключ «${s.key}» повторяется`, s.key));
    keys.set(s.key, i);
  });
  const need = (key: string | undefined, what: string, at: string) => {
    if (key && !keys.has(key)) out.push(issue('segment-ref', `${what} ссылается на несуществующий сегмент «${key}»`, at));
  };
  for (const s of def.segments) {
    if (s.when) {
      need(s.when.key, 'Условие', s.key);
      if (s.when.key === s.key) out.push(issue('segment-self', 'Условие сегмента ссылается на него самого', s.key));
    }
    if (s.minLen !== undefined && s.maxLen !== undefined && s.minLen > s.maxLen) out.push(issue('segment-len', 'Минимальная длина больше максимальной', s.key));
    switch (s.kind) {
      case 'fixed':
        if (!s.literal) out.push(issue('fixed-empty', 'Пустой постоянный текст', s.key));
        break;
      case 'dict': {
        if (!s.dictionary) out.push(issue('dict-ref', 'Не выбран справочник', s.key));
        else if (dicts && !dicts[s.dictionary]) out.push(issue('dict-missing', `Справочник «${s.dictionary}» не найден`, s.key));
        else if (dicts && s.limit) {
          for (const c of s.limit) if (!dicts[s.dictionary].items.some((i) => i.code.toUpperCase() === c.toUpperCase())) out.push(issue('limit-code', `Код «${c}» из ограничения не найден в справочнике`, s.key));
        }
        if (dicts && dicts[s.dictionary] && !dicts[s.dictionary].items.length && !dicts[s.dictionary].external) out.push(issue('dict-empty', `Справочник «${s.dictionary}» пуст`, s.key, 'warning'));
        break;
      }
      case 'seq':
        if (!(s.digits >= 1 && s.digits <= 12)) out.push(issue('seq-digits', 'Разрядность номера — от 1 до 12', s.key));
        if ((s.step ?? 1) < 1) out.push(issue('seq-step', 'Шаг номера должен быть не меньше 1', s.key));
        if (s.min !== undefined && s.max !== undefined && s.min > s.max) out.push(issue('seq-range', 'Минимум номера больше максимума', s.key));
        for (const k of s.scopeBy || []) need(k, 'Область счётчика', s.key);
        if (s.startBy) need(s.startBy.key, 'Начало нумерации', s.key);
        break;
      case 'text':
        if (s.pattern && !validRegex(s.pattern)) out.push(issue('text-pattern', 'Шаблон текста — неверное регулярное выражение', s.key));
        break;
      case 'derived':
        if (!s.source) out.push(issue('derived-source', 'У вычисляемого сегмента нет источника', s.key));
        if (s.from === 'segment') need(s.source, 'Вычисление', s.key);
        if (s.pattern && !validRegex(s.pattern)) out.push(issue('text-pattern', 'Шаблон — неверное регулярное выражение', s.key));
        break;
      case 'parent':
        break;
      default:
        out.push(issue('segment-kind', `Неизвестный вид сегмента у «${(s as Segment).key}»`, (s as Segment).key));
    }
  }
  // циклы вычисляемых сегментов
  const dep = (k: string): string | undefined => {
    const s = def.segments.find((x) => x.key === k);
    return s && s.kind === 'derived' && s.from === 'segment' ? s.source : undefined;
  };
  for (const s of def.segments) {
    const seen = new Set<string>([s.key]);
    let cur = dep(s.key);
    while (cur) {
      if (seen.has(cur)) { out.push(issue('derived-cycle', `Цикл вычислений через «${cur}»`, s.key)); break; }
      seen.add(cur);
      cur = dep(cur);
    }
  }
  const ruleIds = new Set<string>();
  for (const r of def.rules || []) {
    if (!r.id) out.push(issue('rule-id', 'У правила нет идентификатора'));
    if (ruleIds.has(r.id)) out.push(issue('rule-dup', `Правило «${r.id}» повторяется`));
    ruleIds.add(r.id);
    if (r.kind === 'required' || r.kind === 'allowed' || r.kind === 'range') need(r.segment, `Правило «${r.id}»`, r.segment);
    if (r.kind === 'allowed') need(r.whenKey, `Правило «${r.id}»`, r.whenKey);
    if (r.kind === 'forbid') for (const k of Object.keys(r.all)) need(k, `Правило «${r.id}»`, k);
    if (r.kind === 'pattern') {
      if (!validRegex(r.regex)) out.push(issue('rule-regex', `Правило «${r.id}»: неверное регулярное выражение`));
      if (r.segment) need(r.segment, `Правило «${r.id}»`, r.segment);
    }
  }
  if (def.sample) for (const k of Object.keys(def.sample)) if (!keys.has(k)) out.push(issue('sample-key', `Образец содержит неизвестный сегмент «${k}»`, k, 'warning'));
  return out;
}

export interface CompiledScheme {
  /** Источник регулярного выражения, с якорями ^ и $, именованные группы по ключам */
  regex: string;
  flags: string;
  /** Ограничения на каждый сегмент: фрагмент выражения */
  fragments: Array<{ key: string; source: string }>;
  errors: Issue[];
}

function fragmentOf(seg: Segment, dicts?: DictMap): string {
  switch (seg.kind) {
    case 'fixed': return esc(seg.literal);
    case 'dict': {
      const d = dicts?.[seg.dictionary];
      let codes = d ? d.items.flatMap((i) => [i.code, ...(i.aliases || [])]) : [];
      if (seg.limit) {
        const lim = new Set(seg.limit.map((c) => c.toUpperCase()));
        codes = d ? d.items.filter((i) => lim.has(i.code.toUpperCase())).flatMap((i) => [i.code, ...(i.aliases || [])]) : [];
      }
      if (!codes.length) return '[A-Za-z0-9]+';
      return `(?:${[...new Set(codes)].sort((a, b) => b.length - a.length || a.localeCompare(b)).map(esc).join('|')})`;
    }
    case 'seq': return seg.pad === false ? `\\d{1,${seg.digits}}` : `\\d{${seg.digits}}`;
    case 'text': return seg.pattern && validRegex(seg.pattern) ? `(?:${seg.pattern})` : '[A-Za-z0-9]+';
    case 'derived': return seg.pattern && validRegex(seg.pattern) ? `(?:${seg.pattern})` : '[A-Za-z0-9]+';
    case 'parent': return '\\S+?';
  }
}

/** Построить регулярное выражение схемы (приблизительное для условных сегментов: они считаются необязательными) */
export function compileScheme(def: SchemeDef, dicts?: DictMap): CompiledScheme {
  const errors = validateScheme(def, dicts).filter((i) => i.severity === 'error');
  let body = '';
  const fragments: CompiledScheme['fragments'] = [];
  def.segments.forEach((seg, i) => {
    const frag = fragmentOf(seg, dicts);
    fragments.push({ key: seg.key, source: frag });
    const sep = i === 0 ? '' : esc(seg.sep ?? def.separator);
    const group = `${sep}(?<${seg.key}>${frag})`;
    body += seg.optional || seg.when ? `(?:${group})?` : group;
  });
  return { regex: `^${body}$`, flags: def.case === 'keep' ? '' : 'i', fragments, errors };
}

/** Наложение проектного уровня на базовую схему */
export function applyOverlay(base: SchemeDef, overlay: SchemeOverlay): SchemeDef {
  const out = clone(base);
  if (overlay.set) Object.assign(out, clone(overlay.set));
  for (const [key, patch] of Object.entries(overlay.patch || {})) {
    const i = out.segments.findIndex((s) => s.key === key);
    if (i >= 0) out.segments[i] = { ...out.segments[i], ...clone(patch), key } as Segment;
  }
  if (overlay.remove?.length) out.segments = out.segments.filter((s) => !overlay.remove!.includes(s.key));
  for (const a of overlay.add || []) {
    const seg = clone(a.segment);
    if (a.after === undefined) out.segments.push(seg);
    else if (a.after === null) out.segments.unshift(seg);
    else {
      const i = out.segments.findIndex((s) => s.key === a.after);
      if (i >= 0) out.segments.splice(i + 1, 0, seg); else out.segments.push(seg);
    }
  }
  if (overlay.rulesRemove?.length) out.rules = out.rules.filter((r) => !overlay.rulesRemove!.includes(r.id));
  for (const r of overlay.rulesAdd || []) {
    const i = out.rules.findIndex((x) => x.id === r.id);
    if (i >= 0) out.rules[i] = clone(r); else out.rules.push(clone(r));
  }
  return out;
}

/** Цепочка наследования A←B←C: наложения применяются по порядку */
export function applyOverlays(base: SchemeDef, overlays: SchemeOverlay[]): SchemeDef {
  return overlays.reduce((acc, o) => applyOverlay(acc, o), base);
}

/** Не рассыпалось ли наложение после обновления базы */
export function checkOverlay(base: SchemeDef, overlay: SchemeOverlay): Issue[] {
  const out: Issue[] = [];
  const has = (k: string) => base.segments.some((s) => s.key === k);
  for (const k of Object.keys(overlay.patch || {})) if (!has(k)) out.push(issue('orphan-patch', `Наложение правит сегмент «${k}», которого нет в базовой схеме`, k));
  for (const k of overlay.remove || []) if (!has(k)) out.push(issue('orphan-remove', `Наложение убирает сегмент «${k}», которого нет в базовой схеме`, k, 'warning'));
  for (const a of overlay.add || []) {
    if (has(a.segment.key)) out.push(issue('key-clash', `Добавленный сегмент «${a.segment.key}» совпал с сегментом базовой схемы`, a.segment.key));
    if (a.after && !has(a.after)) out.push(issue('orphan-after', `Сегмент «${a.segment.key}» добавлен после «${a.after}», которого нет`, a.segment.key));
  }
  for (const id of overlay.rulesRemove || []) if (!base.rules.some((r) => r.id === id)) out.push(issue('rule-missing', `Наложение снимает правило «${id}», которого нет`, undefined, 'warning'));
  return out;
}

/** Выбор схемы для позиции по привязкам проекта */
export function resolveBinding(bindings: Binding[], q: { objectType: string; discipline?: string }): { binding: Binding | null; issues: Issue[] } {
  let best: Binding[] = [];
  let bestScore = -1;
  for (const b of bindings) {
    if (b.objectType !== q.objectType && b.objectType !== '*') continue;
    if (b.discipline && b.discipline !== q.discipline) continue;
    const score = (b.objectType === q.objectType ? 4 : 0) + (b.discipline ? 2 : 0) + (b.isDefault ? 0 : 1);
    if (score > bestScore) { best = [b]; bestScore = score; } else if (score === bestScore) best.push(b);
  }
  if (!best.length) return { binding: null, issues: [issue('binding-none', `Для типа «${q.objectType}» в проекте нет схемы`)] };
  if (best.length > 1) return { binding: null, issues: [issue('binding-conflict', `Для типа «${q.objectType}» подходит несколько схем: ${best.map((b) => b.schemeCode).join(', ')}`)] };
  return { binding: best[0], issues: [] };
}

/** Привязки, которые спорят друг с другом при одинаковых типе и дисциплине */
export function bindingConflicts(bindings: Binding[]): Issue[] {
  const seen = new Map<string, string>();
  const out: Issue[] = [];
  for (const b of bindings) {
    const k = `${b.objectType}|${b.discipline || ''}`;
    if (seen.has(k) && seen.get(k) !== b.schemeCode) out.push(issue('binding-conflict', `Тип «${b.objectType}»${b.discipline ? `, дисциплина «${b.discipline}»` : ''}: схемы ${seen.get(k)} и ${b.schemeCode}`));
    seen.set(k, b.schemeCode);
  }
  return out;
}

export interface Semver { major: number; minor: number; patch: number }
export function parseVersion(v: string): Semver | null {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(String(v).trim());
  return m ? { major: +m[1], minor: +m[2], patch: +m[3] } : null;
}
export function compareVersion(a: string, b: string): number {
  const x = parseVersion(a), y = parseVersion(b);
  if (!x || !y) return 0;
  return x.major - y.major || x.minor - y.minor || x.patch - y.patch;
}
export function bumpVersion(v: string, kind: 'major' | 'minor' | 'patch'): string {
  const x = parseVersion(v) || { major: 0, minor: 0, patch: 0 };
  if (kind === 'major') return `${x.major + 1}.0.0`;
  if (kind === 'minor') return `${x.major}.${x.minor + 1}.0`;
  return `${x.major}.${x.minor}.${x.patch + 1}`;
}

export type { Rule };

// ── Пункт 3.1: обновление базовой схемы с сохранением наложения ──────────────
export interface BaseUpgradeConflict {
  key: string;
  reason: string;
}

export interface BaseUpgradePlan {
  def: SchemeDef;
  conflicts: BaseUpgradeConflict[];
  changed: string[];
}

/** Вычисляет наложение производной схемы относительно базовой (изменённые/добавленные сегменты). */
export function extractOverlay(base: SchemeDef, derived: SchemeDef): SchemeOverlay {
  const baseByKey = new Map(base.segments.map((s) => [s.key, s]));
  const patch: Record<string, Partial<Segment>> = {};
  const add: Array<{ after?: string; segment: Segment }> = [];
  derived.segments.forEach((seg, idx) => {
    const b = baseByKey.get(seg.key);
    if (!b) {
      const prev = idx > 0 ? derived.segments[idx - 1]?.key : undefined;
      add.push({ ...(prev ? { after: prev } : {}), segment: clone(seg) });
    } else if (JSON.stringify(b) !== JSON.stringify(seg)) {
      patch[seg.key] = clone(seg);
    }
  });
  const derivedKeys = new Set(derived.segments.map((s) => s.key));
  const remove = base.segments.filter((s) => !derivedKeys.has(s.key)).map((s) => s.key);
  return {
    ...(Object.keys(patch).length ? { patch } : {}),
    ...(add.length ? { add } : {}),
    ...(remove.length ? { remove } : {}),
  } as unknown as SchemeOverlay;
}

/** Трёхстороннее слияние обновления базовой схемы (oldBase -> newBase) с проектным наложением. */
export function planBaseUpgrade(oldBase: SchemeDef, newBase: SchemeDef, overlay: SchemeOverlay): BaseUpgradePlan {
  const ov = (overlay || {}) as unknown as {
    separator?: string;
    patch?: Record<string, Partial<Segment>>;
    add?: Array<{ after?: string; segment: Segment } | Segment>;
    remove?: string[];
  };
  const oldByKey = new Map(oldBase.segments.map((s) => [s.key, s]));
  const newByKey = new Map(newBase.segments.map((s) => [s.key, s]));
  const conflicts: BaseUpgradeConflict[] = [];
  const changed: string[] = [];

  const next = clone(newBase);
  if (ov.separator && ov.separator !== oldBase.separator) {
    if (newBase.separator !== oldBase.separator && newBase.separator !== ov.separator) {
      conflicts.push({ key: 'separator', reason: 'Разделитель изменён и в базовой схеме, и в наложении проекта' });
    } else {
      next.separator = ov.separator;
    }
  }

  const removeSet = new Set(ov.remove || []);
  const outSegments: Segment[] = [];
  for (const seg of next.segments) {
    const oldSeg = oldByKey.get(seg.key);
    const baseChanged = !oldSeg || JSON.stringify(oldSeg) !== JSON.stringify(seg);
    if (baseChanged) changed.push(seg.key);

    if (removeSet.has(seg.key)) {
      if (baseChanged && oldSeg) {
        conflicts.push({ key: seg.key, reason: 'Сегмент обновлён в базовой схеме, но удалён в наложении проекта' });
      } else {
        continue;
      }
    }
    const localPatch = ov.patch?.[seg.key];
    if (localPatch) {
      if (baseChanged && oldSeg) {
        conflicts.push({ key: seg.key, reason: 'Сегмент изменён одновременно в базовой схеме и в проекте' });
      }
      outSegments.push({ ...seg, ...clone(localPatch) } as Segment);
    } else {
      outSegments.push(seg);
    }
  }

  for (const item of ov.add || []) {
    const extra: Segment = 'segment' in item ? item.segment : item;
    if (newByKey.has(extra.key)) {
      conflicts.push({ key: extra.key, reason: 'В базовой схеме появился сегмент с тем же ключом, что добавлен в проекте' });
    } else {
      outSegments.push(clone(extra));
    }
  }

  next.segments = outSegments;
  return { def: next, conflicts, changed };
}
