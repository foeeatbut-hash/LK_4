/** «Маркировка»: обозначение собирается выбором по шагам или читается из готовой марки. */
import { useMemo } from 'react';
import { textOf, withDefaults, WIZARD_STEPS, type Family, type ParamDef, type ValveValues } from '../../../../catalog/model';
import { buildDesignation } from '../../../../catalog/designation';
import { checkConfig, optionsFor, settleDefaults, sizeLimits } from '../../../../catalog/rules';
import { cap, type Product, type ProductLibrary } from '../../../../catalog/products/library';

/** Что человек выбрал на странице изделия. Живёт, пока окно открыто */
export interface MarkState { familyId: string; values: Record<string, ValveValues>; round: Record<string, boolean | undefined>; code: string; free: string }
export const EMPTY_MARK: MarkState = { familyId: '', values: {}, round: {}, code: '', free: '' };
export const familyOf = (o: Product, m: MarkState): Family | undefined => o.families.find((f) => f.id === m.familyId) || o.families[0];

const NOT_SET = '~', SIZE = ['W', 'H', 'D'], NO_SIZE = /^Не задан размер/;

/** Параметры по шагам: у семейства с двумя формами видна только выбранная */
function useSteps(family: Family, values: ValveValues, chosen: boolean | undefined, path: string) {
  return useMemo(() => {
    const all = withDefaults(family, values), keys = family.params.map((p) => p.key);
    const twoShapes = !!family.shapes?.includes('rect') && !!family.shapes.includes('round') && keys.includes('D') && keys.includes('W');
    const round = twoShapes ? chosen ?? (all.D ? true : all.W ? false : /kr[uo]g/.test(path)) : false;
    const steps = WIZARD_STEPS.map((st) => ({ id: st.id, title: textOf(st.title), params: family.params.filter((p) => (p.size ? 'size' : p.step || 'options') === st.id && !(twoShapes && p.size && (p.size === 'D') !== round)) })).filter((s) => s.params.length);
    return { all, steps, twoShapes, round };
  }, [family, values, chosen, path]);
}

/** Возможные исполнения: параметр и допустимые значения */
export function variants(o: Product): { label: string; value: string }[] {
  const f = o.families[0];
  return f ? f.params.map((p) => ({ label: labelOf(p), value: p.kind === 'choice' ? optionsFor(f, p.key, {}).map((x) => optionText(x.value.code, textOf(x.value.label))).join('; ') : rangeText(f, p, {}, '–') || 'любое' })) : [];
}
const labelOf = (p: ParamDef) => cap(textOf(p.label)) + (p.size ? ', мм' : p.unit ? `, ${p.unit}` : '');
const optionText = (code: string, label: string) => (!code ? label || 'нет' : !label || label === code ? code : label.startsWith(`${code} `) ? label : `${code} — ${label}`);
function rangeText(f: Family, p: ParamDef, values: ValveValues, dash: string): string {
  const limit = p.size ? sizeLimits(f, values)[p.size] : undefined, min = limit?.min ?? p.min, max = limit?.max ?? p.max;
  return min !== undefined && max !== undefined ? `${min}${dash}${max}` : '';
}

export default function MarkBuilder({ library, product, mark, onChange }: { library: ProductLibrary; product: Product; mark: MarkState; onChange: (m: MarkState) => void }) {
  const family = familyOf(product, mark), free = mark.free;
  return <div className="cat-stack">
    {product.families.length > 1 && <div className="cat-choices" role="group" aria-label="Серия">{product.families.map((f) => <button key={f.id} type="button" className="cat-choice" aria-pressed={f === family} onClick={() => onChange({ ...mark, familyId: f.id })}>{f.code}</button>)}</div>}
    {family && !free && <Steps library={library} product={product} family={family} mark={mark} onChange={onChange} />}
    {(free || !family) && <label className="fx-field cat-free"><span className="fx-label">Полная марка</span><input className="fx-input cat-mark" placeholder={product.sample || product.brand} value={free} onChange={(e) => onChange({ ...mark, free: e.target.value })} />
      <span className="fx-hint cat-line">{free && family ? 'Записано как есть. Сотрите поле, чтобы собрать обозначение по шагам.' : ''}</span></label>}
  </div>;
}

function Steps({ library, product, family, mark, onChange }: { library: ProductLibrary; product: Product; family: Family; mark: MarkState; onChange: (m: MarkState) => void }) {
  const values = mark.values[family.id] || {}, { all, steps, twoShapes, round } = useSteps(family, values, mark.round[family.id], product.path);
  const designation = buildDesignation(family, values), problems = checkConfig(family, values), warnings = problems.filter((x) => !NO_SIZE.test(x.message));
  const missing = new Set(designation.missing.flatMap((m) => m.params)), wrong = new Set(warnings.filter((x) => x.level === 'error').map((x) => x.param));
  const started = Object.keys(values).length > 0, ready = !designation.missing.length && !problems.some((x) => x.level === 'error');
  const set = (next: ValveValues, shape = mark.round[family.id]) => onChange({ ...mark, values: { ...mark.values, [family.id]: next }, round: { ...mark.round, [family.id]: shape } });
  const put = (key: string, value: string | number) => {
    const next = { ...values };
    if (value === NOT_SET || (value === '' && SIZE.includes(key))) delete next[key]; else (next as Record<string, unknown>)[key] = value;
    set(settleDefaults(family, next));
  };
  const reshape = (r: boolean) => { const next = { ...values }; for (const k of SIZE) delete next[k]; set(next, r); };
  const code = mark.code.trim(), parsed = code ? library.parse(product.families, code) : null;
  const typeCode = (text: string) => {
    const hit = text.trim() ? library.parse(product.families, text.trim()) : null;
    onChange(hit ? { ...mark, code: text, familyId: hit.familyId, values: { ...mark.values, [hit.familyId]: hit.values } } : { ...mark, code: text });
  };
  const state = wrong.size ? ['bad', 'Так нельзя'] : ready ? ['ok', 'Готово'] : started ? ['warn', `Осталось выбрать: ${missing.size}`] : ['', ''];

  return <>
    <div className="cat-mark-head">
      <div><div className="cat-mark-title"><span>Обозначение</span><span data-state={state[0]}>{state[1]}</span></div><div className="cat-mark cat-designation">{segments(family, designation).map((s, i) => <span key={i} title={s.label} data-kind={s.kind}>{s.text}</span>)}</div></div>
      <label className="fx-field"><span className="fx-label">Готовая марка, если есть</span><input className="fx-input cat-mark" placeholder="Вставьте целиком, выбор заполнится сам" value={mark.code} onChange={(e) => typeCode(e.target.value)} />
        <span className="fx-hint cat-line">{!code ? '' : parsed ? 'Разобрано, выбор ниже заполнен' : 'Не разобрано: марка не подходит к этому изделию'}</span></label>
    </div>
    <div className="cat-warnings" role="status">{warnings.map((w, i) => <p key={i} data-level={w.level}>{w.message}{w.source ? ` (каталог, ${w.source})` : ''}</p>)}</div>
    <div className="cat-steps">{steps.map((s) => <fieldset key={s.id}><legend>{s.title}</legend>
      {s.id === 'size' && twoShapes && <div className="cat-choices" role="group" aria-label="Форма">{[false, true].map((r) => <button key={String(r)} type="button" className="cat-choice" aria-pressed={round === r} onClick={() => reshape(r)}>{r ? 'Круглый' : 'Прямоугольный'}</button>)}</div>}
      {s.params.map((p) => {
        const value = all[p.key], empty = value === undefined || value === null || (!!p.size && !value), look = wrong.has(p.key) ? 'bad' : missing.has(p.key) && started ? 'warn' : undefined;
        return <label key={p.key} className="cat-param"><span>{labelOf(p)}</span>
          {p.kind === 'choice' ? <select className="fx-input" data-look={look} value={empty ? NOT_SET : String(value)} onChange={(e) => put(p.key, e.target.value)}><option value={NOT_SET}>Выберите</option>
            {optionsFor(family, p.key, values).map((x) => <option key={x.value.code} value={x.value.code} disabled={!x.allowed}>{optionText(x.value.code, textOf(x.value.label))}{x.allowed ? '' : ' (нельзя)'}</option>)}</select>
            : <input className="fx-input" data-look={look} inputMode="numeric" placeholder={rangeText(family, p, values, ' … ')} value={empty ? '' : String(value)} onChange={(e) => { const n = e.target.value.replace(/\D/g, ''); put(p.key, n === '' ? '' : +n); }} />}</label>;
      })}</fieldset>)}</div>
  </>;
}

/** Обозначение по кускам: на каждом подсказка, что он значит; невыбранное видно знаком вопроса */
function segments(family: Family, d: ReturnType<typeof buildDesignation>): { text: string; label: string; kind: 'plain' | 'known' | 'open' }[] {
  const out: ReturnType<typeof segments> = [];
  let at = 0;
  for (const s of d.spans) {
    if (s.from > at) out.push({ text: d.text.slice(at, s.from), label: '', kind: 'plain' });
    const text = d.text.slice(s.from, s.to);
    out.push({ text, label: textOf(family.positions.find((x) => x.key === s.position)?.label), kind: text === '?' ? 'open' : 'known' });
    at = s.to;
  }
  return out;
}
