import type { CatalogSnapshot, InputField, KeyValue, ProgramDescriptor, ProgramInput, SelectResult, Variant, Warning } from '../types';
import { num, pageRef, round, str, validateInput } from '../util';
import { pickSize, pressureDropPa, sizeOptions, type Pick } from './valve-common';

export const FIRE_VERSION = '1.0.0';

const FUNCTION_LABEL: Record<string, string> = {
  NO: 'огнезадерживающий, нормально открытый',
  NC: 'нормально закрытый',
  SMOKE: 'дымовой',
  DA: 'двойного действия (дымоудаление)',
};

const fields: InputField[] = [
  { key: 'airflowM3h', label: 'Расход воздуха', type: 'number', unit: 'м³/ч', min: 10, max: 300_000, required: true },
  {
    key: 'eiMin', label: 'Предел огнестойкости не ниже', type: 'choice', default: '60',
    options: ['15', '30', '45', '60', '90', '120', '180'].map((v) => ({ value: v, label: `EI ${v}` })),
  },
  {
    key: 'valveType', label: 'Тип клапана', type: 'choice', default: 'any',
    options: [
      { value: 'any', label: 'Любой' },
      ...Object.entries(FUNCTION_LABEL).map(([value, label]) => ({ value, label })),
    ],
  },
  { key: 'velocityMs', label: 'Допустимая скорость', type: 'number', unit: 'м/с', min: 1, max: 30, default: 10 },
  {
    key: 'shape', label: 'Сечение', type: 'choice', default: 'any',
    options: [{ value: 'any', label: 'Любое' }, { value: 'rect', label: 'Прямоугольное' }, { value: 'round', label: 'Круглое' }],
  },
];

export const FIRE_DESCRIPTOR: ProgramDescriptor = {
  id: 'fire-valve',
  title: 'Противопожарные и дымовые клапаны',
  version: FIRE_VERSION,
  equipmentClass: 'valve',
  catalogTitle: 'ВЕЗА «Противопожарные клапаны»',
  fields,
};

const ZETA = 0.6;

export function selectFireValve(input: ProgramInput, catalog: CatalogSnapshot): SelectResult {
  const edition = catalog.editions['fire-valve'];
  const base = { programId: 'fire-valve' as const, programVersion: FIRE_VERSION, catalogEdition: edition };
  const warnings: Warning[] = validateInput(fields, input);
  if (warnings.length) return { ...base, variants: [], warnings, estimated: false };

  const q = num(input, 'airflowM3h')!;
  const ei = Number(str(input, 'eiMin') ?? '60');
  const type = str(input, 'valveType') ?? 'any';
  const vIn = num(input, 'velocityMs') ?? 10;
  const shape = (str(input, 'shape') ?? 'any') as 'any' | 'rect' | 'round';

  const found: Array<{ code: string; id: string; pick: Pick; ei: number; vLimit: number; dp: number; fnText: string; page: number; file: string; edition: string; smoke: boolean }> = [];
  for (const f of catalog.valves.families.filter((x) => x.kind === 'fire')) {
    if ((f.ei ?? 0) < ei) continue;
    if (type !== 'any' && !(f.functions ?? []).includes(type)) continue;
    const vLimit = f.maxVelocityMs !== undefined ? Math.min(vIn, f.maxVelocityMs) : vIn;
    const pick = pickSize(sizeOptions(f, catalog.valves.freeAreaRatio, shape), q, vLimit);
    if (!pick) continue;
    const fns = (f.functions ?? []).filter((x) => type === 'any' || x === type);
    found.push({
      code: f.code, id: f.id, pick, ei: f.ei ?? 0, vLimit, dp: pressureDropPa(ZETA, pick.vDuct),
      fnText: fns.length ? fns.map((x) => FUNCTION_LABEL[x] ?? x).join(', ') : f.title,
      page: f.introPage, file: f.file, edition: f.edition,
      smoke: (f.functions ?? []).some((x) => x === 'SMOKE' || x === 'DA') && (type === 'SMOKE' || type === 'DA' || f.id === 'veza-germik-du' || f.id === 'veza-ked'),
    });
  }
  // Ближайший по огнестойкости к требуемому — первым: избыточный EI дороже.
  found.sort((a, b) => a.ei - b.ei || a.dp - b.dp || a.pick.size.grossM2 - b.pick.size.grossM2);

  const variants: Variant[] = found.slice(0, 6).map((r, i) => {
    const s = r.pick.size;
    const values: KeyValue[] = [
      { key: 'type', label: 'Тип', value: r.fnText, exact: true },
      { key: 'ei', label: 'Предел огнестойкости', value: `EI ${r.ei}`, exact: true },
      { key: 'size', label: 'Размер', value: s.shape === 'round' ? `Ø${s.h}` : `${s.h}×${s.w}`, unit: 'мм', exact: true },
      { key: 'free', label: 'Живое сечение', value: round(s.freeM2, 3), unit: 'м²', exact: false },
      { key: 'velocity', label: 'Скорость в живом сечении', value: round(r.pick.vFree, 1), unit: 'м/с', exact: false },
      { key: 'dp', label: 'Потеря давления (открыт)', value: round(r.dp, 1), unit: 'Па', exact: false },
    ];
    return {
      ...base,
      modelId: `${r.id}:${s.shape === 'round' ? 'd' + s.h : s.h + 'x' + s.w}`,
      designation: `${r.code}-${s.shape === 'round' ? s.h : `${s.h}*${s.w}`}`,
      series: r.code,
      operatingPoint: { airflowM3h: round(q), velocityMs: round(r.pick.vFree, 2), pressureDropPa: round(r.dp, 1) },
      values,
      margin: { kind: 'velocity', percent: round((r.vLimit / r.pick.vFree - 1) * 100), text: `Запас по скорости ${round((r.vLimit / r.pick.vFree - 1) * 100)} % (допустимо ${round(r.vLimit, 1)} м/с)` },
      source: pageRef(r.file, r.edition, r.page),
      estimated: true,
      estimatedReasons: [
        'Живое сечение и потеря давления противопожарных клапанов оценены: таблиц сечений этого каталога в разобранном тексте нет.',
        r.vLimit === vIn ? 'Предельная скорость семейства не найдена: принята введённая.' : 'Скорость ограничена каталогом семейства.',
      ],
      // Огнестойкость всегда запрещена автоматике, дымовой — тем более.
      traits: { fireResistant: true, smoke: r.smoke || undefined, estimatedInput: true },
      notes: ['Противопожарный клапан: подбор проверяет инженер ВЕЗА, автоматически позиция не принимается.'],
      rank: i + 1,
    };
  });

  if (!variants.length) {
    warnings.push({
      code: 'nothing_fits',
      text: `Для расхода ${round(q)} м³/ч, EI ${ei}${type !== 'any' ? ` и типа «${FUNCTION_LABEL[type]}»` : ''} при скорости до ${round(vIn, 1)} м/с клапана в каталоге нет. Передайте задачу инженеру.`,
    });
  } else {
    warnings.push({ code: 'engineer_only', text: 'Противопожарные и дымовые клапаны проверяет инженер ВЕЗА.' });
  }
  return { ...base, variants, warnings, estimated: variants.length > 0 };
}
