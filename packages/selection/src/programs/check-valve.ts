import type { CatalogSnapshot, InputField, KeyValue, ProgramDescriptor, ProgramInput, SelectResult, Variant, Warning } from '../types';
import { num, pageRef, round, str, validateInput } from '../util';
import { pickSize, pressureDropPa, sizeOptions, type Pick } from './valve-common';

export const CHECK_VERSION = '1.0.0';

const fields: InputField[] = [
  { key: 'airflowM3h', label: 'Расход воздуха', type: 'number', unit: 'м³/ч', min: 10, max: 300_000, required: true },
  {
    key: 'velocityMs', label: 'Допустимая скорость', type: 'number', unit: 'м/с', min: 1, max: 25, default: 8,
    hint: 'Ниже скорости раскрытия лопаток семейства клапан открывается не полностью.',
  },
  {
    key: 'shape', label: 'Сечение', type: 'choice', default: 'any',
    options: [{ value: 'any', label: 'Любое' }, { value: 'rect', label: 'Прямоугольное' }, { value: 'round', label: 'Круглое' }],
  },
];

export const CHECK_DESCRIPTOR: ProgramDescriptor = {
  id: 'check-valve',
  title: 'Обратные клапаны',
  version: CHECK_VERSION,
  equipmentClass: 'valve',
  catalogTitle: 'ВЕЗА «Воздушные клапаны»: обратные',
  fields,
};

// Обратные клапаны сопротивляются сильнее регулирующих: поток сам открывает лопатки.
const ZETA: Record<string, number> = {
  'veza-klara': 1.2, 'veza-klara-kros': 1.2, 'veza-tulpan-1': 1.0, 'veza-tulpan-2': 1.0, 'veza-tulpan-3': 1.0,
  'veza-kol': 1.3, 'veza-ukol': 1.3, 'veza-nerpa-ko': 1.2,
};

export function selectCheckValve(input: ProgramInput, catalog: CatalogSnapshot): SelectResult {
  const edition = catalog.editions['check-valve'];
  const base = { programId: 'check-valve' as const, programVersion: CHECK_VERSION, catalogEdition: edition };
  const warnings: Warning[] = validateInput(fields, input);
  if (warnings.length) return { ...base, variants: [], warnings, estimated: false };

  const q = num(input, 'airflowM3h')!;
  const vIn = num(input, 'velocityMs') ?? 8;
  const shape = (str(input, 'shape') ?? 'any') as 'any' | 'rect' | 'round';

  const found: Array<{ f: (typeof catalog.valves.families)[number]; pick: Pick; vLimit: number; dp: number }> = [];
  let tooSlow = 0;
  for (const f of catalog.valves.families.filter((x) => x.kind === 'check')) {
    const vLimit = f.maxVelocityMs !== undefined ? Math.min(vIn, f.maxVelocityMs) : vIn;
    const opts = sizeOptions(f, catalog.valves.freeAreaRatio, shape);
    const pick = pickSize(opts, q, vLimit, f.minVelocityMs ?? 0);
    if (!pick) {
      // Типоразмер по расходу есть, но скорость ниже раскрытия лопаток.
      if (pickSize(opts, q, vLimit)) tooSlow++;
      continue;
    }
    found.push({ f, pick, vLimit, dp: pressureDropPa(ZETA[f.id] ?? 1.2, pick.vDuct) });
  }
  found.sort((a, b) => Number(b.pick.size.exactArea) - Number(a.pick.size.exactArea) || a.dp - b.dp || a.pick.size.grossM2 - b.pick.size.grossM2);

  const variants: Variant[] = found.slice(0, 6).map(({ f, pick, vLimit, dp }, i) => {
    const s = pick.size;
    const values: KeyValue[] = [
      { key: 'size', label: 'Размер', value: s.shape === 'round' ? `Ø${s.h}` : `${s.h}×${s.w}`, unit: 'мм', exact: true },
      { key: 'free', label: 'Живое сечение', value: round(s.freeM2, 3), unit: 'м²', exact: s.exactArea },
      { key: 'velocity', label: 'Скорость в живом сечении', value: round(pick.vFree, 1), unit: 'м/с', exact: false },
      { key: 'dp', label: 'Потеря давления (открыт)', value: round(dp, 1), unit: 'Па', exact: false },
    ];
    if (f.minVelocityMs !== undefined && f.maxVelocityMs !== undefined) {
      values.push({ key: 'vrange', label: 'Скорость среды по каталогу', value: `${f.minVelocityMs}…${f.maxVelocityMs}`, unit: 'м/с', exact: f.velocityExact });
    }
    if (f.pressurePa !== undefined) values.push({ key: 'pressureClass', label: 'Рабочее давление', value: `до ${f.pressurePa}`, unit: 'Па', exact: true });
    const reasons = ['Потеря давления оценена по типовому коэффициенту: в каталоге аэродинамическая характеристика — график.'];
    if (!s.exactArea) reasons.push(`Живое сечение оценено как ${catalog.valves.freeAreaRatio} от габарита (медиана таблиц каталога).`);
    const pct = round((vLimit / pick.vFree - 1) * 100);
    return {
      ...base,
      modelId: `${f.id}:${s.shape === 'round' ? 'd' + s.h : s.h + 'x' + s.w}`,
      designation: `${f.code}-${s.shape === 'round' ? s.h : `${s.h}*${s.w}`}`,
      series: f.code,
      operatingPoint: { airflowM3h: round(q), velocityMs: round(pick.vFree, 2), pressureDropPa: round(dp, 1) },
      values,
      margin: { kind: 'velocity', percent: pct, text: `Запас по скорости ${pct} % (допустимо ${round(vLimit, 1)} м/с)` },
      source: pageRef(f.file, f.edition, s.tablePage ?? f.introPage),
      estimated: true,
      estimatedReasons: reasons,
      traits: { estimatedInput: true },
      notes: [],
      rank: i + 1,
    };
  });

  if (!variants.length) {
    warnings.push({
      code: tooSlow ? 'velocity_too_low' : 'nothing_fits',
      text: tooSlow
        ? `При расходе ${round(q)} м³/ч скорость в самых малых клапанах ниже скорости раскрытия лопаток: клапан не откроется полностью. Уменьшите сечение воздуховода.`
        : `Для расхода ${round(q)} м³/ч при скорости не выше ${round(vIn, 1)} м/с обратного клапана в каталоге нет.`,
    });
  }
  return { ...base, variants, warnings, estimated: variants.length > 0 };
}
