import type { CatalogSnapshot, InputField, KeyValue, ProgramDescriptor, ProgramInput, SelectResult, Variant, Warning } from '../types';
import { num, round, validateInput } from '../util';

export const HEATER_VERSION = '1.0.0';

const fields: InputField[] = [
  { key: 'airflowM3h', label: 'Расход воздуха', type: 'number', unit: 'м³/ч', min: 100, max: 100_000, required: true },
  {
    key: 'heatKw', label: 'Требуемая мощность', type: 'number', unit: 'кВт', min: 0.5, max: 2_000,
    hint: 'Не задана — считается по температурам на входе и выходе.',
  },
  { key: 'tInC', label: 'Температура воздуха на входе', type: 'number', unit: '°C', min: -60, max: 30, default: -26 },
  { key: 'tOutC', label: 'Температура воздуха на выходе', type: 'number', unit: '°C', min: -20, max: 80, default: 20 },
];

export const HEATER_DESCRIPTOR: ProgramDescriptor = {
  id: 'hemah-heater',
  title: 'Воздухонагреватели',
  version: HEATER_VERSION,
  equipmentClass: 'heater',
  catalogTitle: 'Воздухонагреватели (оценка по удельной теплопроизводительности)',
  fields,
};

const CP_KJ_KGK = 1.005;
const V_MIN = 1.5;
const V_MAX = 4.5;
const V_NOMINAL = 3;

export function selectHeater(input: ProgramInput, catalog: CatalogSnapshot): SelectResult {
  const edition = catalog.editions['hemah-heater'];
  const base = { programId: 'hemah-heater' as const, programVersion: HEATER_VERSION, catalogEdition: edition };
  const warnings: Warning[] = validateInput(fields, input);
  if (warnings.length) return { ...base, variants: [], warnings, estimated: false };

  const q = num(input, 'airflowM3h')!;
  const tIn = num(input, 'tInC') ?? -26;
  let heat = num(input, 'heatKw');
  let tOut = num(input, 'tOutC') ?? 20;
  const mDot = (q / 3600) * (353 / (273 + tIn)); // кг/с: плотность воздуха по температуре на входе
  if (heat === undefined) {
    if (tOut <= tIn) {
      return { ...base, variants: [], estimated: false, warnings: [{ code: 'input_range', text: 'Температура на выходе должна быть выше температуры на входе.' }] };
    }
    heat = mDot * CP_KJ_KGK * (tOut - tIn);
  } else {
    tOut = tIn + heat / (mDot * CP_KJ_KGK);
  }
  const dtReq = tOut - tIn;

  const hs = catalog.heaters;
  type Found = { id: string; w: number; h: number; rows: number; v: number; capKw: number };
  const found: Found[] = [];
  for (const it of hs.ladder) {
    const v = q / 3600 / ((it.widthMm * it.heightMm) / 1e6);
    if (v < V_MIN || v > V_MAX) continue;
    for (let rows = 1; rows <= hs.rowsDt1K.length; rows++) {
      const dtMax = hs.rowsDt1K[rows - 1]! * Math.sqrt(V_NOMINAL / v);
      if (dtReq <= dtMax) {
        found.push({ id: it.id, w: it.widthMm, h: it.heightMm, rows, v, capKw: mDot * CP_KJ_KGK * dtMax });
        break;
      }
    }
  }
  found.sort((a, b) => Math.abs(a.v - V_NOMINAL) - Math.abs(b.v - V_NOMINAL) || a.rows - b.rows);

  const source = {
    file: catalog.sources.find((s) => s.id === 'hemah')?.file ?? 'HEMAH',
    edition: catalog.sources.find((s) => s.id === 'hemah')?.edition ?? '',
    page: 0,
    label: 'каталога воздухонагревателей в источниках нет: оценка',
  };
  const variants: Variant[] = found.slice(0, 5).map((r, i) => {
    const margin = round((r.capKw / heat! - 1) * 100);
    const values: KeyValue[] = [
      { key: 'section', label: 'Сечение', value: `${r.w}×${r.h}`, unit: 'мм', exact: false },
      { key: 'rows', label: 'Число рядов труб', value: r.rows, exact: false },
      { key: 'velocity', label: 'Скорость воздуха во фронте', value: round(r.v, 1), unit: 'м/с', exact: false },
      { key: 'heat', label: 'Требуемая мощность', value: round(heat!, 1), unit: 'кВт', exact: false },
      { key: 'capacity', label: 'Мощность типоразмера', value: round(r.capKw, 1), unit: 'кВт', exact: false },
      { key: 'tOut', label: 'Температура на выходе', value: round(tOut, 1), unit: '°C', exact: false },
    ];
    return {
      ...base,
      modelId: `heater:${r.id}:${r.rows}`,
      designation: `Воздухонагреватель ${r.w}×${r.h}, ${r.rows} р.`,
      series: 'Воздухонагреватель',
      operatingPoint: { airflowM3h: round(q), heatKw: round(heat!, 1), tInC: round(tIn, 1), tOutC: round(tOut, 1) },
      values,
      margin: { kind: 'capacity', percent: margin, text: `Запас по мощности ${margin} %` },
      source,
      estimated: true,
      estimatedReasons: [hs.reason],
      traits: { estimatedInput: true },
      notes: ['Размеры сечения — условный ряд, не типоразмер каталога: перед заказом нужна проверка инженером.'],
      rank: i + 1,
    };
  });

  if (!variants.length) {
    warnings.push({
      code: 'nothing_fits',
      text: `Для расхода ${round(q)} м³/ч и нагрева ${round(dtReq)} К подходящего сечения нет: нужна скорость ${V_MIN}–${V_MAX} м/с и не более ${hs.rowsDt1K.length} рядов. Разделите нагрев на ступени.`,
    });
  }
  return { ...base, variants, warnings, estimated: variants.length > 0 };
}
