import type {
  CatalogSnapshot, InputField, KeyValue, ProgramDescriptor, ProgramInput, SelectResult, ValveFamily, Variant, Warning,
} from '../types';
import { num, pageRef, round, str, validateInput } from '../util';
import { pickActuator, pickSize, pressureDropPa, sizeOptions, type Pick } from './valve-common';

export const AIR_VERSION = '1.0.0';

const fields: InputField[] = [
  { key: 'airflowM3h', label: 'Расход воздуха', type: 'number', unit: 'м³/ч', min: 10, max: 300_000, required: true },
  {
    key: 'velocityMs', label: 'Допустимая скорость в живом сечении', type: 'number', unit: 'м/с', min: 1, max: 25, default: 6,
    hint: 'По умолчанию 6 м/с; выше предела семейства по каталогу не берётся.',
  },
  {
    key: 'shape', label: 'Сечение', type: 'choice', default: 'any',
    options: [{ value: 'any', label: 'Любое' }, { value: 'rect', label: 'Прямоугольное' }, { value: 'round', label: 'Круглое' }],
  },
  { key: 'pressurePa', label: 'Давление в сети (не ниже)', type: 'number', unit: 'Па', min: 0, max: 10_000, hint: 'Отсекает семейства с меньшим рабочим давлением.' },
  {
    key: 'actuatorVoltage', label: 'Электропривод', type: 'choice', default: '24',
    options: [{ value: '24', label: '24 В' }, { value: '230', label: '230 В' }, { value: 'none', label: 'Без привода' }],
  },
];

export const AIR_DESCRIPTOR: ProgramDescriptor = {
  id: 'air-valve',
  title: 'Воздушные клапаны',
  version: AIR_VERSION,
  equipmentClass: 'valve',
  catalogTitle: 'ВЕЗА «Воздушные клапаны»',
  fields,
};

// Коэффициенты местного сопротивления открытого клапана ζ (по скорости в габарите):
// в каталоге аэродинамическая характеристика — график, берём типовые значения по
// конструкции лопаток и уплотнений.
const ZETA: Record<string, number> = {
  'veza-regular': 0.35, 'veza-regular-l': 0.35, 'veza-reglan': 0.35, 'veza-kedr': 0.4, 'veza-kedr-s': 0.4,
  'veza-germik-p': 0.4, 'veza-germik-r': 0.4, 'veza-germik-s': 0.5, 'veza-germik-t': 0.5,
  'veza-germik-x2p': 0.5, 'veza-germik-x2s': 0.5, 'veza-nerpa': 0.5, 'veza-gek': 0.6,
};
const DEFAULT_ZETA = 0.5;
// Н·м на м² габарита клапана с запасом 25 % — оценка для подбора привода.
const TORQUE_PER_M2 = 8;

export function describeSize(p: Pick): string {
  return p.size.shape === 'round' ? `Ø${p.size.h}` : `${p.size.h}×${p.size.w}`;
}

export function selectAirValve(input: ProgramInput, catalog: CatalogSnapshot): SelectResult {
  const edition = catalog.editions['air-valve'];
  const base = { programId: 'air-valve' as const, programVersion: AIR_VERSION, catalogEdition: edition };
  const warnings: Warning[] = validateInput(fields, input);
  if (warnings.length) return { ...base, variants: [], warnings, estimated: false };

  const q = num(input, 'airflowM3h')!;
  const vIn = num(input, 'velocityMs') ?? 6;
  const shape = (str(input, 'shape') ?? 'any') as 'any' | 'rect' | 'round';
  const pNet = num(input, 'pressurePa');
  const actKind = str(input, 'actuatorVoltage') ?? '24';

  const list: Array<{ f: ValveFamily; pick: Pick; vLimit: number; dp: number }> = [];
  const skipped: string[] = [];
  for (const f of catalog.valves.families.filter((x) => x.kind === 'air')) {
    if (pNet !== undefined && f.pressurePa !== undefined && f.pressurePa < pNet) { skipped.push(f.code); continue; }
    const vLimit = f.maxVelocityMs !== undefined ? Math.min(vIn, f.maxVelocityMs) : vIn;
    const pick = pickSize(sizeOptions(f, catalog.valves.freeAreaRatio, shape), q, vLimit);
    if (!pick) continue;
    list.push({ f, pick, vLimit, dp: pressureDropPa(ZETA[f.id] ?? DEFAULT_ZETA, pick.vDuct) });
  }
  // Сначала семейства с живым сечением из таблицы каталога, затем по потере давления.
  list.sort((a, b) => Number(b.pick.size.exactArea) - Number(a.pick.size.exactArea) || a.dp - b.dp || a.pick.size.grossM2 - b.pick.size.grossM2);

  const variants: Variant[] = list.slice(0, 6).map(({ f, pick, vLimit, dp }, i) => {
    const s = pick.size;
    const gross = s.grossM2;
    const reasons = ['Потеря давления оценена по типовому коэффициенту сопротивления: в каталоге это график.'];
    if (!s.exactArea) reasons.push(`Живое сечение оценено как ${catalog.valves.freeAreaRatio} от габарита (медиана таблиц каталога): таблицы этого семейства нет в разобранном тексте.`);
    if (f.maxVelocityMs === undefined) reasons.push('Предельная скорость семейства в тексте каталога не найдена: принята введённая.');
    const act = actKind === 'none' ? undefined : pickActuator(catalog, gross, actKind === '230' ? 230 : 24, TORQUE_PER_M2);
    if (act) reasons.push('Привод выбран по оценочному моменту: таблицы комплектации каталога не читаются.');
    const values: KeyValue[] = [
      { key: 'size', label: 'Размер', value: describeSize(pick), unit: 'мм', exact: true },
      { key: 'free', label: 'Живое сечение', value: round(s.freeM2, 3), unit: 'м²', exact: s.exactArea },
      { key: 'velocity', label: 'Скорость в живом сечении', value: round(pick.vFree, 1), unit: 'м/с', exact: false },
      { key: 'dp', label: 'Потеря давления (открыт)', value: round(dp, 1), unit: 'Па', exact: false },
    ];
    if (f.pressurePa !== undefined) values.push({ key: 'pressureClass', label: 'Рабочее давление', value: `до ${f.pressurePa}`, unit: 'Па', exact: true });
    if (f.leakageClass !== undefined) values.push({ key: 'leakage', label: 'Класс утечки', value: f.leakageClass, exact: true });
    if (f.maxVelocityMs !== undefined) values.push({ key: 'vmax', label: 'Скорость среды по каталогу', value: `до ${f.maxVelocityMs}`, unit: 'м/с', exact: f.velocityExact });
    if (act) {
      values.push({ key: 'actuator', label: 'Привод', value: `${act.count}×${act.actuator.code}`, exact: false });
      values.push({ key: 'actuatorTorque', label: 'Момент привода', value: act.actuator.torqueNm, unit: 'Н·м', exact: true });
    }
    const marginPct = round((vLimit / pick.vFree - 1) * 100);
    return {
      ...base,
      modelId: `${f.id}:${s.shape === 'round' ? 'd' + s.h : s.h + 'x' + s.w}`,
      designation: `${f.code}-${s.shape === 'round' ? s.h : `${s.h}*${s.w}`}${act ? `-${act.count}*${act.actuator.code}` : ''}`,
      series: f.code,
      operatingPoint: { airflowM3h: round(q), velocityMs: round(pick.vFree, 2), pressureDropPa: round(dp, 1) },
      values,
      margin: { kind: 'velocity', percent: marginPct, text: `Запас по скорости ${marginPct} % (допустимо ${round(vLimit, 1)} м/с)` },
      source: pageRef(f.file, f.edition, s.tablePage ?? f.introPage),
      estimated: true,
      estimatedReasons: reasons,
      traits: { estimatedInput: true },
      notes: act && act.count > 1 ? ['Площадь велика: потребуется несколько приводов или кассета — уточнить у инженера.'] : [],
      rank: i + 1,
    };
  });

  if (!variants.length) {
    warnings.push({
      code: 'nothing_fits',
      text: skipped.length && skipped.length === catalog.valves.families.filter((x) => x.kind === 'air').length
        ? `Ни одно семейство воздушных клапанов не рассчитано на давление ${round(pNet ?? 0)} Па.`
        : `Для расхода ${round(q)} м³/ч при скорости не выше ${round(vIn, 1)} м/с типоразмера в каталоге нет: ${q > 100_000 ? 'нужна кассета или несколько клапанов' : 'увеличьте допустимую скорость или разбейте расход'}.`,
    });
  }
  return { ...base, variants, warnings, estimated: variants.length > 0 };
}
