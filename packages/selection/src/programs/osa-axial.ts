import type {
  CatalogSnapshot, InputField, KeyValue, OsaCurve, OsaSizePoles, ProgramDescriptor, ProgramInput, SelectResult, Variant, Warning,
} from '../types';
import { num, pageRef, round, str, validateInput } from '../util';

export const OSA_VERSION = '1.0.0';

const EXEC = ['Н', 'К', 'В', 'ВС', 'ВК', 'ВСК'];

const fields: InputField[] = [
  { key: 'airflowM3h', label: 'Расход воздуха', type: 'number', unit: 'м³/ч', min: 100, max: 150_000, required: true },
  { key: 'pressurePa', label: 'Полное давление вентилятора', type: 'number', unit: 'Па', min: 1, max: 2_000, required: true },
  {
    key: 'series', label: 'Серия', type: 'choice', default: '300',
    options: [{ value: '300', label: 'ОСА 300 (алюминиевые лопатки)' }, { value: '301', label: 'ОСА 301 (пластиковые лопатки)' }],
  },
  {
    key: 'execution', label: 'Исполнение', type: 'choice', default: 'Н',
    options: EXEC.map((e) => ({ value: e, label: e })),
    hint: 'В, ВС, ВК, ВСК — только для ОСА 300; такие позиции идут инженеру.',
  },
  {
    key: 'bodyType', label: 'Тип корпуса', type: 'choice', default: '01',
    options: [{ value: '01', label: '01 — закрывает двигатель' }, { value: '02', label: '02 — короткий' }],
  },
  {
    key: 'climate', label: 'Климатическое исполнение', type: 'choice', default: 'У1',
    options: [{ value: 'У1', label: 'У1' }, { value: 'У2', label: 'У2' }, { value: 'УХЛ1', label: 'УХЛ1 (только ОСА 300)' }],
  },
];

export const OSA_DESCRIPTOR: ProgramDescriptor = {
  id: 'osa-axial',
  title: 'Осевые вентиляторы ОСА 300/301',
  version: OSA_VERSION,
  equipmentClass: 'fan',
  catalogTitle: 'ВЕЗА ОСА 300/301',
  fields,
};

interface Candidate {
  size: OsaSizePoles;
  curve: OsaCurve;
  k: number;
  qOp: number;
  pOp: number;
  qMaxK: number;
  pAtReq: number;
  eta: number;
  etaReq: number;
  shaftKw: number;
  margin: number;
}

// Кривая k из K: чем больше номер, тем больше угол лопаток и мощность двигателя в
// таблице каталога. Масштаб области по углу — линейный от 50 % до 100 % (оценка).
// Осевая характеристика держит давление почти до половины свободного расхода и потом
// падает круто, поэтому степень выше квадратичной (оценка по виду кривых каталога).
const CURVE_POWER = 4;

const angleFactor = (k: number, count: number) => (count <= 1 ? 1 : 0.5 + (0.5 * (k - 1)) / (count - 1));

export function selectOsa(input: ProgramInput, catalog: CatalogSnapshot): SelectResult {
  const edition = catalog.editions['osa-axial'];
  const base = { programId: 'osa-axial' as const, programVersion: OSA_VERSION, catalogEdition: edition };
  const warnings: Warning[] = validateInput(fields, input);
  if (warnings.length) return { ...base, variants: [], warnings, estimated: false };

  const q = num(input, 'airflowM3h')!;
  const p = num(input, 'pressurePa')!;
  const series = str(input, 'series') ?? '300';
  const execution = str(input, 'execution') ?? 'Н';
  const body = str(input, 'bodyType') ?? '01';
  let climate = str(input, 'climate') ?? 'У1';
  const isEx = execution.startsWith('В');

  if (series === '301' && isEx) {
    return { ...base, variants: [], estimated: false, warnings: [{ code: 'ex_not_available', text: 'Взрывозащищённое исполнение есть только у ОСА 300 (каталог, стр. 10 PDF).' }] };
  }
  if (series === '301' && climate === 'УХЛ1') {
    climate = 'У1';
    warnings.push({ code: 'climate_replaced', text: 'УХЛ1 только у ОСА 300; для ОСА 301 принято У1.' });
  }

  const m = catalog.osa.model;
  const ks = p / (q * q);
  const cands: Candidate[] = [];
  let maxQ = 0;
  let maxP = 0;
  for (const size of catalog.osa.sizes) {
    maxQ = Math.max(maxQ, size.envelope.qMaxM3h);
    maxP = Math.max(maxP, size.envelope.pMaxPa);
    const count = size.curves.length;
    let best: Candidate | undefined;
    for (const curve of size.curves) {
      const a = angleFactor(curve.curve, count);
      const qm = size.envelope.qMaxM3h * a;
      const pm = size.envelope.pMaxPa * a;
      const pAtReq = pm * (1 - (q / qm) ** CURVE_POWER);
      if (pAtReq < p) continue;
      // Пересечение характеристики с сетью: Pm(1 − (Q/Qm)^n) = Ks·Q², делением пополам.
      let lo = q;
      let hi = qm;
      for (let it = 0; it < 60; it++) {
        const mid = (lo + hi) / 2;
        if (pm * (1 - (mid / qm) ** CURVE_POWER) > ks * mid * mid) lo = mid; else hi = mid;
      }
      const qOp = (lo + hi) / 2;
      const pOp = ks * qOp * qOp;
      if (qOp < 0.3 * qm) continue; // левее границы устойчивой работы
      const qOpt = 0.65 * qm;
      const eta = Math.max(0.2, m.etaPeak * (1 - 1.2 * (qOp / qOpt - 1) ** 2));
      const shaftKw = (qOp / 3600) * pOp / eta / 1000;
      if (shaftKw > curve.powerKw) continue;
      const etaReq = Math.max(0.2, m.etaPeak * (1 - 1.2 * (q / qOpt - 1) ** 2));
      const cand: Candidate = { size, curve, k: a, qOp, pOp, qMaxK: qm, pAtReq, eta, etaReq, shaftKw, margin: pAtReq / p - 1 };
      // Внутри типоразмера и полюсности берём самую слабую подходящую кривую.
      if (!best || curve.powerKw < best.curve.powerKw) best = cand;
    }
    if (best) cands.push(best);
  }

  // Сначала варианты без большого запаса (больше 60 % — вентилятор заведомо крупнее нужного),
// затем по КПД в требуемой точке и по мощности двигателя.
const oversize = (c: Candidate) => (c.margin > 0.6 ? 1 : 0);
cands.sort((x, y) => oversize(x) - oversize(y) || y.etaReq - x.etaReq || x.curve.powerKw - y.curve.powerKw);

  const exReasons = ['Кривые «Pv—Q» каталога — рисунки: рабочая точка, КПД и мощность на валу оценены по подобию вентиляторов и ограничены опорными точками каталога.'];
  const variants: Variant[] = cands.slice(0, 5).map((c, i) => {
    const s = c.size;
    const cv = c.curve;
    const src = pageRef(catalog.osa.file, catalog.osa.edition, s.page);
    const mass = body === '02' ? cv.massKg02 : cv.massKg01;
    const len = body === '02' ? cv.lengthMm02 : cv.lengthMm01;
    const values: KeyValue[] = [
      { key: 'size', label: 'Типоразмер', value: `${s.size}/${cv.wheelMod}`, exact: true },
      { key: 'poles', label: 'Число полюсов', value: s.poles, exact: true },
      { key: 'curve', label: 'Номер кривой', value: cv.curve, exact: true },
      { key: 'wheel', label: 'Колесо: модификация, индекс', value: `${cv.wheelMod}, ${cv.wheelIndex}`, exact: true },
      { key: 'motorKw', label: 'Номинальная мощность двигателя', value: cv.powerKw, unit: 'кВт', exact: true },
      { key: 'motorFrame', label: 'Габарит двигателя', value: cv.motorFrame, exact: true },
      { key: 'shaftKw', label: 'Мощность на валу в рабочей точке', value: round(c.shaftKw, 2), unit: 'кВт', exact: false },
      { key: 'eta', label: 'КПД в рабочей точке', value: round(c.eta * 100), unit: '%', exact: false },
      { key: 'opFlow', label: 'Расход в рабочей точке', value: round(c.qOp), unit: 'м³/ч', exact: false },
      { key: 'opPressure', label: 'Давление в рабочей точке', value: round(c.pOp), unit: 'Па', exact: false },
    ];
    if (cv.currentA !== null) values.push({ key: 'current', label: 'Ток при 380 В', value: cv.currentA, unit: 'А', exact: true });
    if (len !== null) values.push({ key: 'length', label: `Длина корпуса ${body}`, value: len, unit: 'мм', exact: true });
    if (mass !== null) values.push({ key: 'mass', label: `Масса, корпус ${body}`, value: mass, unit: 'кг', exact: true });
    const marginPct = round(c.margin * 100);
    return {
      ...base,
      modelId: `osa${series}-${s.size}-${s.poles}-k${cv.curve}`,
      designation: `ОСА ${series}-${s.size}/${cv.wheelMod}-${cv.wheelIndex}-${execution}-${cv.motorIndex}/${s.poles}-${climate}-${body}`,
      series: `ОСА ${series}`,
      execution,
      operatingPoint: { airflowM3h: round(q), pressurePa: round(p), motorKw: cv.powerKw, shaftKw: round(c.shaftKw, 2) },
      values,
      margin: { kind: 'pressure', percent: marginPct, text: `Запас по давлению ${marginPct} % при расходе ${round(q)} м³/ч` },
      source: src,
      estimated: true,
      estimatedReasons: exReasons,
      traits: { ex: isEx || undefined, estimatedInput: true },
      notes: [
        ...(c.margin > 0.5 ? ['Запас по давлению большой: возможен меньший типоразмер с другим числом полюсов.'] : []),
        ...(isEx ? ['Взрывозащищённое исполнение — по правилам проверки только инженер.'] : []),
      ],
      rank: i + 1,
    };
  });

  if (variants.length === 0) {
    const text = q > maxQ
      ? `Расход ${round(q)} м³/ч выше областей каталога ОСА 300/301 (до ${round(maxQ)} м³/ч). Нужны несколько вентиляторов или другая серия.`
      : p > maxP
        ? `Давление ${round(p)} Па выше областей каталога ОСА 300/301 (до ${round(maxP)} Па). Нужен другой тип вентилятора.`
        : `Для расхода ${round(q)} м³/ч и давления ${round(p)} Па в областях ОСА 300/301 подходящей кривой нет. Проверьте точку или обратитесь к инженеру.`;
    warnings.push({ code: 'nothing_fits', text });
  }
  return { ...base, variants, warnings, estimated: variants.length > 0 };
}
