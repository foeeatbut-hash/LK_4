/**
 * Правила схемы и её общие параметры: разделитель, регистр, длина, набор символов,
 * уникальность, политика номеров; список правил проверки.
 */
import React from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { Btn, IconBtn, Input, Select, Switch } from '../ui';
import type { Rule, SchemeDef } from '../../tagging/engine';

const RULE_KINDS: Array<{ value: Rule['kind']; label: string }> = [
  { value: 'required', label: 'Обязательность по условию' }, { value: 'allowed', label: 'Зависимость значений' }, { value: 'forbid', label: 'Запрещённое сочетание' },
  { value: 'range', label: 'Диапазон номера' }, { value: 'pattern', label: 'Дополнительный шаблон' }, { value: 'maxLength', label: 'Предел длины тега' },
];

function Row({ label, children, hint }: { label: string; children: React.ReactNode; hint?: string }) {
  return <div className="tg-row"><label>{label}</label><div className="min-w-0">{children}{hint && <div className="fx-hint mt-1">{hint}</div>}</div></div>;
}

const listText = (m: Record<string, string[]>) => Object.entries(m).map(([k, v]) => `${k}=${v.join(',')}`).join('\n');
const parseList = (t: string): Record<string, string[]> => Object.fromEntries(t.split('\n').map((l) => l.split('=')).filter((p) => p[0]?.trim() && p.length > 1).map((p) => [p[0].trim(), p.slice(1).join('=').split(',').map((x) => x.trim()).filter(Boolean)]));

export function SchemeSettings({ def, readOnly, onChange }: { def: SchemeDef; readOnly?: boolean; onChange: (d: SchemeDef) => void }) {
  const dis = !!readOnly;
  const set = (patch: Partial<SchemeDef>) => onChange({ ...def, ...patch });
  return (
    <div className="flex flex-col gap-2 max-w-[560px]">
      <Row label="Тип объекта"><Input disabled={dis} value={def.objectType} onChange={(e) => set({ objectType: e.target.value })} /></Row>
      <Row label="Название"><Input disabled={dis} value={def.label} onChange={(e) => set({ label: e.target.value })} /></Row>
      <Row label="Описание"><Input disabled={dis} value={def.description || ''} onChange={(e) => set({ description: e.target.value || undefined })} /></Row>
      <Row label="Разделитель"><Input disabled={dis} className="tg-mono !w-20" value={def.separator} onChange={(e) => set({ separator: e.target.value })} /></Row>
      <Row label="Регистр"><Select disabled={dis} value={def.case} onChange={(v) => set({ case: v as SchemeDef['case'] })} options={[{ value: 'upper', label: 'Верхний' }, { value: 'lower', label: 'Нижний' }, { value: 'keep', label: 'Как введено' }]} /></Row>
      <Row label="Длина тега" hint="Пусто — без предела"><Input disabled={dis} type="number" min={1} className="!w-28" value={def.maxLength ?? ''} onChange={(e) => set({ maxLength: e.target.value === '' ? undefined : Number(e.target.value) })} /></Row>
      <Row label="Набор символов" hint="Регулярное выражение одного символа, например [A-Z0-9./-]"><Input disabled={dis} className="tg-mono" value={def.charset || ''} onChange={(e) => set({ charset: e.target.value || undefined })} /></Row>
      <div className="tg-h mt-3">Уникальность</div>
      <Row label="Область"><Select disabled={dis} value={def.uniqueness.scope} onChange={(v) => set({ uniqueness: { ...def.uniqueness, scope: v as SchemeDef['uniqueness']['scope'] } })} options={[{ value: 'project', label: 'Во всём проекте' }, { value: 'objectType', label: 'В пределах типа объекта' }, { value: 'scheme', label: 'В пределах схемы' }]} /></Row>
      <Row label="Различать регистр"><Switch disabled={dis} checked={def.uniqueness.caseSensitive} onChange={(v) => set({ uniqueness: { ...def.uniqueness, caseSensitive: v } })} label="Различать регистр при проверке уникальности" /></Row>
      <Row label="Без разделителей"><Switch disabled={dis} checked={!!def.uniqueness.ignoreSeparators} onChange={(v) => set({ uniqueness: { ...def.uniqueness, ignoreSeparators: v } })} label="Считать «A-1» и «A.1» одинаковыми" /></Row>
      <div className="tg-h mt-3">Номера</div>
      <Row label="Пропуски"><Select disabled={dis} value={def.counters.gaps} onChange={(v) => set({ counters: { ...def.counters, gaps: v as SchemeDef['counters']['gaps'] } })} options={[{ value: 'allow', label: 'Допускаются (максимум + шаг)' }, { value: 'fill', label: 'Занимать наименьший свободный' }, { value: 'forbid', label: 'Запрещены' }]} /></Row>
      <Row label="Номера удалённых"><Select disabled={dis} value={def.counters.reuse.startsWith('afterDays') ? 'afterDays' : def.counters.reuse} onChange={(v) => set({ counters: { ...def.counters, reuse: v === 'afterDays' ? 'afterDays:30' : v } })} options={[{ value: 'never', label: 'Не использовать повторно' }, { value: 'afterDays', label: 'Через срок' }, { value: 'always', label: 'Сразу свободны' }]} /></Row>
      {def.counters.reuse.startsWith('afterDays') && <Row label="Срок, дней"><Input disabled={dis} type="number" min={1} className="!w-28" value={def.counters.reuse.split(':')[1]} onChange={(e) => set({ counters: { ...def.counters, reuse: `afterDays:${Math.max(1, Number(e.target.value) || 1)}` } })} /></Row>}
      <div className="tg-h mt-3">Родитель</div>
      <Row label="Тег строится от родителя"><Switch disabled={dis} checked={!!def.parent} onChange={(v) => set({ parent: v ? { required: true } : undefined })} label="У позиции этого типа есть родитель" /></Row>
      {def.parent && <Row label="Родитель обязателен"><Switch disabled={dis} checked={def.parent.required} onChange={(v) => set({ parent: { ...def.parent!, required: v } })} label="Без родителя позицию завести нельзя" /></Row>}
    </div>
  );
}

export function RulesEditor({ def, readOnly, onChange }: { def: SchemeDef; readOnly?: boolean; onChange: (d: SchemeDef) => void }) {
  const dis = !!readOnly;
  const keys = def.segments.map((s) => ({ value: s.key, label: `${s.label} (${s.key})` }));
  const upd = (i: number, r: Rule) => onChange({ ...def, rules: def.rules.map((x, j) => (j === i ? r : x)) });
  const add = (kind: Rule['kind']) => {
    const id = `${kind}-${def.rules.length + 1}`;
    const first = def.segments[0]?.key || '';
    const base: Record<Rule['kind'], Rule> = {
      required: { id, kind: 'required', segment: first }, allowed: { id, kind: 'allowed', segment: first, whenKey: def.segments[1]?.key || first, map: {} },
      forbid: { id, kind: 'forbid', all: {} }, range: { id, kind: 'range', segment: first, min: 1 }, pattern: { id, kind: 'pattern', regex: '' }, maxLength: { id, kind: 'maxLength', value: 20 },
    };
    onChange({ ...def, rules: [...def.rules, base[kind]] });
  };
  return (
    <div className="flex flex-col gap-3 max-w-[640px]">
      {!def.rules.length && <div className="tg-muted">Правил нет: тег проверяется по сегментам, справочникам, длине и набору символов.</div>}
      {def.rules.map((r, i) => (
        <div key={i} className="border-b border-[var(--flux-line)] pb-3 flex flex-col gap-2">
          <div className="flex items-center gap-2">
            <span className="tg-mono tg-muted">{r.id}</span>
            <span className="flex-1">{RULE_KINDS.find((k) => k.value === r.kind)?.label}</span>
            <Select disabled={dis} className="!w-36" value={r.severity || 'error'} onChange={(v) => upd(i, { ...r, severity: v as 'error' | 'warning' })} options={[{ value: 'error', label: 'Ошибка' }, { value: 'warning', label: 'Предупреждение' }]} />
            {!dis && <IconBtn label="Убрать правило" onClick={() => onChange({ ...def, rules: def.rules.filter((_, j) => j !== i) })}><Trash2 size={14} /></IconBtn>}
          </div>
          {(r.kind === 'required' || r.kind === 'allowed' || r.kind === 'range') && <Row label="Сегмент"><Select disabled={dis} value={r.segment} onChange={(v) => upd(i, { ...r, segment: v })} options={keys} /></Row>}
          {r.kind === 'allowed' && (
            <>
              <Row label="Зависит от"><Select disabled={dis} value={r.whenKey} onChange={(v) => upd(i, { ...r, whenKey: v })} options={keys} /></Row>
              <Row label="Допустимо" hint="Строки «значение зависимого=допустимые через запятую»"><textarea disabled={dis} className="fx-input tg-mono" rows={3} value={listText(r.map)} onChange={(e) => upd(i, { ...r, map: parseList(e.target.value) })} /></Row>
            </>
          )}
          {r.kind === 'forbid' && <Row label="Сочетание" hint="Строки «ключ=значения»: запрещено, когда все совпали"><textarea disabled={dis} className="fx-input tg-mono" rows={3} value={listText(r.all)} onChange={(e) => upd(i, { ...r, all: parseList(e.target.value) })} /></Row>}
          {r.kind === 'range' && <Row label="Границы"><div className="flex gap-2"><Input disabled={dis} type="number" placeholder="от" value={r.min ?? ''} onChange={(e) => upd(i, { ...r, min: e.target.value === '' ? undefined : Number(e.target.value) })} /><Input disabled={dis} type="number" placeholder="до" value={r.max ?? ''} onChange={(e) => upd(i, { ...r, max: e.target.value === '' ? undefined : Number(e.target.value) })} /></div></Row>}
          {r.kind === 'pattern' && (
            <>
              <Row label="Сегмент"><Select disabled={dis} value={r.segment || ''} onChange={(v) => upd(i, { ...r, segment: v || undefined })} options={[{ value: '', label: 'Весь тег' }, ...keys]} /></Row>
              <Row label="Выражение"><Input disabled={dis} className="tg-mono" value={r.regex} onChange={(e) => upd(i, { ...r, regex: e.target.value })} /></Row>
              <Row label="Запретить совпадение"><Switch disabled={dis} checked={!!r.negate} onChange={(v) => upd(i, { ...r, negate: v })} label="Ошибка, если выражение совпало" /></Row>
            </>
          )}
          {r.kind === 'maxLength' && <Row label="Предел"><Input disabled={dis} type="number" min={1} className="!w-28" value={r.value} onChange={(e) => upd(i, { ...r, value: Number(e.target.value) })} /></Row>}
          <Row label="Текст ошибки"><Input disabled={dis} value={r.message || ''} placeholder="стандартный" onChange={(e) => upd(i, { ...r, message: e.target.value || undefined })} /></Row>
        </div>
      ))}
      {!dis && (
        <div className="flex flex-wrap gap-2">
          {RULE_KINDS.map((k) => <Btn key={k.value} size="sm" onClick={() => add(k.value)}><Plus size={14} />{k.label}</Btn>)}
        </div>
      )}
    </div>
  );
}
