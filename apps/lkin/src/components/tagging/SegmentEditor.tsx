/**
 * Редактор одного сегмента схемы: общие поля и поля вида (постоянный текст,
 * справочник, номер, свободный текст, вычисляемый, родитель).
 */
import React from 'react';
import { Trash2 } from 'lucide-react';
import { Btn, Input, Select, Switch } from '../ui';
import type { Cond, DictMap, Segment, SegmentKind, SeqSegment } from '../../tagging/engine';

const KINDS: Array<{ value: SegmentKind; label: string }> = [
  { value: 'dict', label: 'Код из справочника' }, { value: 'seq', label: 'Порядковый номер' }, { value: 'text', label: 'Свободный текст' },
  { value: 'fixed', label: 'Постоянный текст' }, { value: 'derived', label: 'Вычисляемый' }, { value: 'parent', label: 'Тег родителя' },
];

const SEPS = [
  { value: 'default', label: 'Как в схеме' }, { value: 'none', label: 'Без разделителя' }, { value: '-', label: 'Дефис «-»' }, { value: '.', label: 'Точка «.»' },
  { value: '/', label: 'Косая «/»' }, { value: '_', label: 'Подчёркивание «_»' }, { value: ':', label: 'Двоеточие «:»' }, { value: 'custom', label: 'Другой…' },
];

const sepChoice = (sep: string | undefined): string => (sep === undefined ? 'default' : sep === '' ? 'none' : ['-', '.', '/', '_', ':'].includes(sep) ? sep : 'custom');

function Row({ label, children, hint }: { label: string; children: React.ReactNode; hint?: string }) {
  return (
    <div className="tg-row">
      <label>{label}</label>
      <div className="min-w-0">{children}{hint && <div className="fx-hint mt-1">{hint}</div>}</div>
    </div>
  );
}

const mapToText = (m: Record<string, string> | undefined) => Object.entries(m || {}).map(([k, v]) => `${k}=${v}`).join('\n');
const textToMap = (t: string): Record<string, string> => Object.fromEntries(t.split('\n').map((l) => l.split('=')).filter((p) => p[0]?.trim() && p.length > 1).map((p) => [p[0].trim(), p.slice(1).join('=').trim()]));
const textToNumMap = (t: string): Record<string, number> => Object.fromEntries(Object.entries(textToMap(t)).filter(([, v]) => /^\d+$/.test(v)).map(([k, v]) => [k, Number(v)]));

function condMode(c: Cond): string { return c.equals !== undefined ? 'equals' : c.in ? 'in' : c.notIn ? 'notIn' : c.filled ? 'filled' : c.empty ? 'empty' : 'equals'; }

export function SegmentEditor({ seg, all, dicts, readOnly, onChange, onRemove, error }: {
  seg: Segment; all: Segment[]; dicts: DictMap; readOnly?: boolean; onChange: (s: Segment) => void; onRemove: () => void; error?: string;
}) {
  const set = (patch: Record<string, unknown>) => onChange({ ...(seg as unknown as Record<string, unknown>), ...patch } as unknown as Segment);
  const others = all.filter((s) => s.key !== seg.key);
  const dis = !!readOnly;
  const changeKind = (kind: SegmentKind) => {
    const common = { key: seg.key, label: seg.label, kind, optional: seg.optional, sep: seg.sep, when: seg.when, hint: seg.hint };
    const init: Record<SegmentKind, Record<string, unknown>> = {
      fixed: { literal: '' }, dict: { dictionary: Object.keys(dicts)[0] || '' }, seq: { digits: 2, pad: true, start: 1, min: 1 },
      text: { pattern: '[A-Z0-9]+' }, derived: { from: 'attr', source: '', transform: 'copy' }, parent: {},
    };
    onChange({ ...common, ...init[kind] } as unknown as Segment);
  };
  const cond = seg.when;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <div className="tg-h flex-1 !mb-0">Сегмент «{seg.label || seg.key}»</div>
        {!dis && <Btn tone="danger" size="sm" onClick={onRemove}><Trash2 size={14} />Убрать</Btn>}
      </div>
      {error && <div className="tg-issue" data-sev="error">{error}</div>}
      <Row label="Вид">
        <Select disabled={dis} value={seg.kind} onChange={(v) => changeKind(v as SegmentKind)} options={KINDS} />
      </Row>
      <Row label="Подпись"><Input disabled={dis} value={seg.label} onChange={(e) => set({ label: e.target.value })} /></Row>
      <Row label="Ключ" hint="Имя атрибута: латиница, цифры, «_»">
        <Input disabled={dis} className="tg-mono" value={seg.key} onChange={(e) => set({ key: e.target.value.replace(/[^A-Za-z0-9_]/g, '') })} />
      </Row>

      {seg.kind === 'fixed' && <Row label="Текст"><Input disabled={dis} className="tg-mono" value={seg.literal} onChange={(e) => set({ literal: e.target.value })} /></Row>}

      {seg.kind === 'dict' && (
        <>
          <Row label="Справочник">
            <Select disabled={dis} value={seg.dictionary} onChange={(v) => set({ dictionary: v })}
              options={[{ value: '', label: 'Выберите…' }, ...Object.values(dicts).map((d) => ({ value: d.code, label: `${d.name} · ${d.items.length}` }))]} />
          </Row>
          <Row label="Допустимые коды" hint="Пусто — все коды справочника. Через запятую.">
            <Input disabled={dis} className="tg-mono" value={(seg.limit || []).join(', ')} onChange={(e) => set({ limit: e.target.value.split(/[,\s]+/).filter(Boolean).length ? e.target.value.split(/[,\s]+/).filter(Boolean) : undefined })} />
          </Row>
          <Row label="Устаревшие коды"><Switch disabled={dis} checked={!!seg.allowDeprecated} onChange={(v) => set({ allowDeprecated: v })} label="Разрешить устаревшие коды без предупреждения" /></Row>
        </>
      )}

      {seg.kind === 'seq' && (
        <>
          <Row label="Разрядность"><Input disabled={dis} type="number" min={1} max={12} value={seg.digits} onChange={(e) => set({ digits: Number(e.target.value) })} /></Row>
          <Row label="Нули слева"><Switch disabled={dis} checked={seg.pad !== false} onChange={(v) => set({ pad: v })} label="Дополнять номер нулями до разрядности" /></Row>
          <Row label="Начало и шаг">
            <div className="flex gap-2">
              <Input disabled={dis} type="number" value={seg.start ?? 1} onChange={(e) => set({ start: Number(e.target.value) })} aria-label="Начало" />
              <Input disabled={dis} type="number" min={1} value={seg.step ?? 1} onChange={(e) => set({ step: Number(e.target.value) })} aria-label="Шаг" />
            </div>
          </Row>
          <Row label="Пределы">
            <div className="flex gap-2">
              <Input disabled={dis} type="number" placeholder="минимум" value={seg.min ?? ''} onChange={(e) => set({ min: e.target.value === '' ? undefined : Number(e.target.value) })} />
              <Input disabled={dis} type="number" placeholder="максимум" value={seg.max ?? ''} onChange={(e) => set({ max: e.target.value === '' ? undefined : Number(e.target.value) })} />
            </div>
          </Row>
          <Row label="Счёт по областям" hint="Номера идут отдельно для каждого сочетания выбранных сегментов">
            <div className="flex flex-wrap gap-x-3 gap-y-1">
              {others.map((o) => {
                const on = !!(seg as SeqSegment).scopeBy?.includes(o.key);
                return (
                  <label key={o.key} className="inline-flex items-center gap-1 text-xs">
                    <input type="checkbox" disabled={dis} checked={on} onChange={() => { const cur = (seg as SeqSegment).scopeBy || []; const next = on ? cur.filter((k) => k !== o.key) : [...cur, o.key]; set({ scopeBy: next.length ? next : undefined }); }} />
                    <span className="tg-mono">{o.key}</span>
                  </label>
                );
              })}
              {!others.length && <span className="tg-muted text-xs">Других сегментов нет</span>}
            </div>
          </Row>
          <Row label="Начало по значению" hint="Например, на действующем производстве код C начинается с 2000: строки «C=2000»">
            <div className="flex flex-col gap-1">
              <Select disabled={dis} value={seg.startBy?.key || ''} onChange={(v) => set({ startBy: v ? { key: v, map: seg.startBy?.map || {} } : undefined })} options={[{ value: '', label: 'Не задано' }, ...others.map((o) => ({ value: o.key, label: o.label }))]} />
              {seg.startBy && <textarea disabled={dis} className="fx-input tg-mono" rows={3} value={Object.entries(seg.startBy.map).map(([k, v]) => `${k}=${v}`).join('\n')} onChange={(e) => set({ startBy: { key: seg.startBy!.key, map: textToNumMap(e.target.value) } })} />}
            </div>
          </Row>
        </>
      )}

      {seg.kind === 'text' && (
        <Row label="Шаблон" hint="Регулярное выражение, которому должно соответствовать всё значение">
          <Input disabled={dis} className="tg-mono" value={seg.pattern || ''} onChange={(e) => set({ pattern: e.target.value })} />
        </Row>
      )}

      {seg.kind === 'derived' && (
        <>
          <Row label="Источник">
            <div className="flex gap-2">
              <Select disabled={dis} className="!w-40" value={seg.from} onChange={(v) => set({ from: v })} options={[{ value: 'attr', label: 'Атрибут объекта' }, { value: 'segment', label: 'Другой сегмент' }, { value: 'parent', label: 'Родитель' }]} />
              {seg.from === 'segment'
                ? <Select disabled={dis} value={seg.source} onChange={(v) => set({ source: v })} options={[{ value: '', label: 'Выберите…' }, ...others.map((o) => ({ value: o.key, label: o.label }))]} />
                : <Input disabled={dis} className="tg-mono" placeholder={seg.from === 'parent' ? 'tag или ключ сегмента' : 'имя атрибута'} value={seg.source} onChange={(e) => set({ source: e.target.value })} />}
            </div>
          </Row>
          <Row label="Преобразование">
            <Select disabled={dis} value={seg.transform || (seg.map ? 'map' : 'copy')} onChange={(v) => set({ transform: v })}
              options={[{ value: 'copy', label: 'Как есть' }, { value: 'upper', label: 'В верхний регистр' }, { value: 'lower', label: 'В нижний регистр' }, { value: 'pad', label: 'Дополнить слева (длина, знак)' }, { value: 'substr', label: 'Часть строки (с, длина)' }, { value: 'first', label: 'Первые N знаков' }, { value: 'digits', label: 'Только цифры' }, { value: 'map', label: 'По таблице' }]} />
          </Row>
          {['pad', 'substr', 'first'].includes(seg.transform || '') && <Row label="Параметры"><Input disabled={dis} className="tg-mono" placeholder="3, 0" value={(seg.args || []).join(', ')} onChange={(e) => set({ args: e.target.value.split(',').map((x) => x.trim()).filter(Boolean).map((x) => (/^\d+$/.test(x) ? Number(x) : x)) })} /></Row>}
          {(seg.transform === 'map' || seg.map) && <Row label="Таблица" hint="Строки «исходное=результат»"><textarea disabled={dis} className="fx-input tg-mono" rows={4} value={mapToText(seg.map)} onChange={(e) => set({ map: textToMap(e.target.value) })} /></Row>}
        </>
      )}

      {seg.kind === 'parent' && <Row label="Часть" hint="tag — тег родителя целиком, иначе ключ его сегмента"><Input disabled={dis} className="tg-mono" value={seg.part || 'tag'} onChange={(e) => set({ part: e.target.value || undefined })} /></Row>}

      <Row label="Необязательный"><Switch disabled={dis} checked={!!seg.optional} onChange={(v) => set({ optional: v || undefined })} label="Сегмент можно не заполнять" /></Row>
      <Row label="Разделитель перед">
        <div className="flex gap-2">
          <Select disabled={dis} value={sepChoice(seg.sep)} onChange={(v) => set({ sep: v === 'default' ? undefined : v === 'none' ? '' : v === 'custom' ? '~' : v })} options={SEPS} />
          {sepChoice(seg.sep) === 'custom' && <Input disabled={dis} className="tg-mono !w-20" value={seg.sep} onChange={(e) => set({ sep: e.target.value })} />}
        </div>
      </Row>
      <Row label="Регистр">
        <Select disabled={dis} value={seg.case || ''} onChange={(v) => set({ case: v || undefined })} options={[{ value: '', label: 'Как в схеме' }, { value: 'upper', label: 'Верхний' }, { value: 'lower', label: 'Нижний' }, { value: 'keep', label: 'Как введено' }]} />
      </Row>
      <Row label="Длина">
        <div className="flex gap-2">
          <Input disabled={dis} type="number" min={0} placeholder="от" value={seg.minLen ?? ''} onChange={(e) => set({ minLen: e.target.value === '' ? undefined : Number(e.target.value) })} />
          <Input disabled={dis} type="number" min={0} placeholder="до" value={seg.maxLen ?? ''} onChange={(e) => set({ maxLen: e.target.value === '' ? undefined : Number(e.target.value) })} />
        </div>
      </Row>
      <Row label="Входит, только если" hint="Условный сегмент: развилка по значению другого сегмента">
        <div className="flex flex-col gap-1">
          <div className="flex gap-2">
            <Select disabled={dis} value={cond?.key || ''} onChange={(v) => set({ when: v ? { key: v, equals: '' } : undefined })} options={[{ value: '', label: 'Всегда' }, ...others.map((o) => ({ value: o.key, label: o.label }))]} />
            {cond && <Select disabled={dis} className="!w-36" value={condMode(cond)} onChange={(m) => set({ when: { key: cond.key, ...(m === 'equals' ? { equals: '' } : m === 'in' ? { in: [] } : m === 'notIn' ? { notIn: [] } : m === 'filled' ? { filled: true } : { empty: true }) } })} options={[{ value: 'equals', label: 'равен' }, { value: 'in', label: 'из списка' }, { value: 'notIn', label: 'не из списка' }, { value: 'filled', label: 'заполнен' }, { value: 'empty', label: 'пуст' }]} />}
          </div>
          {cond && ['equals', 'in', 'notIn'].includes(condMode(cond)) && (
            <Input disabled={dis} className="tg-mono" placeholder="значение или значения через запятую"
              value={cond.equals ?? (cond.in || cond.notIn || []).join(', ')}
              onChange={(e) => { const m = condMode(cond); const list = e.target.value.split(',').map((x) => x.trim()).filter(Boolean); set({ when: { key: cond.key, ...(m === 'equals' ? { equals: e.target.value } : m === 'in' ? { in: list } : { notIn: list }) } }); }} />
          )}
        </div>
      </Row>
      <Row label="Подсказка"><Input disabled={dis} value={seg.hint || ''} onChange={(e) => set({ hint: e.target.value || undefined })} /></Row>
    </div>
  );
}
