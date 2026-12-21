/**
 * Сборка тега из значений, разбор тега на сегменты, проверка значений.
 * Одни и те же функции вызывают окно и сервер.
 */
import type {
  Candidate, ComposeContext, ComposeResult, DerivedSegment, DictMap, Issue, ParseResult, Part, SchemeDef,
  Segment, SeqSegment,
} from './types';
import { lookupCode, nearest } from './dictionary';
import { seqMax, seqStart, seqText } from './scheme';
import { applyCase, evalCond, hasHomoglyph, sepOf, segCase, testRegex } from './util';

const err = (code: string, message: string, segment?: string, extra: Partial<Issue> = {}): Issue =>
  ({ code, severity: 'error', message, segment, ...extra });
const warn = (code: string, message: string, segment?: string, extra: Partial<Issue> = {}): Issue =>
  ({ code, severity: 'warning', message, segment, ...extra });

function derive(seg: DerivedSegment, ctx: ComposeContext, values: Record<string, string>): string {
  let src = '';
  if (seg.from === 'attr') src = ctx.attrs?.[seg.source] ?? '';
  else if (seg.from === 'segment') src = values[seg.source] ?? '';
  else src = seg.source === 'tag' ? ctx.parentTag ?? '' : ctx.parentValues?.[seg.source] ?? '';
  src = String(src ?? '').trim();
  if (!src) return '';
  const t = seg.transform ?? (seg.map ? 'map' : 'copy');
  const a = seg.args || [];
  switch (t) {
    case 'upper': return src.toUpperCase();
    case 'lower': return src.toLowerCase();
    case 'pad': return src.padStart(Number(a[0] ?? 0), String(a[1] ?? '0'));
    case 'substr': return src.substr(Number(a[0] ?? 0), a[1] === undefined ? undefined : Number(a[1]));
    case 'first': return src.slice(0, Number(a[0] ?? 1));
    case 'digits': return src.replace(/\D/g, '');
    case 'map': return seg.map?.[src] ?? '';
    default: return src;
  }
}

/** Значения всех сегментов: введённые, постоянные, вычисленные, из родителя */
export function resolveValues(scheme: SchemeDef, ctx: ComposeContext): { values: Record<string, string>; derived: Set<string>; fromParent: Set<string>; active: Set<string> } {
  const values: Record<string, string> = {};
  for (const [k, v] of Object.entries(ctx.values || {})) values[k] = String(v ?? '').trim();
  const derived = new Set<string>();
  const fromParent = new Set<string>();
  for (let pass = 0; pass <= scheme.segments.length; pass++) {
    let changed = false;
    for (const seg of scheme.segments) {
      let next: string | undefined;
      if (seg.kind === 'fixed') next = seg.literal;
      else if (seg.kind === 'parent') {
        const part = seg.part ?? 'tag';
        const v = part === 'tag' ? ctx.parentTag : ctx.parentValues?.[part];
        if (v) { next = String(v).trim(); fromParent.add(seg.key); }
      } else if (seg.kind === 'derived') {
        const v = derive(seg, ctx, values);
        if (v) { next = v; derived.add(seg.key); }
      }
      if (next !== undefined && values[seg.key] !== next) { values[seg.key] = next; changed = true; }
    }
    if (!changed) break;
  }
  const active = new Set(scheme.segments.filter((s) => evalCond(s.when, values)).map((s) => s.key));
  return { values, derived, fromParent, active };
}

function normalizeValue(scheme: SchemeDef, seg: Segment, raw: string, dicts: DictMap, date: string | undefined, issues: Issue[]): string {
  let v = String(raw ?? '').trim();
  if (!v) return '';
  if (seg.kind === 'fixed') return seg.literal;
  if (seg.kind === 'dict') {
    const dict = dicts[seg.dictionary];
    if (dict && (dict.items.length || !dict.external)) {
      const hit = lookupCode(dict, v, date);
      if (!hit.item) {
        const near = nearest(dict, v).map((i) => i.code);
        issues.push(err('dict-unknown', `Код «${v}» не найден в справочнике «${dict.name}»`, seg.key, { value: v, hint: near.length ? `Возможно: ${near.join(', ')}` : undefined }));
        return applyCase(v, segCase(scheme, seg));
      }
      if (hit.via === 'alias') issues.push(warn('dict-alias', `«${v}» — прежнее написание, приведено к «${hit.code}»`, seg.key, { value: v }));
      if (hit.state === 'retired') issues.push(err('dict-retired', `Код «${hit.code}» выведен из употребления`, seg.key, { value: hit.code, hint: hit.item.replacedBy ? `Заменён на «${hit.item.replacedBy}»` : undefined }));
      else if (hit.state === 'expired') issues.push(err('dict-expired', `Код «${hit.code}» не действует на ${date}`, seg.key, { value: hit.code }));
      else if (hit.state === 'notyet') issues.push(err('dict-notyet', `Код «${hit.code}» начнёт действовать позже`, seg.key, { value: hit.code }));
      else if (hit.state === 'deprecated' && !seg.allowDeprecated) issues.push(warn('dict-deprecated', `Код «${hit.code}» устарел`, seg.key, { value: hit.code, hint: hit.item.replacedBy ? `Заменён на «${hit.item.replacedBy}»` : undefined }));
      if (seg.limit && !seg.limit.some((c) => c.toUpperCase() === hit.code.toUpperCase())) {
        issues.push(err('dict-not-allowed', `Код «${hit.code}» не допускается в этом сегменте`, seg.key, { value: hit.code }));
      }
      v = hit.code;
    }
    return applyCase(v, segCase(scheme, seg));
  }
  if (seg.kind === 'seq') {
    if (!/^\d+$/.test(v)) { issues.push(err('seq-format', `Номер «${v}» должен состоять из цифр`, seg.key, { value: v })); return v; }
    const n = parseInt(v, 10);
    if (n > seqMax(seg) || (seg.min !== undefined && n < seg.min) || v.replace(/^0+/, '').length > seg.digits) {
      issues.push(err('seq-range', `Номер ${n} вне диапазона ${seg.min ?? 0}…${seqMax(seg)} (разрядность ${seg.digits})`, seg.key, { value: v }));
      return v;
    }
    const start = seqStart(seg);
    if ((seg.step ?? 1) > 1 && (n - start) % (seg.step ?? 1) !== 0) issues.push(warn('seq-step', `Номер ${n} не попадает в шаг ${seg.step}`, seg.key, { value: v }));
    return seqText(seg, n);
  }
  v = applyCase(v, segCase(scheme, seg));
  if (/\s/.test(v) && !(seg.kind === 'text' && seg.pattern)) issues.push(err('bad-space', `В значении «${v}» есть пробел`, seg.key, { value: v }));
  const pat = seg.kind === 'text' || seg.kind === 'derived' ? seg.pattern : undefined;
  if (pat && !testRegex(pat, v)) issues.push(err('text-pattern', `Значение «${v}» не соответствует шаблону`, seg.key, { value: v }));
  if (hasHomoglyph(v)) issues.push(warn('homoglyph', `В «${v}» есть кириллические буквы, похожие на латинские`, seg.key, { value: v, hint: 'Замените их латинскими: иначе тег не совпадёт с «таким же» латинским' }));
  return v;
}

function checkRules(scheme: SchemeDef, values: Record<string, string>, active: Set<string>, tag: string, issues: Issue[]): void {
  for (const r of scheme.rules || []) {
    const sev = r.severity === 'warning' ? warn : err;
    const text = (d: string) => r.message || d;
    switch (r.kind) {
      case 'required':
        if (active.has(r.segment) && evalCond(r.when, values) && !values[r.segment]) issues.push(sev('rule-required', text(`Сегмент «${r.segment}» обязателен`), r.segment, { rule: r.id }));
        break;
      case 'allowed': {
        const list = r.map[values[r.whenKey] ?? ''];
        const v = values[r.segment];
        if (list && v && !list.some((x) => x.toUpperCase() === v.toUpperCase())) issues.push(sev('rule-allowed', text(`При «${r.whenKey}» = ${values[r.whenKey]} значение «${v}» недопустимо; допустимо: ${list.join(', ')}`), r.segment, { rule: r.id, value: v }));
        break;
      }
      case 'forbid':
        if (Object.entries(r.all).every(([k, list]) => list.some((x) => x.toUpperCase() === (values[k] ?? '').toUpperCase()))) issues.push(sev('rule-forbid', text('Запрещённое сочетание значений'), undefined, { rule: r.id }));
        break;
      case 'range': {
        const raw = values[r.segment];
        if (raw && /^\d+$/.test(raw)) {
          const n = parseInt(raw, 10);
          if ((r.min !== undefined && n < r.min) || (r.max !== undefined && n > r.max)) issues.push(sev('rule-range', text(`Значение ${n} вне диапазона ${r.min ?? ''}…${r.max ?? ''}`), r.segment, { rule: r.id, value: raw }));
        }
        break;
      }
      case 'pattern': {
        const target = r.segment ? values[r.segment] : tag;
        if (target) {
          let m = false;
          try { m = new RegExp(r.regex).test(target); } catch { m = false; }
          if (r.negate ? m : !m) issues.push(sev('rule-pattern', text('Значение не проходит дополнительное правило'), r.segment, { rule: r.id, value: target }));
        }
        break;
      }
      case 'maxLength':
        if (tag.length > r.value) issues.push(sev('rule-maxlength', text(`Тег длиннее ${r.value} знаков`), undefined, { rule: r.id }));
        break;
    }
  }
}

/** Собрать тег и проверить его */
export function composeTag(scheme: SchemeDef, dicts: DictMap, ctx: ComposeContext = {}): ComposeResult {
  const issues: Issue[] = [];
  const { values: raw, derived, fromParent, active } = resolveValues(scheme, ctx);
  const values: Record<string, string> = { ...raw };
  const parts: Part[] = [];
  const needsCounters: Array<{ key: string }> = [];
  let complete = true;
  let emitted = 0;
  if (scheme.parent?.required && !ctx.parentTag) issues.push(err('parent-missing', 'Для этого типа объекта нужен родитель', undefined, { hint: 'Выберите объект, в который входит позиция' }));

  for (const seg of scheme.segments) {
    if (!active.has(seg.key)) continue;
    const text = normalizeValue(scheme, seg, raw[seg.key] ?? '', dicts, ctx.date, issues);
    values[seg.key] = text;
    if (!text) {
      if (seg.optional) continue;
      complete = false;
      if (seg.kind === 'seq') needsCounters.push({ key: seg.key });
      else if (seg.kind === 'derived') issues.push(err('missing-attr', `Не из чего вычислить «${seg.label}»: нет значения «${seg.source}»`, seg.key));
      else if (seg.kind === 'parent') issues.push(err('parent-missing', `Не задан родитель для «${seg.label}»`, seg.key));
      else issues.push(err('missing-required', `Не заполнен сегмент «${seg.label}»`, seg.key));
      parts.push({ key: seg.key, text: '', kind: seg.kind, source: 'input', sep: emitted ? sepOf(scheme, seg) : '', missing: true });
      emitted++;
      continue;
    }
    if (seg.minLen !== undefined && text.length < seg.minLen) issues.push(err('segment-length', `«${seg.label}» короче ${seg.minLen} знаков`, seg.key, { value: text }));
    if (seg.maxLen !== undefined && text.length > seg.maxLen) issues.push(err('segment-length', `«${seg.label}» длиннее ${seg.maxLen} знаков`, seg.key, { value: text }));
    const source: Part['source'] = seg.kind === 'fixed' ? 'fixed' : fromParent.has(seg.key) ? 'parent' : derived.has(seg.key) ? 'derived' : seg.kind === 'seq' ? 'counter' : 'input';
    parts.push({ key: seg.key, text, kind: seg.kind, source, sep: emitted ? sepOf(scheme, seg) : '' });
    emitted++;
  }

  const join = (placeholder: boolean) => parts.map((p) => p.sep + (p.missing ? (placeholder ? `‹${p.key}›` : '') : p.text)).join('');
  const tag = complete ? join(false) : '';
  const preview = join(true);

  if (tag) {
    if (scheme.maxLength && tag.length > scheme.maxLength) issues.push(err('tag-too-long', `Тег ${tag.length} знаков, предел — ${scheme.maxLength}`, undefined, { value: tag }));
    if (scheme.charset) {
      let re: RegExp | null = null;
      try { re = new RegExp(`^${scheme.charset}$`); } catch { re = null; }
      if (re) {
        const bad = [...tag].map((ch, i) => ({ ch, i })).find(({ ch }) => !re!.test(ch));
        if (bad) issues.push(err('bad-charset', `Недопустимый символ «${bad.ch}» на позиции ${bad.i + 1}`, undefined, { value: bad.ch }));
      }
    }
    if (!tag.length) issues.push(err('empty-tag', 'Пустой тег'));
  }
  checkRules(scheme, values, active, tag || preview, issues);
  return { tag, preview, complete, ok: complete && !issues.some((i) => i.severity === 'error'), parts, values, issues, needsCounters };
}

// ── Разбор ─────────────────────────────────────────────────────────────────

interface Hit { len: number; value: string }

function hitsFor(seg: Segment, tag: string, p: number, dicts: DictMap): Hit[] {
  const rest = tag.length - p;
  if (rest <= 0) return [];
  const sub = (len: number) => tag.substr(p, len);
  switch (seg.kind) {
    case 'fixed':
      return sub(seg.literal.length).toUpperCase() === seg.literal.toUpperCase() ? [{ len: seg.literal.length, value: seg.literal }] : [];
    case 'dict': {
      const d = dicts[seg.dictionary];
      if (!d || !d.items.length) return anyText(sub, rest, seg.maxLen ?? 16, seg.minLen ?? 1, undefined);
      const lim = seg.limit ? new Set(seg.limit.map((c) => c.toUpperCase())) : null;
      const cands: Array<{ text: string; code: string }> = [];
      for (const it of d.items) {
        if (lim && !lim.has(it.code.toUpperCase())) continue;
        cands.push({ text: it.code, code: it.code });
        for (const a of it.aliases || []) cands.push({ text: a, code: it.code });
      }
      cands.sort((a, b) => b.text.length - a.text.length);
      const out: Hit[] = [];
      for (const c of cands) if (c.text.length <= rest && sub(c.text.length).toUpperCase() === c.text.toUpperCase() && !out.some((o) => o.len === c.text.length && o.value === c.code)) out.push({ len: c.text.length, value: c.code });
      return out;
    }
    case 'seq': {
      const lens = seg.pad === false ? Array.from({ length: seg.digits }, (_, i) => seg.digits - i) : [seg.digits];
      return lens.filter((l) => l <= rest && /^\d+$/.test(sub(l))).map((l) => ({ len: l, value: sub(l) }));
    }
    case 'text':
    case 'derived':
      return anyText(sub, rest, seg.maxLen ?? 24, seg.minLen ?? 1, seg.pattern);
    case 'parent':
      return Array.from({ length: rest }, (_, i) => rest - i).filter((l) => !/\s/.test(sub(l))).map((l) => ({ len: l, value: sub(l) }));
  }
}

function anyText(sub: (n: number) => string, rest: number, max: number, min: number, pattern: string | undefined): Hit[] {
  const out: Hit[] = [];
  for (let l = Math.min(rest, max); l >= Math.max(1, min); l--) {
    const s = sub(l);
    if (pattern ? testRegex(pattern, s, 'i') : /^[A-Za-z0-9]+$/.test(s)) out.push({ len: l, value: s });
  }
  return out;
}

const NODE_BUDGET = 60000;

/** Разобрать тег на сегменты. Возвращает все допустимые разбиения, лучшее — первое */
export function parseTag(scheme: SchemeDef, tagInput: string, dicts: DictMap = {}, opts: { date?: string; max?: number } = {}): ParseResult {
  const tag = String(tagInput ?? '').trim();
  if (!tag || /^[\s.\-/_]+$/.test(tag)) return { ok: false, ambiguous: false, candidates: [], issues: [err('empty-tag', 'Пустой тег')] };
  const max = opts.max ?? 8;
  const raw: Array<{ values: Record<string, string>; parts: Part[] }> = [];
  let nodes = 0;
  const idx = new Map(scheme.segments.map((s, i) => [s.key, i]));

  const walk = (i: number, pos: number, vals: Record<string, string>, parts: Part[]): void => {
    if (raw.length >= max || nodes++ > NODE_BUDGET) return;
    if (i === scheme.segments.length) {
      if (pos === tag.length) raw.push({ values: vals, parts });
      return;
    }
    const seg = scheme.segments[i];
    let state: 'yes' | 'no' | 'maybe' = 'yes';
    if (seg.when) {
      const ci = idx.get(seg.when.key);
      state = ci === undefined || ci >= i ? 'maybe' : evalCond(seg.when, vals) ? 'yes' : 'no';
    }
    const include = () => {
      const sep = parts.length ? sepOf(scheme, seg) : '';
      if (sep && tag.substr(pos, sep.length).toUpperCase() !== sep.toUpperCase()) return;
      const p0 = pos + sep.length;
      for (const h of hitsFor(seg, tag, p0, dicts)) {
        walk(i + 1, p0 + h.len, { ...vals, [seg.key]: h.value }, [...parts, { key: seg.key, text: h.value, kind: seg.kind, source: 'input', sep }]);
        if (raw.length >= max) return;
      }
    };
    if (state === 'no') { walk(i + 1, pos, vals, parts); return; }
    if (seg.optional || state === 'maybe') { include(); walk(i + 1, pos, vals, parts); return; }
    include();
  };
  walk(0, 0, {}, []);

  const candidates: Candidate[] = raw.map((c) => {
    const composed = composeTag(scheme, dicts, { values: c.values, date: opts.date, parentTag: c.values[scheme.segments.find((s) => s.kind === 'parent')?.key ?? ''] });
    const issues = composed.issues.filter((x) => x.code !== 'parent-missing' || !scheme.parent?.required);
    if (composed.tag && composed.tag !== tag) issues.push(warn('noncanonical', `Каноническая запись: ${composed.tag}`, undefined, { value: composed.tag }));
    return { values: composed.values, parts: c.parts, issues };
  });
  const errCount = (c: Candidate) => c.issues.filter((i) => i.severity === 'error').length;
  candidates.sort((a, b) => errCount(a) - errCount(b));
  if (!candidates.length) {
    return { ok: false, ambiguous: false, candidates, issues: [err('no-match', 'Тег не соответствует схеме: ни одно разбиение на сегменты не подошло', undefined, { value: tag })] };
  }
  const clean = candidates.filter((c) => errCount(c) === 0);
  return { ok: clean.length > 0, ambiguous: clean.length > 1 || (clean.length === 0 && candidates.length > 1), candidates, issues: candidates[0].issues };
}

const EXPLAIN: Record<string, { title: string; text: string; hint?: string }> = {
  'missing-required': { title: 'Не хватает значения', text: 'Обязательный сегмент не заполнен, тег собрать нельзя.' },
  'missing-attr': { title: 'Нечем вычислить сегмент', text: 'Сегмент вычисляется из атрибута объекта, а атрибута нет.', hint: 'Заполните атрибут или введите значение вручную через исключение.' },
  'dict-unknown': { title: 'Кода нет в справочнике', text: 'Значение не найдено среди кодов справочника этого сегмента.', hint: 'Проверьте написание или добавьте код в справочник.' },
  'dict-retired': { title: 'Код выведен из употребления', text: 'Этот код больше нельзя использовать, даже в старых позициях.', hint: 'Замените код на актуальный.' },
  'dict-deprecated': { title: 'Код устарел', text: 'Код пока допустим в существующих тегах, но в новых его использовать не следует.' },
  'dict-expired': { title: 'Код не действует', text: 'Дата проверки вне периода действия кода.' },
  'dict-alias': { title: 'Прежнее написание', text: 'Введено прежнее написание кода; в теге будет актуальный код.' },
  'dict-not-allowed': { title: 'Код не допускается здесь', text: 'Код есть в справочнике, но схема разрешает для этого сегмента только часть кодов.' },
  'seq-range': { title: 'Номер вне диапазона', text: 'Номер больше разрядности или вне заданных границ.', hint: 'Возьмите следующий свободный номер или расширьте диапазон в новой версии схемы.' },
  'seq-format': { title: 'Номер не число', text: 'Порядковый номер должен состоять только из цифр.' },
  'seq-step': { title: 'Номер не по шагу', text: 'Схема нумерует с шагом, а этот номер в него не попадает.' },
  'duplicate': { title: 'Тег уже занят', text: 'Другая позиция уже имеет такой тег (или его прежнее имя).', hint: 'Возьмите следующий свободный номер.' },
  'bad-charset': { title: 'Недопустимый символ', text: 'В теге есть символ вне разрешённого набора.' },
  'tag-too-long': { title: 'Тег слишком длинный', text: 'Длина тега больше предела схемы.' },
  'segment-length': { title: 'Неверная длина', text: 'Длина значения вне границ сегмента.' },
  'homoglyph': { title: 'Похожие буквы', text: 'Кириллическая буква выглядит как латинская, но это другой символ: поиск и сравнение разойдутся.' },
  'no-match': { title: 'Тег не разобран', text: 'Ни одно разбиение тега на сегменты не подошло этой схеме.', hint: 'Проверьте, что выбрана нужная схема.' },
  'parent-missing': { title: 'Нет родителя', text: 'Для этого типа объекта тег строится от тега родителя.' },
  'rule-allowed': { title: 'Недопустимое сочетание', text: 'Допустимые значения этого сегмента зависят от другого сегмента.' },
};

export function explain(i: Issue): { title: string; text: string; hint?: string } {
  const e = EXPLAIN[i.code];
  return e ? { ...e, hint: i.hint ?? e.hint } : { title: i.code, text: i.message, hint: i.hint };
}

export type { SeqSegment };
