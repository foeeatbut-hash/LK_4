import type {
  CalcField,
  CalcModeType,
  CalcProgram,
  CalcState,
  FieldSource,
  HvacProject,
  HvacSystem,
  Room,
  SavedCalculation,
  VezaCatalogUnit,
} from '../types/hvac';
import {
  DUCT_MATERIAL_META,
  PSY,
  STANDARD_RECT_SIZES,
  STANDARD_ROUND_DIAMETERS,
  calculateAeroNetwork,
  calculateAirHeater,
  calculateDuctSizing,
  calculateMollierId,
  calculateRoomAirExchange,
  ceilTo5,
  getCoolantProperties,
  type AeroNetworkResult,
  type AeroSectionInput,
  type CoolantPresetId,
  type DuctMaterial,
  type MollierIdResult,
} from './hvacCalculations';
import { resolveProjectSettings } from './projectData';

/** Число для вывода в тексте формул: десятичная запятая, как в остальном интерфейсе. */
function ru(value: number, digits?: number): string {
  const text = digits === undefined ? String(value) : value.toFixed(digits);
  return text.replace('.', ',');
}

function deriveClimateRh(climate: ReturnType<typeof resolveProjectSettings>['climate']): {
  winterRh: number;
  summerRh: number;
} {
  const winterHumidityPct = (climate as typeof climate & { winterHumidityPct?: number }).winterHumidityPct;
  const winterRh = Math.min(
    100,
    Math.max(
      0,
      Math.round(
        typeof winterHumidityPct === 'number' && Number.isFinite(winterHumidityPct)
          ? winterHumidityPct
          : 82,
      ),
    ),
  );
  const tSummer = climate.summerB?.t;
  const iSummer = climate.summerB?.i;
  const pPa =
    (typeof climate.pressureKPa === 'number' && Number.isFinite(climate.pressureKPa) && climate.pressureKPa > 0
      ? climate.pressureKPa
      : 101.325) * 1000;
  let computedSummerRh = 55;
  if (
    typeof tSummer === 'number' &&
    Number.isFinite(tSummer) &&
    typeof iSummer === 'number' &&
    Number.isFinite(iSummer)
  ) {
    const dSummer = Math.max(0.5, ((iSummer - 1.006 * tSummer) / (2501 + 1.86 * tSummer)) * 1000);
    const rawPhi = PSY.phi(tSummer, dSummer, pPa);
    if (Number.isFinite(rawPhi)) {
      computedSummerRh = Math.min(98, Math.max(10, Math.round(rawPhi)));
    }
  }
  const summerRh =
    typeof climate.humidityPct === 'number' && Number.isFinite(climate.humidityPct)
      ? Math.min(98, Math.max(10, Math.round(climate.humidityPct)))
      : computedSummerRh;
  return { winterRh, summerRh };
}

export type UnitFamily =
  | 'airflow'
  | 'pressure'
  | 'baro'
  | 'temp'
  | 'humidity'
  | 'length'
  | 'area'
  | 'dimension'
  | 'ratio'
  | 'zeta'
  | 'ach'
  | 'people'
  | 'power'
  | 'watts'
  | 'moisture'
  | 'text';

export interface CalcContext {
  project: HvacProject | null;
  systemTag: string;
  rooms: Room[];
  systems: HvacSystem[];
  calculations: SavedCalculation[];
  catalog: VezaCatalogUnit[];
}

export interface SourceCandidate {
  id: string;
  label: string;
  detail: string;
  value: number;
  unit: string;
  source: FieldSource;
}

export interface SourceDrift {
  fieldKey: string;
  fieldLabel: string;
  fromValue: number;
  toValue: number;
  unit: string;
  source: FieldSource;
}

export interface CalcFieldSpec {
  key: string;
  label: string;
  unit?: string;
  unitFamily: UnitFamily;
  inputKind: 'number' | 'select' | 'text';
  options?: { value: string; label: string }[];
  defaultValue: number | string;
  placeholder?: string;
  group: string;
  required?: boolean;
  /** Whether the field is visible given current inputs. */
  visibleWhen?: (values: Record<string, number | string | null>) => boolean;
  /** Suggests a value from the current project without forcefully binding. */
  suggestProjectValue?: (ctx: CalcContext) => { value: number; source: FieldSource } | null;
}

export interface CalcTableColumnSpec {
  key: string;
  label: string;
  unit?: string;
  unitFamily: UnitFamily;
  inputKind: 'text' | 'number';
  placeholder?: string;
  widthClass?: string;
}

export interface CalcTableSpec {
  id: string;
  title: string;
  hint: string;
  columns: CalcTableColumnSpec[];
  sampleTsv: string;
  createEmptyRow: (index: number) => Record<string, string | number>;
  /** Builds table rows directly from project rooms/systems («Подставить из проекта»). */
  buildFromProject?: (ctx: CalcContext) => {
    rows: Record<string, string | number>[];
    source: FieldSource;
  } | null;
}

export interface CalcFormulaTrace {
  id: string;
  title: string;
  expression: string;
  substituted: string;
  resultText: string;
  note?: string;
}

export interface CalcRuleCheck {
  id: string;
  ruleKey: string;
  ruleLabel: string;
  status: 'ok' | 'warn' | 'fail';
  message: string;
  fixLabel?: string;
  fixPatch?: Record<string, number | string>;
}

export interface CalcOutputMetric {
  key: string;
  label: string;
  value: number;
  formatted: string;
  unit: string;
  primary?: boolean;
  formulaId: string;
  verdict?: 'ok' | 'warn' | 'fail';
}

export interface AirExchangeBreakdown {
  rooms: Array<{
    no: string;
    name: string;
    systems: string;
    volumeM3: number;
    supplyM3h: number;
    exhaustM3h: number;
    governingLabel: string;
  }>;
  bySystem: Array<{
    tag: string;
    airflowM3h: number;
  }>;
}

export interface CalcComputeResult {
  outputs: CalcOutputMetric[];
  formulas: CalcFormulaTrace[];
  ruleChecks: CalcRuleCheck[];
  assumptions: string[];
  summary: string;
  details: Record<string, string>;
  airflowM3h: number;
  estimatedPressurePa?: number;
  thermalPowerKw?: number;
  systemExport?: {
    airflowM3h?: number;
    pressurePa?: number;
    heatKw?: number;
    coolKw?: number;
  };
  /** Optional rich visual payloads rendered declaratively by the workbench. */
  mollierData?: MollierIdResult;
  aeroNetwork?: AeroNetworkResult;
  airExchangeBreakdown?: AirExchangeBreakdown;
  error?: string;
}

export interface CalcProgramDefinition {
  id: CalcProgram;
  legacyKind: SavedCalculation['kind'];
  title: string;
  shortTitle: string;
  description: string;
  stepNumber: number;
  fields: CalcFieldSpec[];
  tableSpec?: CalcTableSpec;
  compute: (
    values: Record<string, number | string | null>,
    tableRows: Record<string, string | number>[],
    ctx: CalcContext,
  ) => CalcComputeResult;
}

export const CALC_STATE_META: Record<
  CalcState,
  { label: string; dotColor: string; textColor: string; bgColor: string }
> = {
  draft: {
    label: 'черновик',
    dotColor: 'var(--text-3)',
    textColor: 'var(--text-2)',
    bgColor: 'var(--side)',
  },
  actual: {
    label: 'актуален',
    dotColor: 'var(--green)',
    textColor: 'var(--green-text)',
    bgColor: 'var(--green-soft)',
  },
  stale: {
    label: 'устарел',
    dotColor: 'var(--amber)',
    textColor: 'var(--amber-text)',
    bgColor: 'var(--amber-soft)',
  },
  preliminary: {
    label: 'предварительный',
    dotColor: 'var(--accent)',
    textColor: 'var(--accent-text)',
    bgColor: 'var(--accent-soft)',
  },
  archived: {
    label: 'в архиве',
    dotColor: 'var(--text-3)',
    textColor: 'var(--text-3)',
    bgColor: 'var(--side)',
  },
};

export const CALC_MODE_META: Record<
  CalcModeType,
  { label: string; hint: string }
> = {
  quick: {
    label: 'Быстрый',
    hint: 'Все поля ручные · без привязки к проекту',
  },
  project: {
    label: 'В проекте',
    hint: 'Проект выбран · можно подставить значения проекта',
  },
  linked: {
    label: 'Связанный',
    hint: 'Поля привязаны к источникам · изменения отслеживаются',
  },
};

export const MANUAL_SOURCE: FieldSource = {
  kind: 'manual',
  label: 'вручную',
};

export const ESTIMATE_SOURCE: FieldSource = {
  kind: 'estimate',
  label: 'оценочно ±10 %',
};

/**
 * Parses engineering inputs with Russian decimals, spaces, shorthand multipliers, and unit conversions.
 * Examples:
 * - "4,5 тыс м3/ч" -> 4500
 * - "6 500 м³/ч" -> 6500
 * - "1250 л/с" (airflow) -> 4500 м³/ч
 * - "1,2 кПа" (pressure) -> 1200 Па
 * - "−24 °C" -> -24
 * - "3,4 м" -> 3.4
 * - "0,6 м" (dimension in mm) -> 600 мм
 * - "1,5 кВт" (watts) -> 1500 Вт
 * Returns null on unparseable / empty strings (never silently returns 0).
 */
export function parseFieldInputWithUnits(
  raw: string | number | null | undefined,
  unitFamily: UnitFamily,
): number | null {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? raw : null;
  }
  if (raw == null) return null;
  const trimmed = String(raw).trim();
  if (!trimmed || trimmed === '—' || trimmed === '-') return null;

  let cleaned = trimmed
    .toLowerCase()
    .replace(/[\u2212\u2013\u2014]/g, '-') // unicode minus/dashes -> ASCII '-'
    .replace(/\u00a0/g, ' ');

  let multiplier = 1;

  // Shorthand thousands ("4,5 тыс", "4.5k") — skip "k" for temperature (Kelvin)
  if (/тыс\.?/.test(cleaned)) {
    multiplier *= 1000;
    cleaned = cleaned.replace(/тыс\.?/g, '');
  } else if (unitFamily !== 'temp' && /\d\s*k\b/.test(cleaned)) {
    multiplier *= 1000;
    cleaned = cleaned.replace(/k\b/g, '');
  }

  // Unit conversions by family
  if (unitFamily === 'airflow') {
    if (/(л\/с|l\/s)/.test(cleaned)) {
      multiplier *= 3.6;
      cleaned = cleaned.replace(/(л\/с|l\/s)/g, '');
    } else if (/(м[³3]\/с|m3\/s)/.test(cleaned)) {
      multiplier *= 3600;
      cleaned = cleaned.replace(/(м[³3]\/с|m3\/s)/g, '');
    }
  } else if (unitFamily === 'pressure') {
    if (/(кпа|kpa)/.test(cleaned)) {
      multiplier *= 1000;
      cleaned = cleaned.replace(/(кпа|kpa)/g, '');
    }
  } else if (unitFamily === 'baro') {
    if (/мм\.?\s*рт/.test(cleaned)) {
      multiplier *= 0.133322; // 1 мм рт. ст. = 133,322 Па
      cleaned = cleaned.replace(/мм\.?\s*рт\.?\s*(ст\.?)?/g, '');
    } else if (/(?:^|[\d\s])па(?=$|\s|\.)/.test(cleaned) && !/кпа/.test(cleaned)) {
      multiplier *= 0.001;
      cleaned = cleaned.replace(/па(?=$|\s|\.)/g, '');
    }
  } else if (unitFamily === 'dimension') {
    // Dimensions are in mm; convert explicit meters ("0,6 м") or cm ("60 см")
    if (/(?:^|[\d\s])см(?=$|\s|\.)/.test(cleaned)) {
      multiplier *= 10;
      cleaned = cleaned.replace(/см(?=$|\s|\.)/g, '');
    } else if (/(?:^|[\d\s])м(?=$|\s|\.)/.test(cleaned) && !/мм/.test(cleaned)) {
      multiplier *= 1000;
      cleaned = cleaned.replace(/м(?=$|\s|\.)/g, '');
    }
  } else if (unitFamily === 'power') {
    if (/(?:^|[\d\s])вт(?=$|\s|\.)/.test(cleaned) && !/квт/.test(cleaned)) {
      multiplier *= 0.001;
      cleaned = cleaned.replace(/вт(?=$|\s|\.)/g, '');
    }
  } else if (unitFamily === 'watts') {
    if (/(квт|kw)/.test(cleaned)) {
      multiplier *= 1000;
      cleaned = cleaned.replace(/(квт|kw)/g, '');
    }
  } else if (unitFamily === 'moisture') {
    if (/(кг\/ч|kg\/h)/.test(cleaned)) {
      multiplier *= 1000;
      cleaned = cleaned.replace(/(кг\/ч|kg\/h)/g, '');
    }
  }

  // Strip remaining unit suffixes
  cleaned = cleaned
    .replace(/м[²³23](\/ч)?/g, '')
    .replace(/(кпа|квт|вт|па|°c|°с|град\.?|мм|см|м|чел\.?|1\/ч|г\/ч|г\/кг|%|доля|к)/g, '')
    .replace(/\s+/g, '');

  // «1.234,5» и «1,234.5»: последний из разделителей — десятичный, остальные — разделители тысяч.
  const lastComma = cleaned.lastIndexOf(',');
  const lastDot = cleaned.lastIndexOf('.');
  if (lastComma >= 0 && lastDot >= 0) {
    const decimalSep = lastComma > lastDot ? ',' : '.';
    const groupSep = decimalSep === ',' ? '.' : ',';
    cleaned = cleaned.split(groupSep).join('').replace(decimalSep, '.');
  } else if ((cleaned.match(/\./g) ?? []).length > 1) {
    cleaned = cleaned.replace(/\./g, ''); // «1.234.567»
  } else if ((cleaned.match(/,/g) ?? []).length > 1) {
    cleaned = cleaned.replace(/,/g, ''); // «1,234,567»
  } else {
    cleaned = cleaned.replace(',', '.');
  }

  const match = cleaned.match(/^[+-]?\d+(\.\d+)?/);
  if (!match) return null;
  const num = Number(match[0]) * multiplier;
  if (!Number.isFinite(num)) return null;
  return Math.round(num * 1000) / 1000;
}

/** Formats a source chip label concisely according to TZ-2 §2.3. */
export function formatSourceLabel(source: FieldSource): string {
  if (source.kind === 'manual') return 'вручную';
  return source.label;
}

/** Derives calculation mode (Быстрый / В проекте / Связанный) per TZ-2 §2.2. */
export function deriveCalcMode(
  projectId: string | null | undefined,
  fields: CalcField[],
): CalcModeType {
  if (!projectId) return 'quick';
  const hasLinkedSource = fields.some(
    (f) => f.source.kind !== 'manual' && f.source.kind !== 'estimate',
  );
  return hasLinkedSource ? 'linked' : 'project';
}

/** Checks whether any field is marked as an estimate (§2.3–2.4). */
export function hasEstimatedFields(fields: CalcField[]): boolean {
  return fields.some((f) => f.estimated || f.source.kind === 'estimate');
}

/**
 * Derives current calculation state per TZ-2 §2.4:
 * - Archived takes precedence if explicitly archived
 * - Stale if any live source drifted OR saved calc was marked stale by project edits
 * - Preliminary if any field is marked as estimate (±10 %)
 * - Draft if dirty / never saved
 * - Actual otherwise
 */
export function deriveCalcState(params: {
  archived?: boolean;
  hasSavedRevision: boolean;
  isDirty: boolean;
  drifts: SourceDrift[];
  persistedStale?: boolean;
  fields: CalcField[];
}): CalcState {
  if (params.archived) return 'archived';
  if (params.drifts.length > 0 || params.persistedStale) return 'stale';
  if (hasEstimatedFields(params.fields)) return 'preliminary';
  if (!params.hasSavedRevision || params.isDirty) return 'draft';
  return 'actual';
}

function formatSavedCalcProgramTitle(calc: SavedCalculation): string {
  if (calc.program === 'id') return 'i-d диаграмма';
  if (calc.program === 'airExchange' || calc.kind === 'room') return 'Воздухообмен';
  if (calc.program === 'aero' || calc.kind === 'duct') return 'Аэродинамика';
  return 'Нагрев';
}

/**
 * Builds unit-compatible source candidates for «Сменить источник» menu (§2.3).
 * E.g. airflow fields (м³/ч) only receive airflow candidates from systems, saved calcs, and catalog.
 */
export function getCompatibleSourcesForField(
  unitFamily: UnitFamily,
  ctx: CalcContext,
  excludeCalcId?: string,
): SourceCandidate[] {
  const candidates: SourceCandidate[] = [];
  const proj = ctx.project;
  const projectRooms = proj ? ctx.rooms.filter((r) => r.projectId === proj.id) : [];
  const projectSystems = proj ? ctx.systems.filter((s) => s.projectId === proj.id) : [];
  const projectCalcs = proj
    ? ctx.calculations.filter(
        (c) =>
          c.projectId === proj.id &&
          c.id !== excludeCalcId &&
          c.state !== 'archived',
      )
    : [];

  if (unitFamily === 'airflow') {
    for (const sys of projectSystems) {
      if (sys.airflowM3h && sys.airflowM3h.value > 0) {
        candidates.push({
          id: `sys:${sys.id}:airflow`,
          label: `система ${sys.tag}`,
          detail: `${sys.airflowM3h.value.toLocaleString('ru-RU')} м³/ч`,
          value: sys.airflowM3h.value,
          unit: 'м³/ч',
          source: {
            kind: 'system',
            refId: sys.id,
            label: `система ${sys.tag}`,
          },
        });
      }
    }
    for (const calc of projectCalcs) {
      if (calc.airflowM3h > 0) {
        const rev = calc.revision ?? 1;
        const progTitle = formatSavedCalcProgramTitle(calc);
        candidates.push({
          id: `calc:${calc.id}:airflow`,
          label: `${progTitle} · ред. ${rev}`,
          detail: `${calc.title} · ${calc.airflowM3h.toLocaleString('ru-RU')} м³/ч`,
          value: calc.airflowM3h,
          unit: 'м³/ч',
          source: {
            kind: 'calc',
            refId: calc.id,
            revision: rev,
            label: `${progTitle} · ред. ${rev}`,
          },
        });
      }
    }
  } else if (unitFamily === 'temp' && proj) {
    const settings = resolveProjectSettings(proj);
    candidates.push({
      id: `proj:${proj.id}:winterC`,
      label: 'проект · климат (зима)',
      detail: `${settings.climate.winterC} °C (${proj.city}, ${settings.climate.source})`,
      value: settings.climate.winterC,
      unit: '°C',
      source: {
        kind: 'project',
        refId: `${proj.id}:climate.winterC`,
        label: 'проект · климат',
      },
    });
    candidates.push({
      id: `proj:${proj.id}:summerB`,
      label: 'проект · климат (лето Б)',
      detail: `+${settings.climate.summerB.t} °C (${proj.city})`,
      value: settings.climate.summerB.t,
      unit: '°C',
      source: {
        kind: 'project',
        refId: `${proj.id}:climate.summerB`,
        label: 'проект · климат',
      },
    });
    const firstIndoorEntry = Object.entries(settings.indoor)[0];
    if (firstIndoorEntry) {
      const [roomType, preset] = firstIndoorEntry;
      candidates.push({
        id: `proj:${proj.id}:indoorWinter`,
        label: `проект · внутренние (${roomType})`,
        detail: `+${preset.tWinter} °C`,
        value: preset.tWinter,
        unit: '°C',
        source: {
          kind: 'project',
          refId: `${proj.id}:indoor.${roomType}.tWinter`,
          label: 'проект · внутренние',
        },
      });
    }
  } else if (unitFamily === 'baro' && proj) {
    const settings = resolveProjectSettings(proj);
    candidates.push({
      id: `proj:${proj.id}:baroKPa`,
      label: 'проект · климат (давление)',
      detail: `${settings.climate.pressureKPa} кПа (${proj.city}, h = ${settings.climate.altitudeM} м)`,
      value: settings.climate.pressureKPa,
      unit: 'кПа',
      source: {
        kind: 'project',
        refId: `${proj.id}:climate.pressureKPa`,
        label: 'проект · климат',
      },
    });
  } else if (unitFamily === 'humidity' && proj) {
    const settings = resolveProjectSettings(proj);
    const { winterRh, summerRh } = deriveClimateRh(settings.climate);
    candidates.push({
      id: `proj:${proj.id}:winterRh`,
      label: 'проект · климат (φ зима)',
      detail: `${winterRh} % (${proj.city})`,
      value: winterRh,
      unit: '%',
      source: {
        kind: 'project',
        refId: `${proj.id}:climate.winterRh`,
        label: 'проект · климат',
      },
    });
    candidates.push({
      id: `proj:${proj.id}:summerRh`,
      label: 'проект · климат (φ лето)',
      detail: `${summerRh} % (${proj.city})`,
      value: summerRh,
      unit: '%',
      source: {
        kind: 'project',
        refId: `${proj.id}:climate.summerRh`,
        label: 'проект · климат',
      },
    });
  } else if (unitFamily === 'area') {
    for (const room of projectRooms) {
      candidates.push({
        id: `room:${room.id}:area`,
        label: `пом. ${room.no}`,
        detail: `${room.name} · ${room.areaM2} м²`,
        value: room.areaM2,
        unit: 'м²',
        source: {
          kind: 'room',
          refId: `${room.id}:areaM2`,
          label: `пом. ${room.no}`,
        },
      });
    }
    if (projectRooms.length > 1) {
      const totalArea = Number(
        projectRooms.reduce((sum, r) => sum + r.areaM2, 0).toFixed(1),
      );
      candidates.push({
        id: `proj:${proj?.id}:roomsAreaSum`,
        label: 'проект · сумма помещений',
        detail: `${projectRooms.length} пом. · ${totalArea} м²`,
        value: totalArea,
        unit: 'м²',
        source: {
          kind: 'project',
          refId: `${proj?.id}:rooms.areaSum`,
          label: 'проект · помещения',
        },
      });
    }
  } else if (unitFamily === 'length') {
    for (const room of projectRooms) {
      candidates.push({
        id: `room:${room.id}:height`,
        label: `пом. ${room.no}`,
        detail: `${room.name} · h = ${room.heightM} м`,
        value: room.heightM,
        unit: 'м',
        source: {
          kind: 'room',
          refId: `${room.id}:heightM`,
          label: `пом. ${room.no}`,
        },
      });
    }
  } else if (unitFamily === 'people') {
    for (const room of projectRooms) {
      if (typeof room.people === 'number' && room.people > 0) {
        candidates.push({
          id: `room:${room.id}:people`,
          label: `пом. ${room.no}`,
          detail: `${room.name} · ${room.people} чел.`,
          value: room.people,
          unit: 'чел.',
          source: {
            kind: 'room',
            refId: `${room.id}:people`,
            label: `пом. ${room.no}`,
          },
        });
      }
    }
    const totalPeople = projectRooms.reduce((sum, r) => sum + (r.people ?? 0), 0);
    if (projectRooms.length > 1 && totalPeople > 0) {
      candidates.push({
        id: `proj:${proj?.id}:roomsPeopleSum`,
        label: 'проект · всего людей',
        detail: `${projectRooms.length} пом. · ${totalPeople} чел.`,
        value: totalPeople,
        unit: 'чел.',
        source: {
          kind: 'project',
          refId: `${proj?.id}:rooms.peopleSum`,
          label: 'проект · помещения',
        },
      });
    }
  } else if (unitFamily === 'pressure') {
    for (const sys of projectSystems) {
      if (sys.pressurePa && sys.pressurePa.value > 0) {
        candidates.push({
          id: `sys:${sys.id}:pressure`,
          label: `система ${sys.tag}`,
          detail: `${sys.pressurePa.value} Па`,
          value: sys.pressurePa.value,
          unit: 'Па',
          source: {
            kind: 'system',
            refId: sys.id,
            label: `система ${sys.tag}`,
          },
        });
      }
    }
  }

  return candidates;
}

/**
 * Resolves the current live value of a bound FieldSource so we can detect source drift (§2.3–2.4)
 * without auto-recalculating.
 */
export function resolveLiveSourceValue(
  source: FieldSource,
  unitFamily: UnitFamily,
  ctx: CalcContext,
): { value: number; latestLabel: string; latestRevision?: number } | null {
  if (!source.refId) return null;

  if (source.kind === 'system') {
    const sys = ctx.systems.find((s) => s.id === source.refId);
    if (!sys) return null;
    if (unitFamily === 'airflow' && sys.airflowM3h) {
      return { value: sys.airflowM3h.value, latestLabel: `система ${sys.tag}` };
    }
    if (unitFamily === 'pressure' && sys.pressurePa) {
      return { value: sys.pressurePa.value, latestLabel: `система ${sys.tag}` };
    }
  }

  if (source.kind === 'calc') {
    const calc = ctx.calculations.find((c) => c.id === source.refId);
    if (!calc) return null;
    const rev = calc.revision ?? 1;
    const progTitle = formatSavedCalcProgramTitle(calc);
    if (unitFamily === 'airflow') {
      return {
        value: calc.airflowM3h,
        latestLabel: `${progTitle} · ред. ${rev}`,
        latestRevision: rev,
      };
    }
    if (unitFamily === 'pressure' && typeof calc.estimatedPressurePa === 'number') {
      return {
        value: calc.estimatedPressurePa,
        latestLabel: `${progTitle} · ред. ${rev}`,
        latestRevision: rev,
      };
    }
  }

  if (source.kind === 'project' && ctx.project) {
    const settings = resolveProjectSettings(ctx.project);
    if (source.refId.endsWith(':climate.winterC')) {
      return { value: settings.climate.winterC, latestLabel: 'проект · климат' };
    }
    if (source.refId.endsWith(':climate.summerB')) {
      return { value: settings.climate.summerB.t, latestLabel: 'проект · климат' };
    }
    if (source.refId.endsWith(':climate.pressureKPa')) {
      return { value: settings.climate.pressureKPa, latestLabel: 'проект · климат' };
    }
    if (source.refId.endsWith(':climate.winterRh')) {
      return { value: deriveClimateRh(settings.climate).winterRh, latestLabel: 'проект · климат' };
    }
    if (source.refId.endsWith(':climate.summerRh')) {
      return { value: deriveClimateRh(settings.climate).summerRh, latestLabel: 'проект · климат' };
    }
    if (source.refId.includes(':indoor.')) {
      const first = Object.values(settings.indoor)[0];
      if (first) {
        return { value: first.tWinter, latestLabel: 'проект · внутренние' };
      }
    }
    if (source.refId.endsWith(':rooms.areaSum')) {
      const projectRooms = ctx.rooms.filter((r) => r.projectId === ctx.project!.id);
      const sum = Number(projectRooms.reduce((a, r) => a + r.areaM2, 0).toFixed(1));
      return { value: sum, latestLabel: 'проект · помещения' };
    }
    if (source.refId.endsWith(':rooms.peopleSum')) {
      const projectRooms = ctx.rooms.filter((r) => r.projectId === ctx.project!.id);
      const sum = projectRooms.reduce((a, r) => a + (r.people ?? 0), 0);
      return { value: sum, latestLabel: 'проект · помещения' };
    }
  }

  if (source.kind === 'room') {
    const [roomId, prop] = source.refId.split(':');
    const room = ctx.rooms.find((r) => r.id === roomId);
    if (!room) return null;
    if (prop === 'areaM2') return { value: room.areaM2, latestLabel: `пом. ${room.no}` };
    if (prop === 'heightM') return { value: room.heightM, latestLabel: `пом. ${room.no}` };
    if (prop === 'people' && typeof room.people === 'number') {
      return { value: room.people, latestLabel: `пом. ${room.no}` };
    }
  }

  return null;
}

/**
 * Compares all linked fields against live project/calc values and returns any drifts.
 * Never mutates fields — preserves TZ-2 §2.4 "nothing auto-recalculates".
 */
export function detectSourceDrifts(
  fields: CalcField[],
  specs: CalcFieldSpec[],
  ctx: CalcContext,
): SourceDrift[] {
  const drifts: SourceDrift[] = [];
  for (const field of fields) {
    if (
      field.source.kind === 'manual' ||
      field.source.kind === 'estimate' ||
      field.source.kind === 'file'
    ) {
      continue;
    }
    const spec = specs.find((s) => s.key === field.key);
    if (!spec) continue;
    const live = resolveLiveSourceValue(field.source, spec.unitFamily, ctx);
    if (!live) continue;
    const currentNum = typeof field.value === 'number' ? field.value : Number(field.value);
    if (!Number.isFinite(currentNum)) continue;
    if (Math.abs(live.value - currentNum) > 0.001) {
      drifts.push({
        fieldKey: field.key,
        fieldLabel: spec.label,
        fromValue: currentNum,
        toValue: live.value,
        unit: spec.unit ?? field.unit ?? '',
        source: {
          ...field.source,
          label: live.latestLabel,
          revision: live.latestRevision ?? field.source.revision,
        },
      });
    }
  }
  return drifts;
}

/**
 * Detaches all references to a deleted/unlinked calculation ID from another calculation's inputs.
 * Per TZ-2 §2.2: "их поля становятся ручными, а значение остаётся".
 */
export function detachFieldSourcesForCalc(
  fields: CalcField[],
  detachedCalcId: string,
): { fields: CalcField[]; detachedCount: number } {
  let detachedCount = 0;
  const next = fields.map((f) => {
    if (f.source.kind === 'calc' && f.source.refId === detachedCalcId) {
      detachedCount += 1;
      return {
        ...f,
        source: { ...MANUAL_SOURCE },
      };
    }
    return f;
  });
  return { fields: next, detachedCount };
}

/**
 * Parses an Excel clipboard block (TSV / semicolon) into typed rows for any CalcTableSpec.
 * Supports Russian commas and shorthand units ("4,5 тыс м3/ч", "3,4 м", etc.).
 */
export function parseCalcTableExcelBlock(
  rawText: string,
  tableSpec: CalcTableSpec,
): { rows: Record<string, string | number>[]; skippedLines: number } {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const rows: Record<string, string | number>[] = [];
  let skippedLines = 0;

  lines.forEach((line, lineIdx) => {
    const cells = line.includes('\t')
      ? line.split('\t').map((c) => c.trim())
      : line.includes(';')
        ? line.split(';').map((c) => c.trim())
        : line.split(',').map((c) => c.trim());

    // Skip obvious header row on first line
    if (lineIdx === 0) {
      const numericCols = tableSpec.columns
        .map((c, idx) => (c.inputKind === 'number' ? idx : -1))
        .filter((i) => i >= 0);
      const looksHeader =
        numericCols.length > 0 &&
        numericCols.every((colIdx) => {
          const cell = cells[colIdx];
          if (!cell) return true;
          return (
            parseFieldInputWithUnits(cell, tableSpec.columns[colIdx].unitFamily) === null
          );
        });
      if (looksHeader) {
        return;
      }
    }

    if (cells.length === 0 || cells.every((c) => !c)) {
      skippedLines += 1;
      return;
    }

    const row: Record<string, string | number> = tableSpec.createEmptyRow(rows.length);
    tableSpec.columns.forEach((col, colIdx) => {
      const rawCell = cells[colIdx];
      if (rawCell === undefined || rawCell === '') return;
      if (col.inputKind === 'number') {
        const parsed = parseFieldInputWithUnits(rawCell, col.unitFamily);
        if (parsed !== null) {
          row[col.key] = parsed;
        }
      } else {
        row[col.key] = rawCell;
      }
    });
    rows.push(row);
  });

  return { rows, skippedLines };
}

function getProjectRuleValue(
  ctx: CalcContext,
  key: string,
  fallback: number,
): { value: number; unit: string; label: string } {
  if (ctx.project) {
    const settings = resolveProjectSettings(ctx.project);
    const rule = settings.rules.find((r) => r.key === key);
    if (rule) {
      return {
        value: rule.value,
        unit: rule.unit,
        label: rule.label || key,
      };
    }
  }
  return { value: fallback, unit: '', label: key };
}

function findCurrentSystem(ctx: CalcContext): HvacSystem | undefined {
  if (!ctx.project) return undefined;
  const projectSystems = ctx.systems.filter((s) => s.projectId === ctx.project!.id);
  return (
    projectSystems.find(
      (s) => s.tag.toLowerCase() === ctx.systemTag.trim().toLowerCase(),
    ) ?? projectSystems[0]
  );
}

function pickStandardSectionForVelocity(
  airflowM3h: number,
  shape: 'round' | 'rectangular',
  maxVelocityMs: number,
): { diameterMm?: number; widthMm?: number; heightMm?: number; label: string } {
  const targetV = Math.max(2.5, maxVelocityMs * 0.88);
  const neededAreaM2 = airflowM3h / (3600 * targetV);

  if (shape === 'round') {
    const d =
      STANDARD_ROUND_DIAMETERS.find((mm) => (Math.PI * (mm / 1000) ** 2) / 4 >= neededAreaM2) ??
      STANDARD_ROUND_DIAMETERS[STANDARD_ROUND_DIAMETERS.length - 1];
    return { diameterMm: d, label: `Ø${d} мм` };
  }

  const pair =
    STANDARD_RECT_SIZES.find(([w, h]) => (w / 1000) * (h / 1000) >= neededAreaM2) ??
    STANDARD_RECT_SIZES[STANDARD_RECT_SIZES.length - 1];
  return { widthMm: pair[0], heightMm: pair[1], label: `${pair[0]}×${pair[1]} мм` };
}

/**
 * Declarative Program Registry (Steps 1.4 & 1.5):
 * 1. Аэродинамика сети (Альтшуль λ + Σζ·Pд + участки и невязки ответвлений)
 * 2. Нагрев и охлаждение воздуха (плотность воздуха и теплоносителя по температуре, гликоль/фреон)
 * 3. Воздухообмен помещений (макс. из 4 критериев: люди, тепло, влага, кратность; до 5 м³/ч; дисбаланс)
 * 4. i-d диаграмма влажного воздуха (Магнус над водой/льдом, Молье, рекуператор, конденсат)
 */
export const CALC_PROGRAMS: CalcProgramDefinition[] = [
  /* ------------------------------------------------------------------------
   * 1. АЭРОДИНАМИКА СЕТИ (Альтшуль + Σζ·Pд + сеть с невязками)
   * ------------------------------------------------------------------------ */
  {
    id: 'aero',
    legacyKind: 'duct',
    title: 'Аэродинамика сети',
    shortTitle: 'Аэродинамика',
    description: 'Формула Альтшуля, местные потери Σζ·Pд, участки и невязки ответвлений.',
    stepNumber: 6,
    fields: [
      {
        key: 'airflowM3h',
        label: 'Расход воздуха L',
        unit: 'м³/ч',
        unitFamily: 'airflow',
        inputKind: 'number',
        defaultValue: 4500,
        placeholder: 'например, 4 500 или 4,5 тыс',
        group: 'Основные параметры',
        required: true,
        suggestProjectValue: (ctx) => {
          const sys = findCurrentSystem(ctx);
          if (sys?.airflowM3h?.value) {
            return {
              value: sys.airflowM3h.value,
              source: {
                kind: 'system',
                refId: sys.id,
                label: `система ${sys.tag}`,
              },
            };
          }
          return null;
        },
      },
      {
        key: 'material',
        label: 'Материал воздуховода',
        unitFamily: 'text',
        inputKind: 'select',
        options: [
          { value: 'steel', label: DUCT_MATERIAL_META.steel.label },
          { value: 'flexible', label: DUCT_MATERIAL_META.flexible.label },
          { value: 'brick', label: DUCT_MATERIAL_META.brick.label },
        ],
        defaultValue: 'steel',
        group: 'Основные параметры',
      },
      {
        key: 'shape',
        label: 'Форма сечения',
        unitFamily: 'text',
        inputKind: 'select',
        options: [
          { value: 'rectangular', label: 'Прямоугольный A×B' },
          { value: 'round', label: 'Круглый ØD' },
        ],
        defaultValue: 'rectangular',
        group: 'Сечение магистрали',
      },
      {
        key: 'widthMm',
        label: 'Ширина A',
        unit: 'мм',
        unitFamily: 'dimension',
        inputKind: 'number',
        defaultValue: 600,
        group: 'Сечение магистрали',
        visibleWhen: (vals) => vals.shape !== 'round',
      },
      {
        key: 'heightMm',
        label: 'Высота B',
        unit: 'мм',
        unitFamily: 'dimension',
        inputKind: 'number',
        defaultValue: 400,
        group: 'Сечение магистрали',
        visibleWhen: (vals) => vals.shape !== 'round',
      },
      {
        key: 'diameterMm',
        label: 'Диаметр ØD',
        unit: 'мм',
        unitFamily: 'dimension',
        inputKind: 'number',
        defaultValue: 500,
        group: 'Сечение магистрали',
        visibleWhen: (vals) => vals.shape === 'round',
      },
      {
        key: 'lengthM',
        label: 'Длина трассы l',
        unit: 'м',
        unitFamily: 'length',
        inputKind: 'number',
        defaultValue: 32,
        group: 'Трасса и потери',
      },
      {
        key: 'sumZeta',
        label: 'Сумма КМС Σζ',
        unit: 'ζ',
        unitFamily: 'zeta',
        inputKind: 'number',
        defaultValue: 2.5,
        placeholder: 'например, 2,5',
        group: 'Трасса и потери',
      },
      {
        key: 'elementsDpPa',
        label: 'Арматура / решётки ΔP',
        unit: 'Па',
        unitFamily: 'pressure',
        inputKind: 'number',
        defaultValue: 85,
        group: 'Трасса и потери',
      },
    ],
    tableSpec: {
      id: 'aero-sections',
      title: 'Таблица участков сети и ответвлений (опционально)',
      hint: 'Вставьте участки из Excel (№ · Ветвь М/О1 · L · Сечение 600×400 · l · Σζ · Параллельно) — посчитаются магистраль и невязки ответвлений.',
      columns: [
        { key: 'no', label: '№', unitFamily: 'text', inputKind: 'text', placeholder: '1', widthClass: 'w-12' },
        { key: 'branch', label: 'Ветвь', unitFamily: 'text', inputKind: 'text', placeholder: 'М / О1', widthClass: 'w-16' },
        { key: 'airflow', label: 'L', unit: 'м³/ч', unitFamily: 'airflow', inputKind: 'number', placeholder: '4 500', widthClass: 'w-24' },
        { key: 'size', label: 'Сечение', unit: 'мм', unitFamily: 'text', inputKind: 'text', placeholder: '600×400', widthClass: 'w-24' },
        { key: 'lengthM', label: 'l', unit: 'м', unitFamily: 'length', inputKind: 'number', placeholder: '14', widthClass: 'w-16' },
        { key: 'sumZeta', label: 'Σζ', unitFamily: 'zeta', inputKind: 'number', placeholder: '1,8', widthClass: 'w-16' },
        { key: 'parallelMain', label: 'Параллельно', unitFamily: 'text', inputKind: 'text', placeholder: '2-3', widthClass: 'w-20' },
      ],
      sampleTsv: `№\tВетвь\tL, м³/ч\tСечение\tl, м\tΣζ\tПараллельно
1\tМ\t4 500\t600×400\t12\t1,4\t
2\tМ\t2 800\t500×300\t14\t1,8\t
3\tМ\t1 400\t400×250\t10\t2,1\t
4\tО1\t1 700\t400×250\t8\t1,6\t2-3`,
      createEmptyRow: (idx) => ({
        no: String(idx + 1),
        branch: idx < 2 ? 'М' : 'О1',
        airflow: 2500,
        size: '500×300',
        lengthM: 10,
        sumZeta: 1.5,
        parallelMain: idx >= 2 ? '2' : '',
      }),
    },
    compute: (values, tableRows, ctx): CalcComputeResult => {
      const airflow = Number(values.airflowM3h);
      const shape = values.shape === 'round' ? 'round' : 'rectangular';
      const material: DuctMaterial =
        values.material === 'flexible' || values.material === 'brick'
          ? values.material
          : 'steel';
      const widthMm = Number(values.widthMm) || 600;
      const heightMm = Number(values.heightMm) || 400;
      const diameterMm = Number(values.diameterMm) || 500;
      const lengthM = Number(values.lengthM);
      const sumZeta =
        values.sumZeta !== undefined && values.sumZeta !== null && values.sumZeta !== ''
          ? Number(values.sumZeta)
          : 2.5;
      const elementsDpPa =
        values.elementsDpPa !== undefined && values.elementsDpPa !== null && values.elementsDpPa !== ''
          ? Math.max(0, Number(values.elementsDpPa) || 0)
          : 0;

      if (!Number.isFinite(airflow) || airflow <= 0) {
        return {
          outputs: [],
          formulas: [],
          ruleChecks: [],
          assumptions: [],
          summary: 'Укажите положительный расход воздуха L',
          details: {},
          airflowM3h: 0,
          error: 'Расход воздуха L должен быть больше 0 м³/ч.',
        };
      }

      const res = calculateDuctSizing({
        airflowM3h: airflow,
        shape,
        diameterMm,
        widthMm,
        heightMm,
        lengthM: Number.isFinite(lengthM) ? Math.max(0, lengthM) : 0,
        sumZeta: Number.isFinite(sumZeta) ? Math.max(0, sumZeta) : 2.5,
        material,
      });

      const reserveRule = getProjectRuleValue(ctx, 'reserve_pressure', 10);
      const vMainRule = getProjectRuleValue(ctx, 'v_main', 6.5);
      const imbalanceRule = getProjectRuleValue(ctx, 'imbalance_max', 10);

      // Optional multi-section network evaluation
      const validSectionInputs: AeroSectionInput[] = tableRows
        .filter((r) => String(r.size ?? '').trim().length > 0 && Number(r.airflow) > 0)
        .map((r, i) => ({
          no: String(r.no ?? i + 1),
          branch: String(r.branch ?? 'М'),
          airflowM3h: Number(r.airflow) || 0,
          sizeStr: String(r.size ?? ''),
          lengthM: Math.max(0, Number(r.lengthM) || 0),
          sumZeta: Math.max(0, Number(r.sumZeta) || 0),
          parallelMain: String(r.parallelMain ?? ''),
        }));

      const hasMultiSection = validSectionInputs.length > 0;
      const aeroNetwork = hasMultiSection
        ? calculateAeroNetwork({
            sections: validSectionInputs,
            elementsDpPa,
            material,
            reservePct: reserveRule.value,
          })
        : undefined;

      const networkNetPa = aeroNetwork
        ? Math.round(aeroNetwork.totalNetworkPa)
        : Math.round(res.estimatedNetworkPressurePa + elementsDpPa);
      const pressureWithReservePa = aeroNetwork
        ? aeroNetwork.pressureWithReservePa
        : Math.round(networkNetPa * (1 + reserveRule.value / 100));
      const effectiveAirflow = aeroNetwork?.maxMainAirflowM3h || airflow;
      const effectiveVelocityMs = (aeroNetwork && aeroNetwork.maxMainVelocityMs > 0) ? aeroNetwork.maxMainVelocityMs : res.actualVelocityMs;

      const velocityStatus: CalcRuleCheck['status'] =
        effectiveVelocityMs > vMainRule.value
          ? 'fail'
          : effectiveVelocityMs < 2.2
            ? 'warn'
            : 'ok';

      const suggested = pickStandardSectionForVelocity(airflow, shape, vMainRule.value);

      const ruleChecks: CalcRuleCheck[] = [
        {
          id: 'rule-v-main',
          ruleKey: 'v_main',
          ruleLabel: `Скорость в магистрали ≤ ${vMainRule.value} м/с`,
          status: velocityStatus,
          message:
            velocityStatus === 'fail'
              ? `Факт. ${effectiveVelocityMs} м/с превышает предел проекта (${vMainRule.value} м/с).`
              : velocityStatus === 'warn'
                ? `Факт. ${effectiveVelocityMs} м/с — ниже оптимального диапазона (2,2–${vMainRule.value} м/с).`
                : `Факт. ${effectiveVelocityMs} м/с — в пределах правила проекта.`,
          fixLabel: velocityStatus !== 'ok' ? `Взять сечение ${suggested.label}` : undefined,
          fixPatch:
            velocityStatus !== 'ok'
              ? shape === 'round'
                ? { diameterMm: suggested.diameterMm! }
                : { widthMm: suggested.widthMm!, heightMm: suggested.heightMm! }
              : undefined,
        },
        {
          id: 'rule-reserve-p',
          ruleKey: 'reserve_pressure',
          ruleLabel: `Запас по напору вентилятора +${reserveRule.value} %`,
          status: 'ok',
          message: `Учтён автоматически: ${networkNetPa} Па → ${pressureWithReservePa} Па.`,
        },
      ];

      if (aeroNetwork && aeroNetwork.imbalances.length > 0) {
        for (const imb of aeroNetwork.imbalances) {
          const exceeded = Math.abs(imb.imbalancePct) > imbalanceRule.value;
          ruleChecks.push({
            id: `rule-imb-${imb.branch}`,
            ruleKey: 'imbalance_max',
            ruleLabel: `Невязка ветви ${imb.branch} (уч. ${imb.parallelMain}) ≤ ${imbalanceRule.value} %`,
            status: exceeded ? 'warn' : 'ok',
            message: exceeded
              ? `Невязка ${imb.imbalancePct} % (${imb.mainPa} Па против ${imb.branchPa} Па) — требуется дроссель-клапан или корректировка сечения.`
              : `Невязка ${imb.imbalancePct} % — в пределах допуска.`,
          });
        }
      }

      const formulas: CalcFormulaTrace[] = [
        {
          id: 'f-velocity',
          title: 'Скорость воздуха v и число Рейнольдса Re',
          expression: 'v = L / (3600 · F); Re = v · dэ / ν',
          substituted: `${airflow.toLocaleString('ru-RU')} / (3600 · ${ru(res.crossSectionM2)}); Re = ${res.reynolds.toLocaleString('ru-RU')}`,
          resultText: `${ru(res.actualVelocityMs)} м/с (Pд = ${ru(res.dynamicPressurePa)} Па)`,
          note:
            shape === 'rectangular'
              ? `F = ${ru(widthMm / 1000, 2)} × ${ru(heightMm / 1000, 2)} = ${ru(res.crossSectionM2)} м², dэ = 2ab/(a+b) = ${res.equivalentDiameterMm} мм`
              : `F = π·(${ru(diameterMm / 1000, 3)})²/4 = ${ru(res.crossSectionM2)} м², dэ = ${res.equivalentDiameterMm} мм`,
        },
        {
          id: 'f-friction',
          title: 'Коэффициент трения λ (Альтшуль) и удельные потери R',
          expression: 'λ = 0,11 · (Δ/dэ + 68/Re)^0,25; R = (λ / dэ) · Pд',
          substituted: `λ = ${ru(res.lambda)} (Δ = ${res.roughnessMm} мм); R = (${ru(res.lambda)} / ${ru(res.equivalentDiameterMm / 1000, 3)}) · ${ru(res.dynamicPressurePa)}`,
          resultText: `${ru(res.specificFrictionPaPerM)} Па/м (R·l = ${ru(res.frictionTotalPa)} Па)`,
          note: `${DUCT_MATERIAL_META[material].label}, воздух 20 °C (ρ = 1,2 кг/м³, ν = 15,06·10⁻⁶ м²/с).`,
        },
        {
          id: 'f-local',
          title: 'Местные потери Z и итоговый напор Pсв',
          expression: 'Z = Σζ · Pд; Pсв = (R·l + Z + ΣΔPэл) · (1 + запас)',
          substituted: aeroNetwork
            ? `Магистраль по участкам: ${aeroNetwork.mainSectionsPa} Па + элементы ${aeroNetwork.elementsPa} Па → × ${ru(1 + reserveRule.value / 100, 2)}`
            : `Z = ${sumZeta} · ${ru(res.dynamicPressurePa)} = ${ru(res.localLossPa)} Па; (${ru(res.frictionTotalPa)} + ${ru(res.localLossPa)} + ${elementsDpPa}) · ${ru(1 + reserveRule.value / 100, 2)}`,
          resultText: `${pressureWithReservePa} Па (сеть ${networkNetPa} Па)`,
        },
      ];

      const outputs: CalcOutputMetric[] = [
        {
          key: 'actualVelocityMs',
          label: 'Скорость воздуха v',
          value: effectiveVelocityMs,
          formatted: String(effectiveVelocityMs).replace('.', ','),
          unit: 'м/с',
          primary: true,
          formulaId: 'f-velocity',
          verdict: velocityStatus,
        },
        {
          key: 'pressureWithReservePa',
          label: `Напор Pсв (+${reserveRule.value} %)`,
          value: pressureWithReservePa,
          formatted: pressureWithReservePa.toLocaleString('ru-RU'),
          unit: 'Па',
          primary: true,
          formulaId: 'f-local',
        },
        {
          key: 'specificFrictionPaPerM',
          label: 'Удельные потери R',
          value: res.specificFrictionPaPerM,
          formatted: String(res.specificFrictionPaPerM).replace('.', ','),
          unit: 'Па/м',
          formulaId: 'f-friction',
        },
        {
          key: 'localLossPa',
          label: 'Местные потери Z',
          value: res.localLossPa,
          formatted: String(res.localLossPa).replace('.', ','),
          unit: 'Па',
          formulaId: 'f-local',
        },
      ];

      const sectionLabel =
        shape === 'round'
          ? `Ø${diameterMm} мм`
          : `${widthMm}×${heightMm} мм (dэ ${res.equivalentDiameterMm} мм)`;

      return {
        outputs,
        formulas,
        ruleChecks,
        assumptions: [
          `Формула Альтшуля: λ = ${res.lambda}, шероховатость Δ = ${res.roughnessMm} мм, Re = ${res.reynolds.toLocaleString('ru-RU')}.`,
          `Местные потери Z = Σζ · Pд (Σζ = ${sumZeta}, Pд = ${res.dynamicPressurePa} Па).`,
          `Запас по напору принят +${reserveRule.value} % по правилам проекта.`,
        ],
        summary: `v = ${effectiveVelocityMs} м/с · R = ${res.specificFrictionPaPerM} Па/м · Pсв = ${pressureWithReservePa} Па`,
        details: {
          'Сечение': sectionLabel,
          'Скорость': `${effectiveVelocityMs} м/с`,
          'λ (Альтшуль)': String(res.lambda),
          'Удельные потери R': `${res.specificFrictionPaPerM} Па/м`,
          'Сеть ΔP': `${networkNetPa} Па`,
          'Напор с запасом Pсв': `${pressureWithReservePa} Па`,
        },
        airflowM3h: effectiveAirflow,
        estimatedPressurePa: pressureWithReservePa,
        systemExport: {
          airflowM3h: effectiveAirflow,
          pressurePa: pressureWithReservePa,
        },
        aeroNetwork,
      };
    },
  },

  /* ------------------------------------------------------------------------
   * 2. НАГРЕВ И ОХЛАЖДЕНИЕ ВОЗДУХА (ρ по температуре, гликоль/фреон, ошибка вместо 0)
   * ------------------------------------------------------------------------ */
  {
    id: 'heatCool',
    legacyKind: 'heater',
    title: 'Нагрев и охлаждение воздуха',
    shortTitle: 'Нагрев / охлаждение',
    description: 'Мощность Q с плотностью воздуха по температуре, расход воды или гликоля Gw.',
    stepNumber: 5,
    fields: [
      {
        key: 'mode',
        label: 'Процесс обработки',
        unitFamily: 'text',
        inputKind: 'select',
        options: [
          { value: 'heating', label: 'Нагрев (калорифер)' },
          { value: 'cooling', label: 'Охлаждение (воздухоохладитель)' },
        ],
        defaultValue: 'heating',
        group: 'Воздушный тракт',
      },
      {
        key: 'airflowM3h',
        label: 'Расход воздуха L',
        unit: 'м³/ч',
        unitFamily: 'airflow',
        inputKind: 'number',
        defaultValue: 4500,
        placeholder: 'например, 4 500 или 4,5 тыс',
        group: 'Воздушный тракт',
        required: true,
        suggestProjectValue: (ctx) => {
          const sys = findCurrentSystem(ctx);
          if (sys?.airflowM3h?.value) {
            return {
              value: sys.airflowM3h.value,
              source: {
                kind: 'system',
                refId: sys.id,
                label: `система ${sys.tag}`,
              },
            };
          }
          return null;
        },
      },
      {
        key: 'airflowBasis',
        label: 'Расход L задан для воздуха',
        unitFamily: 'text',
        inputKind: 'select',
        options: [
          { value: 'standard', label: '20 °C (ρ ≈ 1,2 кг/м³) — как в воздухообмене и i-d' },
          { value: 'inlet', label: 'при температуре на входе tвх' },
          { value: 'mean', label: 'при средней температуре (как в ранних расчётах)' },
        ],
        defaultValue: 'standard',
        group: 'Воздушный тракт',
      },
      {
        key: 'outdoorTempC',
        label: 'Температура на входе tвх',
        unit: '°C',
        unitFamily: 'temp',
        inputKind: 'number',
        defaultValue: -19,
        group: 'Температуры воздуха',
        suggestProjectValue: (ctx) => {
          if (!ctx.project) return null;
          const settings = resolveProjectSettings(ctx.project);
          return {
            value: settings.climate.winterC,
            source: {
              kind: 'project',
              refId: `${ctx.project.id}:climate.winterC`,
              label: 'проект · климат',
            },
          };
        },
      },
      {
        key: 'supplyTempC',
        label: 'Температура на выходе tвых',
        unit: '°C',
        unitFamily: 'temp',
        inputKind: 'number',
        defaultValue: 18,
        group: 'Температуры воздуха',
        suggestProjectValue: (ctx) => {
          if (!ctx.project) return null;
          const settings = resolveProjectSettings(ctx.project);
          const first = Object.entries(settings.indoor)[0];
          if (!first) return null;
          return {
            value: first[1].tWinter,
            source: {
              kind: 'project',
              refId: `${ctx.project.id}:indoor.${first[0]}.tWinter`,
              label: 'проект · внутренние',
            },
          };
        },
      },
      {
        key: 'coolantPreset',
        label: 'Теплоноситель / хладоноситель',
        unitFamily: 'text',
        inputKind: 'select',
        options: [
          { value: 'water_95_70', label: 'Вода 95/70 °C' },
          { value: 'water_80_60', label: 'Вода 80/60 °C' },
          { value: 'water_70_50', label: 'Вода 70/50 °C' },
          { value: 'water_cool_7_12', label: 'Холодная вода 7/12 °C' },
          { value: 'water_custom', label: 'Вода (свой график)' },
          { value: 'eg_30', label: 'Этиленгликоль 30 %' },
          { value: 'eg_40', label: 'Этиленгликоль 40 %' },
          { value: 'pg_40', label: 'Пропиленгликоль 40 %' },
          { value: 'freon', label: 'Фреон (DX-испаритель)' },
        ],
        defaultValue: 'water_95_70',
        group: 'Теплоноситель',
      },
      {
        key: 'waterSupplyC',
        label: 'Подача t1',
        unit: '°C',
        unitFamily: 'temp',
        inputKind: 'number',
        defaultValue: 95,
        group: 'Теплоноситель',
        visibleWhen: (vals) => vals.coolantPreset !== 'freon',
      },
      {
        key: 'waterReturnC',
        label: 'Обратка t2',
        unit: '°C',
        unitFamily: 'temp',
        inputKind: 'number',
        defaultValue: 70,
        group: 'Теплоноситель',
        visibleWhen: (vals) => vals.coolantPreset !== 'freon',
      },
    ],
    compute: (values, _tableRows, ctx): CalcComputeResult => {
      const toFiniteNum = (v: string | number | null | undefined): number => {
        if (v === null || v === undefined || v === '') return NaN;
        const n = Number(v);
        return Number.isFinite(n) ? n : NaN;
      };
      const mode: 'heating' | 'cooling' =
        values.mode === 'cooling' ? 'cooling' : 'heating';
      const airflow = toFiniteNum(values.airflowM3h);
      const tIn = toFiniteNum(values.outdoorTempC);
      const tOut = toFiniteNum(values.supplyTempC);
      const coolantPreset = (
        typeof values.coolantPreset === 'string' && values.coolantPreset
          ? values.coolantPreset
          : 'water_95_70'
      ) as CoolantPresetId;
      const wSup = toFiniteNum(values.waterSupplyC);
      const wRet = toFiniteNum(values.waterReturnC);
      // Расчёты, сохранённые до появления поля, считались по средней температуре — не меняем их числа.
      const densityBasis: 'standard' | 'inlet' | 'mean' =
        values.airflowBasis === 'standard' || values.airflowBasis === 'inlet' ? values.airflowBasis : 'mean';
      const baroKPa = ctx.project
        ? resolveProjectSettings(ctx.project).climate.pressureKPa
        : 101.325;

      const res = calculateAirHeater({
        airflowM3h: airflow,
        outdoorTempC: tIn,
        supplyTempC: tOut,
        waterSupplyC: wSup,
        waterReturnC: wRet,
        mode,
        coolantPreset,
        baroKPa,
        densityBasis,
      });

      if (res.error) {
        return {
          outputs: [],
          formulas: [],
          ruleChecks: [],
          assumptions: [],
          summary: res.error,
          details: {},
          airflowM3h: Number.isFinite(airflow) ? airflow : 0,
          error: res.error,
        };
      }

      const reserveRule = getProjectRuleValue(ctx, 'reserve_power', 10);
      const powerWithReserveKw = Number(
        (res.thermalPowerKw * (1 + reserveRule.value / 100)).toFixed(2),
      );
      const coolantMeta = getCoolantProperties(coolantPreset, (wSup + wRet) / 2);
      const coolantDeltaRaw = Math.abs(wSup - wRet);
      const coolantDelta = Number(coolantDeltaRaw.toFixed(1));
      const waterFlowWithReserve =
        res.isDx || coolantDeltaRaw <= 1e-6
          ? 0
          : Number(
              (
                ((powerWithReserveKw / (res.coolantCpKjKgK * coolantDeltaRaw)) /
                  res.coolantDensityKgM3) *
                3600
              ).toFixed(3),
            );

      const freezeRisk =
        mode === 'heating' &&
        !coolantMeta.isDx &&
        !coolantMeta.isGlycol &&
        tIn < 0 &&
        wRet < 25;

      const ruleChecks: CalcRuleCheck[] = [
        {
          id: 'rule-freeze',
          ruleKey: 'freeze_protection',
          ruleLabel:
            mode === 'heating'
              ? 'Защита от замораживания калорифера (t2 ≥ 25 °C)'
              : 'Режим холодоносителя',
          status: freezeRisk ? 'fail' : 'ok',
          message: freezeRisk
            ? `Обратка воды ${wRet} °C при tвх = ${tIn} °C — риск размораживания теплообменника.`
            : coolantMeta.isDx
              ? 'Прямое испарение (DX) — расчёт водяного контура не требуется.'
              : coolantMeta.isGlycol
                ? `${coolantMeta.label} (${wSup}/${wRet} °C) защищён от замерзания.`
                : `График ${wSup}/${wRet} °C корректен для tвх = ${tIn} °C.`,
          fixLabel: freezeRisk ? 'Установить график 95/70 °C' : undefined,
          fixPatch: freezeRisk
            ? { coolantPreset: 'water_95_70', waterSupplyC: 95, waterReturnC: 70 }
            : undefined,
        },
        {
          id: 'rule-power-reserve',
          ruleKey: 'reserve_power',
          ruleLabel: `Запас по мощности +${reserveRule.value} %`,
          status: 'ok',
          message: `Чистая ${res.thermalPowerKw} кВт → с запасом ${powerWithReserveKw} кВт.`,
        },
      ];

      const avgAirT = Number(((tIn + tOut) / 2).toFixed(1));
      const densityTempC = densityBasis === 'standard' ? 20 : densityBasis === 'inlet' ? tIn : avgAirT;
      const densityBasisText =
        densityBasis === 'standard'
          ? 'воздуха 20 °C'
          : densityBasis === 'inlet'
            ? `воздуха на входе (${tIn} °C)`
            : `воздуха при средней температуре (${avgAirT} °C)`;
      const formulas: CalcFormulaTrace[] = [
        {
          id: 'f-heat-mass',
          title: 'Плотность воздуха ρ и массовый расход Gв',
          expression: 'ρ = p / (R·(t + 273,15)); Gв = L · ρ / 3600',
          substituted: `t = ${densityTempC} °C (расход L задан для ${densityBasisText}), p = ${baroKPa} кПа → ρ = ${res.airDensityKgM3} кг/м³; Gв = ${airflow.toLocaleString('ru-RU')} · ${res.airDensityKgM3} / 3600`,
          resultText: `${res.massFlowKgPerS} кг/с`,
        },
        {
          id: 'f-heat-q',
          title: mode === 'heating' ? 'Тепловая мощность нагрева Q' : 'Явная мощность охлаждения Q',
          expression: 'Q = Gв · c · |tвых − tвх|',
          substituted: `${res.massFlowKgPerS} · 1,005 · ${res.deltaTempC}`,
          resultText: `${res.thermalPowerKw} кВт (с запасом +${reserveRule.value}%: ${powerWithReserveKw} кВт)`,
          note:
            mode === 'cooling'
              ? 'Явное охлаждение без скрытой теплоты. Для учёта осушения используйте программу «i-d диаграмма».'
              : undefined,
        },
        ...(res.isDx
          ? []
          : [
              {
                id: 'f-heat-gw',
                title: `Расход теплоносителя (${coolantMeta.label})`,
                expression: 'G = Qзап / (cж · Δtж · ρж) · 3600',
                substituted: `${powerWithReserveKw} / (${res.coolantCpKjKgK} · ${coolantDelta} · ${res.coolantDensityKgM3}) · 3600`,
                resultText: `${waterFlowWithReserve} м³/ч`,
                note: `Свойства при tср = ${((wSup + wRet) / 2).toFixed(1)} °C: ρж = ${res.coolantDensityKgM3} кг/м³, cж = ${res.coolantCpKjKgK} кДж/(кг·К).`,
              },
            ]),
      ];

      const outputs: CalcOutputMetric[] = [
        {
          key: 'powerWithReserveKw',
          label: `Мощность Q (+${reserveRule.value} %)`,
          value: powerWithReserveKw,
          formatted: String(powerWithReserveKw).replace('.', ','),
          unit: 'кВт',
          primary: true,
          formulaId: 'f-heat-q',
        },
        ...(res.isDx
          ? [
              {
                key: 'massFlowKgPerS',
                label: 'Массовый расход Gв',
                value: res.massFlowKgPerS,
                formatted: String(res.massFlowKgPerS).replace('.', ','),
                unit: 'кг/с',
                primary: true,
                formulaId: 'f-heat-mass',
              },
            ]
          : [
              {
                key: 'waterFlowWithReserve',
                label: coolantMeta.isGlycol ? 'Расход гликоля G' : 'Расход воды Gw',
                value: waterFlowWithReserve,
                formatted: String(waterFlowWithReserve).replace('.', ','),
                unit: 'м³/ч',
                primary: true,
                formulaId: 'f-heat-gw',
                verdict: freezeRisk ? ('fail' as const) : ('ok' as const),
              },
            ]),
        {
          key: 'thermalPowerKw',
          label: 'Чистая мощность Q',
          value: res.thermalPowerKw,
          formatted: String(res.thermalPowerKw).replace('.', ','),
          unit: 'кВт',
          formulaId: 'f-heat-q',
        },
        {
          key: 'airDensityKgM3',
          label: 'Плотность воздуха ρ',
          value: res.airDensityKgM3,
          formatted: String(res.airDensityKgM3).replace('.', ','),
          unit: 'кг/м³',
          formulaId: 'f-heat-mass',
        },
      ];

      return {
        outputs,
        formulas,
        ruleChecks,
        assumptions: [
          `Расход L задан для ${densityBasisText}: ρ = ${res.airDensityKgM3} кг/м³ при p = ${baroKPa} кПа.`,
          res.isDx
            ? 'Хладагент: фреон (прямое испарение).'
            : `${coolantMeta.label}: ρж = ${res.coolantDensityKgM3} кг/м³, cж = ${res.coolantCpKjKgK} кДж/(кг·К).`,
          `Учтён запас по мощности +${reserveRule.value} % из правил проекта.`,
        ],
        summary: `${mode === 'heating' ? 'Нагрев' : 'Охлаждение'} Q = ${powerWithReserveKw} кВт · ${tIn}→${tOut} °C${
          res.isDx ? ' · Фреон DX' : ` · ${wSup}/${wRet} (${waterFlowWithReserve} м³/ч)`
        }`,
        details: {
          'Режим': mode === 'heating' ? 'Нагрев' : 'Охлаждение',
          'Расход воздуха': `${airflow.toLocaleString('ru-RU')} м³/ч`,
          'Плотность воздуха ρ': `${res.airDensityKgM3} кг/м³`,
          'Мощность с запасом': `${powerWithReserveKw} кВт`,
          ...(res.isDx
            ? { 'Хладагент': 'Фреон DX' }
            : { 'Расход теплоносителя': `${waterFlowWithReserve} м³/ч` }),
        },
        airflowM3h: airflow,
        thermalPowerKw: powerWithReserveKw,
        systemExport:
          mode === 'heating'
            ? { airflowM3h: airflow, heatKw: powerWithReserveKw }
            : { airflowM3h: airflow, coolKw: powerWithReserveKw },
      };
    },
  },

  /* ------------------------------------------------------------------------
   * 3. ВОЗДУХООБМЕН ПОМЕЩЕНИЙ (макс. из 4 критериев, до 5 м³/ч, дисбаланс систем)
   * ------------------------------------------------------------------------ */
  {
    id: 'airExchange',
    legacyKind: 'room',
    title: 'Воздухообмен помещений',
    shortTitle: 'Воздухообмен',
    description: 'Наибольшее из: люди, теплоизбытки, влагоизбытки, кратность (округление до 5 м³/ч).',
    stepNumber: 3,
    fields: [
      {
        key: 'normPerPersonM3h',
        label: 'Норма на 1 чел.',
        unit: 'м³/ч',
        unitFamily: 'airflow',
        inputKind: 'number',
        defaultValue: 60,
        group: 'Нормы и расчётные перепады',
      },
      {
        key: 'defaultAch',
        label: 'Базовая кратность',
        unit: '1/ч',
        unitFamily: 'ach',
        inputKind: 'number',
        defaultValue: 3.0,
        group: 'Нормы и расчётные перепады',
      },
      {
        key: 'deltaTC',
        label: 'Перепад Δt (tуд − tпр)',
        unit: 'К',
        unitFamily: 'temp',
        inputKind: 'number',
        defaultValue: 6,
        group: 'Нормы и расчётные перепады',
      },
      {
        key: 'deltaDGkg',
        label: 'Перепад Δd (dуд − dпр)',
        unit: 'г/кг',
        unitFamily: 'ratio',
        inputKind: 'number',
        defaultValue: 4,
        group: 'Нормы и расчётные перепады',
      },
    ],
    tableSpec: {
      id: 'air-exchange-rooms',
      title: 'Помещения для расчёта воздухообмена',
      hint: 'Вставьте строки из Excel (№ · Помещение · Системы · F · h · Люди · Qизб Вт · Wвл г/ч · Кр.пр · Кр.выт) или подставьте экспликацию проекта.',
      columns: [
        { key: 'no', label: '№', unitFamily: 'text', inputKind: 'text', placeholder: '201', widthClass: 'w-12' },
        { key: 'name', label: 'Помещение', unitFamily: 'text', inputKind: 'text', placeholder: 'Офис open-space' },
        { key: 'systems', label: 'Системы', unitFamily: 'text', inputKind: 'text', placeholder: 'П1 / В1', widthClass: 'w-20' },
        { key: 'areaM2', label: 'F', unit: 'м²', unitFamily: 'area', inputKind: 'number', placeholder: '160', widthClass: 'w-16' },
        { key: 'heightM', label: 'h', unit: 'м', unitFamily: 'length', inputKind: 'number', placeholder: '3,4', widthClass: 'w-14' },
        { key: 'people', label: 'Люди', unitFamily: 'people', inputKind: 'number', placeholder: '24', widthClass: 'w-14' },
        { key: 'heatW', label: 'Qизб', unit: 'Вт', unitFamily: 'watts', inputKind: 'number', placeholder: '4200', widthClass: 'w-20' },
        { key: 'moistureGh', label: 'Wвл', unit: 'г/ч', unitFamily: 'moisture', inputKind: 'number', placeholder: '0', widthClass: 'w-16' },
        { key: 'ach', label: 'Кр.пр', unitFamily: 'ach', inputKind: 'number', placeholder: '3', widthClass: 'w-14' },
        { key: 'exhaustAch', label: 'Кр.выт', unitFamily: 'ach', inputKind: 'number', placeholder: '3', widthClass: 'w-14' },
      ],
      sampleTsv: `№\tПомещение\tСистемы\tF, м²\th, м\tЛюди\tQизб, Вт\tWвл, г/ч\tКр.пр\tКр.выт
201\tОфис open-space\tП1 / В1\t180\t3,4\t32\t4800\t1200\t2,5\t2,5
202\tПереговорная\tП1 / В1\t42\t3,4\t14\t2100\t600\t4\t4
203\tСанузел\t— / В2\t18\t3,0\t0\t0\t900\t0\t8`,
      createEmptyRow: (idx) => ({
        no: String(201 + idx),
        name: `Помещение ${201 + idx}`,
        systems: 'П1 / В1',
        areaM2: 60,
        heightM: 3.2,
        people: 8,
        heatW: 1500,
        moistureGh: 0,
        ach: 3,
        exhaustAch: 0,
      }),
      buildFromProject: (ctx) => {
        if (!ctx.project) return null;
        const projRooms = ctx.rooms.filter((r) => r.projectId === ctx.project!.id);
        if (projRooms.length === 0) return null;
        const settings = resolveProjectSettings(ctx.project);
        return {
          rows: projRooms.map((r) => {
            const preset = settings.indoor[r.type];
            const roomMoistureRaw = (r as { moistureGh?: { value?: number } | number }).moistureGh;
            const roomMoistureGh =
              typeof roomMoistureRaw === 'number'
                ? roomMoistureRaw
                : roomMoistureRaw?.value ?? 0;
            return {
              no: r.no,
              name: r.name,
              systems: r.systems.length > 0 ? r.systems.join(' / ') : 'П1 / В1',
              areaM2: r.areaM2,
              heightM: r.heightM,
              people: r.people ?? 0,
              heatW: r.heatGainW?.value ?? 0,
              moistureGh: roomMoistureGh,
              ach: preset?.airChangesIn ?? 3,
              exhaustAch: preset?.airChangesOut ?? 0,
            };
          }),
          source: {
            kind: 'project',
            refId: `${ctx.project.id}:rooms`,
            label: `проект · помещения (${projRooms.length})`,
          },
        };
      },
    },
    compute: (values, tableRows, ctx): CalcComputeResult => {
      const normPerPerson = Number(values.normPerPersonM3h) || 60;
      const defaultAch = Number(values.defaultAch) || 3;
      const deltaTC = Number(values.deltaTC) || 6;
      const deltaDGkg = Number(values.deltaDGkg) || 4;

      if (tableRows.length === 0) {
        return {
          outputs: [],
          formulas: [],
          ruleChecks: [],
          assumptions: [],
          summary: 'Нет помещений для расчёта',
          details: {},
          airflowM3h: 0,
          error: 'Добавьте хотя бы одно помещение, подставьте из проекта или вставьте из Excel.',
        };
      }

      let totalVolume = 0;
      let totalSupply = 0;
      let totalExhaust = 0;
      let totalByPeople = 0;
      let totalByHeat = 0;
      let totalByMoisture = 0;
      let totalByAch = 0;

      const sysTotals = new Map<string, number>();
      const breakdownRooms: AirExchangeBreakdown['rooms'] = [];
      let restroomOverflowWarn = false;

      for (const row of tableRows) {
        const area = Number(row.areaM2) || 0;
        const height = Number(row.heightM) || 3;
        const people = Number(row.people) || 0;
        const heatW = Number(row.heatW) || 0;
        const moistureGh = Number(row.moistureGh) || 0;
        const ach =
          row.ach !== undefined && row.ach !== '' ? Number(row.ach) || 0 : defaultAch;
        const exhaustAch = Number(row.exhaustAch) || 0;
        const systemsRaw = String(row.systems ?? 'П1 / В1');
        const parts = systemsRaw.split('/').map((s) => s.trim());
        let rawSup = parts[0] ?? '';
        let rawExh = parts[1] ?? '';
        if (parts.length === 1 && /^(?:ВЕ|ДУ|В)/i.test(rawSup)) {
          rawExh = rawSup;
          rawSup = '';
        }
        const hasSupply = Boolean(rawSup && rawSup !== '—' && rawSup !== '-');
        const hasExhaust = Boolean(rawExh && rawExh !== '—' && rawExh !== '-');

        const r = calculateRoomAirExchange({
          areaM2: area,
          heightM: height,
          achRate: hasSupply ? ach : 0,
          exhaustAchRate: exhaustAch,
          peopleCount: hasSupply ? people : 0,
          normPerPersonM3h: normPerPerson,
          heatGainsW: hasSupply ? heatW : 0,
          deltaTC,
          moistureGainsGh: hasSupply ? moistureGh : 0,
          deltaDGkg,
        });

        const supplyM3h = hasSupply ? r.supplyRoundedM3h : 0;
        const exhaustM3h = hasExhaust
          ? exhaustAch > 0
            ? ceilTo5(r.volumeM3 * exhaustAch)
            : hasSupply
              ? r.supplyRoundedM3h
              : ach > 0
                ? ceilTo5(r.volumeM3 * ach)
                : 0
          : 0;

        totalVolume += r.volumeM3;
        totalSupply += supplyM3h;
        totalExhaust += exhaustM3h;
        totalByPeople += r.byPeopleM3h;
        totalByHeat += r.byHeatM3h;
        totalByMoisture += r.byMoistureM3h;
        totalByAch += r.byAchM3h;

        if (hasSupply && supplyM3h > 0) {
          sysTotals.set(rawSup, (sysTotals.get(rawSup) ?? 0) + supplyM3h);
        }
        if (hasExhaust && exhaustM3h > 0) {
          sysTotals.set(rawExh, (sysTotals.get(rawExh) ?? 0) + exhaustM3h);
        }

        const roomNameLower = String(row.name ?? '').toLowerCase();
        if (
          (roomNameLower.includes('санузел') || roomNameLower.includes('с/у')) &&
          exhaustM3h > 0 &&
          supplyM3h > exhaustM3h
        ) {
          restroomOverflowWarn = true;
        }

        breakdownRooms.push({
          no: String(row.no ?? ''),
          name: String(row.name ?? 'Помещение'),
          systems: systemsRaw,
          volumeM3: r.volumeM3,
          supplyM3h,
          exhaustM3h,
          governingLabel: hasSupply ? r.governingLabel : 'вытяжка по кратности',
        });
      }

      const reserveFlow = getProjectRuleValue(ctx, 'reserve_flow', 5);
      const imbalanceLimit = getProjectRuleValue(ctx, 'imbalance_max', 10);
      const totalWithReserve = ceilTo5(totalSupply * (1 + reserveFlow.value / 100));
      totalVolume = Number(totalVolume.toFixed(1));

      const bySystem = Array.from(sysTotals.entries()).map(([tag, airflowM3h]) => ({
        tag,
        airflowM3h,
      }));

      const ruleChecks: CalcRuleCheck[] = [
        {
          id: 'rule-norm-people',
          ruleKey: 'per_person_norm',
          ruleLabel: 'Санитарная норма наружного воздуха ≥ 60 м³/ч (СП 60)',
          status: normPerPerson < 40 ? 'warn' : 'ok',
          message:
            normPerPerson < 40
              ? `Задана пониженная норма ${normPerPerson} м³/ч на человека.`
              : `Принята норма ${normPerPerson} м³/ч на человека (${tableRows.length} пом.).`,
          fixLabel: normPerPerson < 40 ? 'Установить 60 м³/ч на чел.' : undefined,
          fixPatch: normPerPerson < 40 ? { normPerPersonM3h: 60 } : undefined,
        },
      ];

      // System pair balance checks (П1 vs В1, П2 vs В2, etc.)
      for (const [tag, lp] of sysTotals.entries()) {
        if (!tag.startsWith('П')) continue;
        const pairedExhaust = `В${tag.slice(1)}`;
        const lv = sysTotals.get(pairedExhaust) ?? 0;
        if (lp > 0 && lv > 0) {
          const imb = Number((((lp - lv) / lp) * 100).toFixed(1));
          const bad = Math.abs(imb) > imbalanceLimit.value;
          ruleChecks.push({
            id: `rule-bal-${tag}`,
            ruleKey: 'imbalance_max',
            ruleLabel: `Дисбаланс ${tag}/${pairedExhaust} ≤ ${imbalanceLimit.value} %`,
            status: bad ? 'warn' : 'ok',
            message: bad
              ? `Дисбаланс ${imb} % (${lp} vs ${lv} м³/ч) — скорректируйте вытяжку или переток.`
              : `Дисбаланс ${imb} % (${lp} vs ${lv} м³/ч) в норме.`,
          });
        }
      }

      if (restroomOverflowWarn) {
        ruleChecks.push({
          id: 'rule-restroom',
          ruleKey: 'restroom_overflow',
          ruleLabel: 'Разрежение в санузлах (переток из смежных помещений)',
          status: 'warn',
          message:
            'В санузле задан приток больше вытяжки — уберите приток в санузел, обеспечив переток из коридора.',
        });
      }

      ruleChecks.push({
        id: 'rule-flow-reserve',
        ruleKey: 'reserve_flow',
        ruleLabel: `Запас по расходу воздуха +${reserveFlow.value} %`,
        status: 'ok',
        message: `Приток ${totalSupply.toLocaleString('ru-RU')} → с запасом ${totalWithReserve.toLocaleString('ru-RU')} м³/ч.`,
      });

      const formulas: CalcFormulaTrace[] = [
        {
          id: 'f-room-total',
          title: 'Воздухообмен по 4 критериям (округление вверх до 5 м³/ч)',
          expression: 'L = max(N·l, 3,6·Q/(ρ·c·Δt), W/(ρ·Δd), n·V)',
          substituted: `Люди: ${totalByPeople.toLocaleString('ru-RU')} · Тепло: ${totalByHeat.toLocaleString('ru-RU')} · Влага: ${totalByMoisture.toLocaleString('ru-RU')} · Кратность: ${totalByAch.toLocaleString('ru-RU')} м³/ч`,
          resultText: `Приток ${totalSupply.toLocaleString('ru-RU')} м³/ч · Вытяжка ${totalExhaust.toLocaleString('ru-RU')} м³/ч`,
          note: `Δt = ${deltaTC} К, Δd = ${deltaDGkg} г/кг, норма ${normPerPerson} м³/ч/чел.`,
        },
        {
          id: 'f-room-vol',
          title: 'Суммарный объём помещений V',
          expression: 'V = Σ (F · h)',
          substituted: `${tableRows.length} помещений`,
          resultText: `${totalVolume.toLocaleString('ru-RU')} м³`,
        },
      ];

      const outputs: CalcOutputMetric[] = [
        {
          key: 'totalSupply',
          label: 'Приток итого Lпр',
          value: totalSupply,
          formatted: totalSupply.toLocaleString('ru-RU'),
          unit: 'м³/ч',
          primary: true,
          formulaId: 'f-room-total',
        },
        {
          key: 'totalExhaust',
          label: 'Вытяжка итого Lвыт',
          value: totalExhaust,
          formatted: totalExhaust.toLocaleString('ru-RU'),
          unit: 'м³/ч',
          primary: true,
          formulaId: 'f-room-total',
        },
        {
          key: 'totalWithReserve',
          label: `Приток с запасом (+${reserveFlow.value} %)`,
          value: totalWithReserve,
          formatted: totalWithReserve.toLocaleString('ru-RU'),
          unit: 'м³/ч',
          formulaId: 'f-room-total',
        },
        {
          key: 'totalVolume',
          label: 'Суммарный объём V',
          value: totalVolume,
          formatted: totalVolume.toLocaleString('ru-RU'),
          unit: 'м³',
          formulaId: 'f-room-vol',
        },
      ];

      return {
        outputs,
        formulas,
        ruleChecks,
        assumptions: [
          'Для каждого помещения выбирается максимум по 4 критериям (люди, тепло, влага, кратность) с округлением вверх до 5 м³/ч.',
          `Суммы по системам: ${bySystem.map((s) => `${s.tag} = ${s.airflowM3h.toLocaleString('ru-RU')} м³/ч`).join(', ') || '—'}.`,
        ],
        summary: `${tableRows.length} пом. · Приток ${totalSupply.toLocaleString('ru-RU')} · Вытяжка ${totalExhaust.toLocaleString('ru-RU')} м³/ч`,
        details: {
          'Помещений': String(tableRows.length),
          'Суммарный объём': `${totalVolume} м³`,
          'Приток итого': `${totalSupply.toLocaleString('ru-RU')} м³/ч`,
          'Вытяжка итого': `${totalExhaust.toLocaleString('ru-RU')} м³/ч`,
        },
        airflowM3h: totalSupply,
        systemExport: {
          airflowM3h: totalSupply,
        },
        airExchangeBreakdown: {
          rooms: breakdownRooms,
          bySystem,
        },
      };
    },
  },

  /* ------------------------------------------------------------------------
   * 4. i-d ДИАГРАММА ВЛАЖНОГО ВОЗДУХА (Магнус над водой/льдом, Молье)
   * ------------------------------------------------------------------------ */
  {
    id: 'id',
    legacyKind: 'heater',
    title: 'i-d диаграмма влажного воздуха',
    shortTitle: 'i-d диаграмма',
    description: 'Формула Магнуса (вода и лёд), диаграмма Молье, нагрев, охлаждение с осушением, рекуператор.',
    stepNumber: 4,
    fields: [
      {
        key: 'airflowM3h',
        label: 'Расход воздуха L',
        unit: 'м³/ч',
        unitFamily: 'airflow',
        inputKind: 'number',
        defaultValue: 4500,
        placeholder: 'например, 4 500',
        group: 'Система и давление',
        required: true,
        suggestProjectValue: (ctx) => {
          const sys = findCurrentSystem(ctx);
          if (sys?.airflowM3h?.value) {
            return {
              value: sys.airflowM3h.value,
              source: {
                kind: 'system',
                refId: sys.id,
                label: `система ${sys.tag}`,
              },
            };
          }
          return null;
        },
      },
      {
        key: 'baroKPa',
        label: 'Барометрическое давление p',
        unit: 'кПа',
        unitFamily: 'baro',
        inputKind: 'number',
        defaultValue: 101.325,
        group: 'Система и давление',
        suggestProjectValue: (ctx) => {
          if (!ctx.project) return null;
          const settings = resolveProjectSettings(ctx.project);
          return {
            value: settings.climate.pressureKPa,
            source: {
              kind: 'project',
              refId: `${ctx.project.id}:climate.pressureKPa`,
              label: 'проект · климат',
            },
          };
        },
      },
      {
        key: 'winterOutdoorT',
        label: 'Зима: наружный tн',
        unit: '°C',
        unitFamily: 'temp',
        inputKind: 'number',
        defaultValue: -19,
        group: 'Зимний режим (нагрев и рекуперация)',
        suggestProjectValue: (ctx) => {
          if (!ctx.project) return null;
          const settings = resolveProjectSettings(ctx.project);
          return {
            value: settings.climate.winterC,
            source: {
              kind: 'project',
              refId: `${ctx.project.id}:climate.winterC`,
              label: 'проект · климат',
            },
          };
        },
      },
      {
        key: 'winterOutdoorPhi',
        label: 'Зима: влажность φн',
        unit: '%',
        unitFamily: 'humidity',
        inputKind: 'number',
        defaultValue: 80,
        group: 'Зимний режим (нагрев и рекуперация)',
        suggestProjectValue: (ctx) => {
          if (!ctx.project) return null;
          const settings = resolveProjectSettings(ctx.project);
          return {
            value: deriveClimateRh(settings.climate).winterRh,
            source: {
              kind: 'project',
              refId: `${ctx.project.id}:climate.winterRh`,
              label: 'проект · климат',
            },
          };
        },
      },
      {
        key: 'winterSupplyT',
        label: 'Зима: приток tпр',
        unit: '°C',
        unitFamily: 'temp',
        inputKind: 'number',
        defaultValue: 18,
        group: 'Зимний режим (нагрев и рекуперация)',
      },
      {
        key: 'recuperatorEffPct',
        label: 'КПД рекуператора η (0 — без рекуп.)',
        unit: '%',
        unitFamily: 'humidity',
        inputKind: 'number',
        defaultValue: 0,
        group: 'Рекуперация (опционально)',
      },
      {
        key: 'exhaustT',
        label: 'Удаляемый воздух tуд',
        unit: '°C',
        unitFamily: 'temp',
        inputKind: 'number',
        defaultValue: 22,
        group: 'Рекуперация (опционально)',
        visibleWhen: (vals) => Number(vals.recuperatorEffPct) > 0,
      },
      {
        key: 'exhaustPhi',
        label: 'Удаляемый воздух φуд',
        unit: '%',
        unitFamily: 'humidity',
        inputKind: 'number',
        defaultValue: 45,
        group: 'Рекуперация (опционально)',
        visibleWhen: (vals) => Number(vals.recuperatorEffPct) > 0,
      },
      {
        key: 'summerOutdoorT',
        label: 'Лето: наружный tн',
        unit: '°C',
        unitFamily: 'temp',
        inputKind: 'number',
        defaultValue: 33,
        group: 'Летний режим (охлаждение и осушение)',
        suggestProjectValue: (ctx) => {
          if (!ctx.project) return null;
          const settings = resolveProjectSettings(ctx.project);
          return {
            value: settings.climate.summerB.t,
            source: {
              kind: 'project',
              refId: `${ctx.project.id}:climate.summerB`,
              label: 'проект · климат',
            },
          };
        },
      },
      {
        key: 'summerOutdoorPhi',
        label: 'Лето: влажность φн',
        unit: '%',
        unitFamily: 'humidity',
        inputKind: 'number',
        defaultValue: 40,
        group: 'Летний режим (охлаждение и осушение)',
        suggestProjectValue: (ctx) => {
          if (!ctx.project) return null;
          const settings = resolveProjectSettings(ctx.project);
          return {
            value: deriveClimateRh(settings.climate).summerRh,
            source: {
              kind: 'project',
              refId: `${ctx.project.id}:climate.summerRh`,
              label: 'проект · климат',
            },
          };
        },
      },
      {
        key: 'coolerOutT',
        label: 'После охладителя tо',
        unit: '°C',
        unitFamily: 'temp',
        inputKind: 'number',
        defaultValue: 13,
        group: 'Летний режим (охлаждение и осушение)',
      },
      {
        key: 'coolerOutPhi',
        label: 'После охладителя φо',
        unit: '%',
        unitFamily: 'humidity',
        inputKind: 'number',
        defaultValue: 95,
        group: 'Летний режим (охлаждение и осушение)',
      },
      {
        key: 'summerSupplyT',
        label: 'Лето: приток tпр (подогрев)',
        unit: '°C',
        unitFamily: 'temp',
        inputKind: 'number',
        defaultValue: 18,
        group: 'Летний режим (охлаждение и осушение)',
      },
    ],
    compute: (values): CalcComputeResult => {
      const toFiniteNum = (v: string | number | null | undefined): number => {
        if (v === null || v === undefined || v === '') return NaN;
        const n = Number(v);
        return Number.isFinite(n) ? n : NaN;
      };
      const airflow = toFiniteNum(values.airflowM3h);
      const baroKPaRaw = toFiniteNum(values.baroKPa);
      const baroKPa = Number.isFinite(baroKPaRaw) && baroKPaRaw > 0 ? baroKPaRaw : 101.325;
      const winterOutdoorT = toFiniteNum(values.winterOutdoorT);
      const winterOutdoorPhi = toFiniteNum(values.winterOutdoorPhi);
      const winterSupplyT = toFiniteNum(values.winterSupplyT);
      const recEffRaw = toFiniteNum(values.recuperatorEffPct);
      const recuperatorEffPct = Math.max(0, Math.min(85, Number.isFinite(recEffRaw) ? recEffRaw : 0));
      const exhaustTRaw = toFiniteNum(values.exhaustT);
      const exhaustT = Number.isFinite(exhaustTRaw) ? exhaustTRaw : 22;
      const exhaustPhiRaw = toFiniteNum(values.exhaustPhi);
      const exhaustPhi = Number.isFinite(exhaustPhiRaw) && exhaustPhiRaw > 0 ? exhaustPhiRaw : 45;
      const summerOutdoorT = toFiniteNum(values.summerOutdoorT);
      const summerOutdoorPhi = toFiniteNum(values.summerOutdoorPhi);
      const coolerOutT = toFiniteNum(values.coolerOutT);
      const coolerOutPhiRaw = toFiniteNum(values.coolerOutPhi);
      const coolerOutPhi = Number.isFinite(coolerOutPhiRaw) && coolerOutPhiRaw > 0 ? coolerOutPhiRaw : 95;
      const summerSupplyT = toFiniteNum(values.summerSupplyT);

      if (!Number.isFinite(airflow) || airflow <= 0) {
        return {
          outputs: [],
          formulas: [],
          ruleChecks: [],
          assumptions: [],
          summary: 'Укажите положительный расход воздуха L',
          details: {},
          airflowM3h: 0,
          error: 'Расход воздуха L должен быть больше 0 м³/ч.',
        };
      }

      if (!Number.isFinite(winterOutdoorT) || !Number.isFinite(winterSupplyT)) {
        return {
          outputs: [],
          formulas: [],
          ruleChecks: [],
          assumptions: [],
          summary: 'Укажите температуры зимнего режима',
          details: {},
          airflowM3h: airflow,
          error: 'Заполните температуры зимнего режима (tн и tпр).',
        };
      }

      const idRes = calculateMollierId({
        airflowM3h: airflow,
        baroKPa,
        winterOutdoorT,
        winterOutdoorPhi: Number.isFinite(winterOutdoorPhi) ? winterOutdoorPhi : 80,
        winterSupplyT,
        exhaustT,
        exhaustPhi,
        recuperatorEffPct,
        summerOutdoorT: Number.isFinite(summerOutdoorT) ? summerOutdoorT : 33,
        summerOutdoorPhi: Number.isFinite(summerOutdoorPhi) ? summerOutdoorPhi : 40,
        coolerOutT: Number.isFinite(coolerOutT) ? coolerOutT : 13,
        coolerOutPhi,
        summerSupplyT: Number.isFinite(summerSupplyT) ? summerSupplyT : 18,
      });

      const ptNz = idRes.points.find((p) => p.code === 'Нз')!;
      const ptPz = idRes.points.find((p) => p.code === 'Пз')!;
      const ptNl = idRes.points.find((p) => p.code === 'Нл')!;
      const ptO = idRes.points.find((p) => p.code === 'О')!;

      const ruleChecks: CalcRuleCheck[] = [
        {
          id: 'rule-id-dehum',
          ruleKey: 'dehumidification',
          ruleLabel: 'Осушение на охладителе (tо ≤ точки росы tр)',
          status: idRes.hasDehumidification ? 'ok' : 'warn',
          message: idRes.hasDehumidification
            ? `Осушение активно: tо = ${ptO.tC} °C ниже точки росы tр = ${Number.isFinite(idRes.summerDewPointC) ? `${idRes.summerDewPointC} °C` : '—'} (конденсат ${idRes.condensateKgH} кг/ч).`
            : `Охлаждение без осушения: tо = ${ptO.tC} °C выше точки росы tр = ${Number.isFinite(idRes.summerDewPointC) ? `${idRes.summerDewPointC} °C` : '—'}.`,
          fixLabel: !idRes.hasDehumidification ? 'Снизить tо до 13 °C' : undefined,
          fixPatch: !idRes.hasDehumidification ? { coolerOutT: 13, coolerOutPhi: 95 } : undefined,
        },
      ];

      if (recuperatorEffPct > 1 && idRes.exhaustAfterRecT !== undefined) {
        // КПД, при котором вытяжной воздух не выходит ниже 0 °C; не меньше 10 %, чтобы подсказка не обнуляла рекуператор
        const safeEff = idRes.recuperatorMaxEffNoFrostPct;
        ruleChecks.push({
          id: 'rule-id-frost',
          ruleKey: 'recuperator_frost',
          ruleLabel: 'Защита рекуператора от обмерзания (tуд.вых ≥ 0 °C)',
          status: idRes.recuperatorFrostRisk ? 'fail' : 'ok',
          message: idRes.recuperatorFrostRisk
            ? `Вытяжной воздух остывает до ${idRes.exhaustAfterRecT} °C при φуд = ${exhaustPhi} %, ниже своей точки росы — влага замерзает на пластинах. Нужен байпас или преднагрев${
                safeEff !== undefined ? `; без обмерзания КПД не выше ${safeEff} %` : ''
              }.`
            : `Вытяжной воздух после рекуператора: ${idRes.exhaustAfterRecT} °C — без риска обмерзания.`,
          fixLabel:
            idRes.recuperatorFrostRisk && safeEff !== undefined && safeEff >= 10
              ? `Снизить КПД до ${safeEff} %`
              : undefined,
          fixPatch:
            idRes.recuperatorFrostRisk && safeEff !== undefined && safeEff >= 10
              ? { recuperatorEffPct: safeEff }
              : undefined,
        });
      }

      for (const [i, issue] of idRes.issues.entries()) {
        ruleChecks.push({
          id: `rule-id-issue-${i}`,
          ruleKey: 'id_input_consistency',
          ruleLabel: 'Согласованность исходных температур',
          status: 'warn',
          message: issue,
        });
      }

      const formulas: CalcFormulaTrace[] = [
        {
          id: 'f-id-magnus',
          title: 'Формула Магнуса (над водой и надо льдом), d и i',
          expression:
            'pн = 610,94·e^(17,625t/(t+243,04)) [t≥0] | 611,15·e^(22,452t/(272,55+t)) [t<0]',
          substituted: `d = 622·φ·pн/(p − φ·pн); i = 1,006·t + d·(2501 + 1,86·t)/1000`,
          resultText: `Нз: i = ${ptNz.iKjKg} кДж/кг (d = ${ptNz.dGKg} г/кг) · Нл: i = ${ptNl.iKjKg} кДж/кг`,
          note: `Барометрическое давление p = ${baroKPa} кПа; G = L · 1,2 = ${idRes.massFlowKgH.toLocaleString('ru-RU')} кг/ч.`,
        },
        {
          id: 'f-id-heat',
          title:
            recuperatorEffPct > 0
              ? 'Зимний нагрев с рекуперацией'
              : 'Зимний нагрев (Нз → Пз)',
          expression: 'Qнагр = G · (iПз − iнач) / 3600',
          substituted:
            recuperatorEffPct > 0
              ? `Рекуперация: ${idRes.recuperationPowerKw} кВт · Догрев: ${idRes.heatingPowerKw} кВт (без рекуп. ${idRes.heatingWithoutRecKw} кВт)`
              : `${idRes.massFlowKgH.toLocaleString('ru-RU')} · (${ptPz.iKjKg} − (${ptNz.iKjKg})) / 3600`,
          resultText: `${idRes.heatingPowerKw} кВт`,
        },
        {
          id: 'f-id-cool',
          title: 'Летнее охлаждение и конденсат (Нл → О)',
          expression: 'Qохл = G · (iНл − iО) / 3600; W = G · (dНл − dО) / 1000',
          substituted: `${idRes.massFlowKgH.toLocaleString('ru-RU')} · (${ptNl.iKjKg} − ${ptO.iKjKg}) / 3600; W = ${idRes.massFlowKgH.toLocaleString('ru-RU')} · (${ptNl.dGKg} − ${ptO.dGKg}) / 1000`,
          resultText: `Qохл = ${idRes.coolingPowerKw} кВт · конденсат ${idRes.condensateKgH} кг/ч`,
        },
      ];

      const outputs: CalcOutputMetric[] = [
        {
          key: 'heatingPowerKw',
          label: recuperatorEffPct > 0 ? 'Догрев зима Qнагр' : 'Нагрев зима Qнагр',
          value: idRes.heatingPowerKw,
          formatted: String(idRes.heatingPowerKw).replace('.', ','),
          unit: 'кВт',
          primary: true,
          formulaId: 'f-id-heat',
        },
        {
          key: 'coolingPowerKw',
          label: 'Охлаждение лето Qохл',
          value: idRes.coolingPowerKw,
          formatted: String(idRes.coolingPowerKw).replace('.', ','),
          unit: 'кВт',
          primary: true,
          formulaId: 'f-id-cool',
        },
        {
          key: 'condensateKgH',
          label: 'Конденсат W',
          value: idRes.condensateKgH,
          formatted: String(idRes.condensateKgH).replace('.', ','),
          unit: 'кг/ч',
          formulaId: 'f-id-cool',
          verdict: idRes.hasDehumidification ? 'ok' : 'warn',
        },
        {
          key: 'extraProcessKw',
          label: recuperatorEffPct > 0 ? 'Рекуперация Qрек' : 'Подогрев лето Qпод',
          value: recuperatorEffPct > 0 ? idRes.recuperationPowerKw : idRes.reheatPowerKw,
          formatted: String(
            recuperatorEffPct > 0 ? idRes.recuperationPowerKw : idRes.reheatPowerKw,
          ).replace('.', ','),
          unit: 'кВт',
          formulaId: recuperatorEffPct > 0 ? 'f-id-heat' : 'f-id-magnus',
        },
      ];

      return {
        outputs,
        formulas,
        ruleChecks,
        assumptions: [
          `Давление насыщения по формуле Магнуса (над водой t ≥ 0 °C и надо льдом t < 0 °C) при p = ${baroKPa} кПа.`,
          `Массовый расход воздуха G = L · 1,2 = ${idRes.massFlowKgH.toLocaleString('ru-RU')} кг/ч.`,
        ],
        summary: `Qнагр = ${idRes.heatingPowerKw} кВт · Qохл = ${idRes.coolingPowerKw} кВт · конденсат ${idRes.condensateKgH} кг/ч`,
        details: {
          'Расход воздуха L': `${airflow.toLocaleString('ru-RU')} м³/ч`,
          'Нагрев (зима)': `${idRes.heatingPowerKw} кВт`,
          'Охлаждение (лето)': `${idRes.coolingPowerKw} кВт`,
          'Конденсат': `${idRes.condensateKgH} кг/ч`,
          ...(idRes.recuperationPowerKw > 0
            ? { 'Рекуперация': `${idRes.recuperationPowerKw} кВт` }
            : {}),
        },
        airflowM3h: airflow,
        thermalPowerKw: idRes.heatingPowerKw,
        systemExport: {
          airflowM3h: airflow,
          heatKw: idRes.heatingPowerKw,
          coolKw: idRes.coolingPowerKw,
        },
        mollierData: idRes,
      };
    },
  },
];

export function getCalcProgramById(id: CalcProgram): CalcProgramDefinition {
  return CALC_PROGRAMS.find((p) => p.id === id) ?? CALC_PROGRAMS[0];
}

export function getCalcProgramByLegacyKind(
  kind: SavedCalculation['kind'],
): CalcProgramDefinition {
  return CALC_PROGRAMS.find((p) => p.legacyKind === kind) ?? CALC_PROGRAMS[0];
}

export function buildInitialFieldsForProgram(
  program: CalcProgramDefinition,
  ctx: CalcContext,
  options?: { empty?: boolean; autoLinkProject?: boolean },
): CalcField[] {
  return program.fields.map((spec) => {
    if (options?.empty) {
      return {
        key: spec.key,
        value: spec.inputKind === 'select' ? spec.defaultValue : null,
        unit: spec.unit,
        source: { ...MANUAL_SOURCE },
      };
    }

    if (options?.autoLinkProject && ctx.project && spec.suggestProjectValue) {
      const suggested = spec.suggestProjectValue(ctx);
      if (suggested) {
        return {
          key: spec.key,
          value: suggested.value,
          unit: spec.unit,
          source: suggested.source,
        };
      }
    }

    return {
      key: spec.key,
      value: spec.defaultValue,
      unit: spec.unit,
      source: { ...MANUAL_SOURCE },
    };
  });
}

export function fieldsToValueMap(
  fields: CalcField[],
): Record<string, number | string | null> {
  const map: Record<string, number | string | null> = {};
  for (const f of fields) {
    map[f.key] = f.value;
  }
  return map;
}
