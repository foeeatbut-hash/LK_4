import type {
  EquipmentCategory,
  RequestEquipmentItem,
  VezaCatalogUnit,
} from '../types/hvac';

export type DuctMaterial = 'steel' | 'flexible' | 'brick';

export const DUCT_MATERIAL_META: Record<
  DuctMaterial,
  { label: string; roughnessMm: number }
> = {
  steel: { label: 'Оцинкованная сталь (Δ = 0,1 мм)', roughnessMm: 0.1 },
  flexible: { label: 'Гибкий воздуховод (Δ = 1,0 мм)', roughnessMm: 1.0 },
  brick: { label: 'Кирпичный / бетонный канал (Δ = 4,0 мм)', roughnessMm: 4.0 },
};

export const STANDARD_FITTING_ZETA: Array<{
  id: string;
  label: string;
  zeta: number;
}> = [
  { id: 'elbow90', label: 'Отвод 90°', zeta: 0.25 },
  { id: 'tee_straight', label: 'Тройник (проход)', zeta: 0.35 },
  { id: 'tee_branch', label: 'Тройник (ответвл.)', zeta: 1.1 },
  { id: 'reducer', label: 'Переход', zeta: 0.15 },
  { id: 'damper', label: 'Клапан / дроссель', zeta: 0.5 },
  { id: 'grille', label: 'Решётка / диффузор', zeta: 1.5 },
];

export const STANDARD_RECT_SIZES: Array<[number, number]> = [
  [300, 200],
  [400, 200],
  [400, 250],
  [400, 300],
  [500, 250],
  [500, 300],
  [500, 400],
  [600, 300],
  [600, 400],
  [600, 500],
  [800, 400],
  [800, 500],
  [1000, 500],
  [1000, 600],
  [1200, 600],
];

export const STANDARD_ROUND_DIAMETERS = [
  160, 200, 250, 315, 355, 400, 450, 500, 560, 630, 710, 800, 900, 1000,
];

/**
 * Dry air density by temperature and barometric pressure (ideal gas law).
 * At t = 20 °C, p = 101.325 kPa -> 1.204 kg/m³.
 */
export function airDensityKgM3(tempC: number, baroKPa = 101.325): number {
  const kelvin = Math.max(180, tempC + 273.15);
  return (baroKPa * 1000) / (287.058 * kelvin);
}

/**
 * Динамическая вязкость воздуха (Па·с), формула Сазерленда:
 * μ = 1,716·10⁻⁵ · (T/273,15)^1,5 · (273,15 + 110,4)/(T + 110,4).
 * Справка: μ(20 °C) = 1,81·10⁻⁵ Па·с (ГСССД 76-84 даёт 1,82·10⁻⁵).
 */
export function airDynamicViscosityPaS(tempC: number): number {
  const kelvin = Math.max(180, tempC + 273.15);
  return 1.716e-5 * Math.pow(kelvin / 273.15, 1.5) * ((273.15 + 110.4) / (kelvin + 110.4));
}

/** Кинематическая вязкость воздуха ν = μ/ρ, м²/с. При 20 °C и 101,325 кПа ≈ 15,06·10⁻⁶. */
export function airKinematicViscosityM2s(tempC: number, baroKPa = 101.325): number {
  return airDynamicViscosityPaS(tempC) / airDensityKgM3(tempC, baroKPa);
}

/**
 * Плотность воды ρ(t), кг/м³ — формула Келла (1975), точность лучше 0,01 % в 0…150 °C.
 * Эталон (IAPWS): 20 °C → 998,21; 60 °C → 983,20; 90 °C → 965,31; 100 °C → 958,35.
 */
function waterDensityKgM3(t: number): number {
  const num =
    999.83952 +
    16.945176 * t -
    7.9870401e-3 * t ** 2 -
    46.170461e-6 * t ** 3 +
    105.56302e-9 * t ** 4 -
    280.54253e-12 * t ** 5;
  return num / (1 + 16.87985e-3 * t);
}

/** Удельная теплоёмкость воды при 1 атм, кДж/(кг·К): справочная таблица, линейная интерполяция. */
const WATER_CP_TABLE: Array<[number, number]> = [
  [0, 4.2176],
  [10, 4.1921],
  [20, 4.1818],
  [30, 4.1784],
  [40, 4.1785],
  [50, 4.1806],
  [60, 4.1843],
  [70, 4.1895],
  [80, 4.1964],
  [90, 4.2050],
  [100, 4.2160],
  [110, 4.2300],
  [120, 4.2450],
  [130, 4.2620],
];

function waterCpKjKgK(t: number): number {
  const first = WATER_CP_TABLE[0];
  const last = WATER_CP_TABLE[WATER_CP_TABLE.length - 1];
  if (t <= first[0]) return first[1];
  if (t >= last[0]) return last[1];
  for (let i = 1; i < WATER_CP_TABLE.length; i++) {
    const [t1, c1] = WATER_CP_TABLE[i];
    if (t <= t1) {
      const [t0, c0] = WATER_CP_TABLE[i - 1];
      return c0 + ((c1 - c0) * (t - t0)) / (t1 - t0);
    }
  }
  return last[1];
}

/**
 * Water density (kg/m³) and specific heat (kJ/(kg·K)) by average temperature
 * (liquid water, 0…130 °C; outside the range the boundary value is used).
 */
export function waterProperties(avgTempC: number): {
  densityKgM3: number;
  cpKjKgK: number;
} {
  const t = Number.isFinite(avgTempC) ? Math.max(0, Math.min(130, avgTempC)) : 20;
  return {
    densityKgM3: Number(waterDensityKgM3(t).toFixed(1)),
    cpKjKgK: Number(waterCpKjKgK(t).toFixed(3)),
  };
}

export type CoolantPresetId =
  | 'water_95_70'
  | 'water_80_60'
  | 'water_70_50'
  | 'water_custom'
  | 'water_cool_7_12'
  | 'eg_30'
  | 'eg_40'
  | 'pg_40'
  | 'freon';

export interface CoolantProperties {
  id: CoolantPresetId;
  label: string;
  isDx: boolean;
  isGlycol: boolean;
  densityKgM3: number;
  cpKjKgK: number;
  defaultSupplyC: number;
  defaultReturnC: number;
}

export function getCoolantProperties(
  preset: CoolantPresetId,
  avgTempC: number,
): CoolantProperties {
  const w = waterProperties(avgTempC);
  switch (preset) {
    case 'water_95_70':
      return {
        id: preset,
        label: 'Вода 95/70 °C',
        isDx: false,
        isGlycol: false,
        densityKgM3: w.densityKgM3,
        cpKjKgK: w.cpKjKgK,
        defaultSupplyC: 95,
        defaultReturnC: 70,
      };
    case 'water_80_60':
      return {
        id: preset,
        label: 'Вода 80/60 °C',
        isDx: false,
        isGlycol: false,
        densityKgM3: w.densityKgM3,
        cpKjKgK: w.cpKjKgK,
        defaultSupplyC: 80,
        defaultReturnC: 60,
      };
    case 'water_70_50':
      return {
        id: preset,
        label: 'Вода 70/50 °C',
        isDx: false,
        isGlycol: false,
        densityKgM3: w.densityKgM3,
        cpKjKgK: w.cpKjKgK,
        defaultSupplyC: 70,
        defaultReturnC: 50,
      };
    case 'water_cool_7_12':
      return {
        id: preset,
        label: 'Холодная вода 7/12 °C',
        isDx: false,
        isGlycol: false,
        densityKgM3: w.densityKgM3,
        cpKjKgK: w.cpKjKgK,
        defaultSupplyC: 7,
        defaultReturnC: 12,
      };
    case 'eg_30': {
      // Ethylene glycol 30% mass fraction
      const rho = Math.max(960, 1048 - 0.45 * avgTempC);
      const cp = 3.68 + 0.0022 * avgTempC;
      return {
        id: preset,
        label: 'Этиленгликоль 30 %',
        isDx: false,
        isGlycol: true,
        densityKgM3: Number(rho.toFixed(1)),
        cpKjKgK: Number(cp.toFixed(3)),
        defaultSupplyC: 80,
        defaultReturnC: 60,
      };
    }
    case 'eg_40': {
      // Ethylene glycol 40% mass fraction
      const rho = Math.max(970, 1064 - 0.5 * avgTempC);
      const cp = 3.48 + 0.0026 * avgTempC;
      return {
        id: preset,
        label: 'Этиленгликоль 40 %',
        isDx: false,
        isGlycol: true,
        densityKgM3: Number(rho.toFixed(1)),
        cpKjKgK: Number(cp.toFixed(3)),
        defaultSupplyC: 80,
        defaultReturnC: 60,
      };
    }
    case 'pg_40': {
      // Propylene glycol 40% mass fraction
      const rho = Math.max(965, 1044 - 0.55 * avgTempC);
      const cp = 3.66 + 0.0024 * avgTempC;
      return {
        id: preset,
        label: 'Пропиленгликоль 40 %',
        isDx: false,
        isGlycol: true,
        densityKgM3: Number(rho.toFixed(1)),
        cpKjKgK: Number(cp.toFixed(3)),
        defaultSupplyC: 7,
        defaultReturnC: 12,
      };
    }
    case 'freon':
      return {
        id: preset,
        label: 'Фреон (DX-испаритель)',
        isDx: true,
        isGlycol: false,
        densityKgM3: 0,
        cpKjKgK: 0,
        defaultSupplyC: 5,
        defaultReturnC: 10,
      };
    case 'water_custom':
    default:
      return {
        id: 'water_custom',
        label: 'Вода (свой график)',
        isDx: false,
        isGlycol: false,
        densityKgM3: w.densityKgM3,
        cpKjKgK: w.cpKjKgK,
        defaultSupplyC: 90,
        defaultReturnC: 70,
      };
  }
}

/* ============================================================================
 * 1. AERODYNAMICS (Altshul λ + Σζ · Pд + Multi-section network & imbalances)
 * ============================================================================ */

export interface DuctSizingInput {
  airflowM3h: number;
  shape: 'round' | 'rectangular';
  diameterMm?: number;
  widthMm?: number;
  heightMm?: number;
  lengthM: number;
  /** Legacy fallback ratio of local losses to friction losses when sumZeta is not specified. */
  localResistanceRatio?: number;
  /** Sum of local resistance coefficients Σζ (TZ-2 §2.6: Z = Σζ · Pд). */
  sumZeta?: number;
  /** Duct material determining absolute roughness Δ (mm). Defaults to galvanized steel (0.1 mm). */
  material?: DuctMaterial;
  /** Air temperature (°C) for density, defaults to 20 °C (ρ = 1.2 kg/m³). */
  airTempC?: number;
}

export interface DuctSizingResult {
  crossSectionM2: number;
  actualVelocityMs: number;
  equivalentDiameterMm: number;
  reynolds: number;
  lambda: number;
  dynamicPressurePa: number;
  specificFrictionPaPerM: number;
  frictionTotalPa: number;
  localLossPa: number;
  estimatedNetworkPressurePa: number;
  roughnessMm: number;
  velocityVerdict: 'optimal' | 'low' | 'high';
  velocityAdvice: string;
}

/**
 * Parses a duct section string like "600×400", "600x400", "Ø400", "d315", or "315".
 */
export function parseDuctSizeString(
  raw: string,
): { shape: 'round'; diameterMm: number } | { shape: 'rectangular'; widthMm: number; heightMm: number } | null {
  const cleaned = String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/мм/g, '')
    .replace(/\s+/g, '');
  if (!cleaned) return null;

  const rectMatch = cleaned.match(/^(\d{2,4})[xх×*](\d{2,4})$/);
  if (rectMatch) {
    const widthMm = Number(rectMatch[1]);
    const heightMm = Number(rectMatch[2]);
    if (widthMm > 0 && heightMm > 0) {
      return { shape: 'rectangular', widthMm, heightMm };
    }
  }

  const roundMatch = cleaned.match(/^[ø∅dд]?(\d{2,4})$/);
  if (roundMatch) {
    const diameterMm = Number(roundMatch[1]);
    if (diameterMm > 0) {
      return { shape: 'round', diameterMm };
    }
  }

  return null;
}

/**
 * Aerodynamic duct calculation using Altshul formula:
 * λ = 0.11 · (Δ / dэ + 68 / Re)^0.25
 * R = (λ / dэ) · (ρ · v² / 2)
 * Z = Σζ · Pд (or fallback R · l · localResistanceRatio when sumZeta omitted)
 */
export function calculateDuctSizing(input: DuctSizingInput): DuctSizingResult {
  const airflow = Math.max(0, input.airflowM3h);
  const length = Math.max(0, input.lengthM);
  const material: DuctMaterial = input.material ?? 'steel';
  const roughnessMm = DUCT_MATERIAL_META[material].roughnessMm;
  const kM = roughnessMm / 1000;

  let crossSectionM2 = 0.01;
  let equivalentDiameterM = 0.1;

  if (input.shape === 'round') {
    const dMm = Math.max(80, input.diameterMm ?? 315);
    equivalentDiameterM = dMm / 1000;
    crossSectionM2 = (Math.PI * equivalentDiameterM * equivalentDiameterM) / 4;
  } else {
    const aMm = Math.max(80, input.widthMm ?? 500);
    const bMm = Math.max(80, input.heightMm ?? 300);
    const aM = aMm / 1000;
    const bM = bMm / 1000;
    crossSectionM2 = aM * bM;
    equivalentDiameterM = (2 * aM * bM) / (aM + bM);
  }

  const actualVelocityMs =
    crossSectionM2 > 0 ? airflow / (3600 * crossSectionM2) : 0;

  // Без температуры — стандартный воздух 20 °C: ρ = 1,2 кг/м³, ν = 15,06·10⁻⁶ м²/с.
  // С температурой — ρ по газовому закону и ν = μ(T)/ρ (Сазерленд).
  const hasTemp = typeof input.airTempC === 'number' && Number.isFinite(input.airTempC);
  const rho = hasTemp ? airDensityKgM3(input.airTempC!) : 1.2;
  const nu = hasTemp ? airKinematicViscosityM2s(input.airTempC!) : 15.06e-6;
  const reynolds =
    actualVelocityMs > 0 ? (actualVelocityMs * equivalentDiameterM) / nu : 0;
  const lambda =
    reynolds > 0
      ? 0.11 * Math.pow(kM / equivalentDiameterM + 68 / reynolds, 0.25)
      : 0;
  const dynamicPressurePa = (rho * actualVelocityMs * actualVelocityMs) / 2;
  const specificFrictionPaPerM =
    equivalentDiameterM > 0 ? (lambda / equivalentDiameterM) * dynamicPressurePa : 0;
  const frictionTotalPa = specificFrictionPaPerM * length;

  let localLossPa = 0;
  if (typeof input.sumZeta === 'number' && Number.isFinite(input.sumZeta)) {
    localLossPa = Math.max(0, input.sumZeta) * dynamicPressurePa;
  } else {
    const localRatio = Math.max(0, input.localResistanceRatio ?? 0.5);
    localLossPa = frictionTotalPa * localRatio;
  }

  const estimatedNetworkPressurePa = Math.round(frictionTotalPa + localLossPa);

  let velocityVerdict: DuctSizingResult['velocityVerdict'] = 'optimal';
  let velocityAdvice =
    'Оптимальная скорость для магистральных воздуховодов (3–6,5 м/с).';

  if (actualVelocityMs > 8) {
    velocityVerdict = 'high';
    velocityAdvice =
      'Повышенный аэродинамический шум и потери напора. Рекомендуется увеличить сечение.';
  } else if (actualVelocityMs < 2.2) {
    velocityVerdict = 'low';
    velocityAdvice =
      'Заниженная скорость — сечение можно уменьшить для экономии металлоёмкости.';
  }

  return {
    crossSectionM2: Number(crossSectionM2.toFixed(4)),
    actualVelocityMs: Number(actualVelocityMs.toFixed(2)),
    equivalentDiameterMm: Math.round(equivalentDiameterM * 1000),
    reynolds: Math.round(reynolds),
    lambda: Number(lambda.toFixed(4)),
    dynamicPressurePa: Number(dynamicPressurePa.toFixed(1)),
    specificFrictionPaPerM: Number(specificFrictionPaPerM.toFixed(2)),
    frictionTotalPa: Number(frictionTotalPa.toFixed(1)),
    localLossPa: Number(localLossPa.toFixed(1)),
    estimatedNetworkPressurePa,
    roughnessMm,
    velocityVerdict,
    velocityAdvice,
  };
}

export interface AeroSectionInput {
  no: string;
  branch: string; // 'М' for main line, 'О1', 'О2', etc. for branches
  airflowM3h: number;
  sizeStr: string;
  lengthM: number;
  sumZeta: number;
  parallelMain?: string; // e.g. '2-3'
}

export interface AeroSectionResult extends AeroSectionInput {
  ok: boolean;
  sizing?: DuctSizingResult;
  totalSectionPa: number;
}

export interface AeroBranchImbalance {
  branch: string;
  parallelMain: string;
  mainPa: number;
  branchPa: number;
  imbalancePct: number;
}

export interface AeroNetworkResult {
  sections: AeroSectionResult[];
  mainSectionsPa: number;
  elementsPa: number;
  totalNetworkPa: number;
  pressureWithReservePa: number;
  maxMainAirflowM3h: number;
  maxMainVelocityMs: number;
  imbalances: AeroBranchImbalance[];
}

export function calculateAeroNetwork(params: {
  sections: AeroSectionInput[];
  elementsDpPa: number;
  material: DuctMaterial;
  reservePct: number;
}): AeroNetworkResult {
  const sections: AeroSectionResult[] = params.sections.map((sec) => {
    const parsedSize = parseDuctSizeString(sec.sizeStr);
    if (!parsedSize || !(sec.airflowM3h > 0) || !(sec.lengthM >= 0) || !(sec.sumZeta >= 0)) {
      return { ...sec, ok: false, totalSectionPa: 0 };
    }
    const sizing = calculateDuctSizing({
      airflowM3h: sec.airflowM3h,
      shape: parsedSize.shape,
      diameterMm: parsedSize.shape === 'round' ? parsedSize.diameterMm : undefined,
      widthMm: parsedSize.shape === 'rectangular' ? parsedSize.widthMm : undefined,
      heightMm: parsedSize.shape === 'rectangular' ? parsedSize.heightMm : undefined,
      lengthM: sec.lengthM,
      sumZeta: sec.sumZeta,
      material: params.material,
    });
    const totalSectionPa = Number((sizing.frictionTotalPa + sizing.localLossPa).toFixed(1));
    return { ...sec, ok: true, sizing, totalSectionPa };
  });

  const mainRows = sections.filter(
    (s) => s.ok && (s.branch.trim().toUpperCase() === 'М' || s.branch.trim().toUpperCase() === 'M'),
  );
  const mainSectionsPa = Number(
    mainRows.reduce((acc, s) => acc + s.totalSectionPa, 0).toFixed(1),
  );
  const safeElementsDpPa = Number.isFinite(params.elementsDpPa) ? params.elementsDpPa : 0;
  const safeReservePct = Number.isFinite(params.reservePct) ? Math.max(0, params.reservePct) : 0;
  const elementsPa = Math.max(0, Number(safeElementsDpPa.toFixed(1)));
  const totalNetworkPa = Number((mainSectionsPa + elementsPa).toFixed(1));
  const pressureWithReservePa = Math.round(totalNetworkPa * (1 + safeReservePct / 100));

  const maxMainAirflowM3h = mainRows.reduce((m, s) => Math.max(m, s.airflowM3h), 0);
  const maxMainVelocityMs = mainRows.reduce(
    (m, s) => Math.max(m, s.sizing?.actualVelocityMs ?? 0),
    0,
  );

  // Branch imbalances against parallel main sections
  const branchMap = new Map<string, { rows: AeroSectionResult[]; par: string }>();
  for (const s of sections) {
    const b = s.branch.trim().toUpperCase();
    if (!s.ok || !b || b === 'М' || b === 'M') continue;
    const entry = branchMap.get(b) ?? { rows: [], par: s.parallelMain ?? '' };
    entry.rows.push(s);
    if (s.parallelMain) entry.par = s.parallelMain;
    branchMap.set(b, entry);
  }

  const imbalances: AeroBranchImbalance[] = [];
  for (const [branch, data] of branchMap.entries()) {
    const rangeMatch = String(data.par).match(/(\d+)\s*[–-]\s*(\d+)/);
    const singleMatch = !rangeMatch ? String(data.par).match(/(\d+)/) : null;
    const minNo = rangeMatch ? Number(rangeMatch[1]) : singleMatch ? Number(singleMatch[1]) : NaN;
    const maxNo = rangeMatch ? Number(rangeMatch[2]) : singleMatch ? Number(singleMatch[1]) : NaN;

    const parallelRows = Number.isFinite(minNo)
      ? mainRows.filter((r) => {
          const n = Number(r.no);
          return Number.isFinite(n) && n >= minNo && n <= maxNo;
        })
      : [];

    const mainPa = Number(
      parallelRows.reduce((acc, r) => acc + r.totalSectionPa, 0).toFixed(1),
    );
    const branchPa = Number(
      data.rows.reduce((acc, r) => acc + r.totalSectionPa, 0).toFixed(1),
    );
    if (mainPa > 0) {
      const imbalancePct = Number((((mainPa - branchPa) / mainPa) * 100).toFixed(1));
      imbalances.push({
        branch,
        parallelMain: data.par || '—',
        mainPa,
        branchPa,
        imbalancePct,
      });
    }
  }

  return {
    sections,
    mainSectionsPa,
    elementsPa,
    totalNetworkPa,
    pressureWithReservePa,
    maxMainAirflowM3h,
    maxMainVelocityMs,
    imbalances,
  };
}

/* ============================================================================
 * 2. AIR HEATING & COOLING (Temperature-dependent air/coolant density, no silent 0)
 * ============================================================================ */

export interface AirHeaterInput {
  airflowM3h: number;
  outdoorTempC: number;
  supplyTempC: number;
  waterSupplyC: number;
  waterReturnC: number;
  mode?: 'heating' | 'cooling';
  coolantPreset?: CoolantPresetId;
  baroKPa?: number;
  /** Optional enthalpy difference Δi (kJ/kg) from i-d diagram (accounts for dehumidification). */
  enthalpyDeltaKjKg?: number;
  /**
   * При какой температуре задан объёмный расход L (определяет плотность, а значит массовый расход):
   * - `standard` — воздух 20 °C (L как в расчёте воздухообмена и i-d: ρ ≈ 1,2 кг/м³);
   * - `inlet` — при температуре на входе в аппарат;
   * - `mean` — при средней температуре входа и выхода (прежнее поведение, по умолчанию).
   */
  densityBasis?: 'standard' | 'inlet' | 'mean';
}

export interface AirHeaterResult {
  deltaTempC: number;
  airDensityKgM3: number;
  coolantDensityKgM3: number;
  coolantCpKjKgK: number;
  massFlowKgPerS: number;
  thermalPowerKw: number;
  waterFlowM3h: number;
  waterFlowKgPerS: number;
  isDx: boolean;
  error?: string;
}

export function calculateAirHeater(input: AirHeaterInput): AirHeaterResult {
  const mode = input.mode ?? 'heating';
  const airflow = input.airflowM3h;
  const baroKPa = input.baroKPa ?? 101.325;
  const preset: CoolantPresetId = input.coolantPreset ?? 'water_custom';

  if (!Number.isFinite(airflow) || airflow <= 0) {
    return {
      deltaTempC: 0,
      airDensityKgM3: 1.2,
      coolantDensityKgM3: 980,
      coolantCpKjKgK: 4.19,
      massFlowKgPerS: 0,
      thermalPowerKw: 0,
      waterFlowM3h: 0,
      waterFlowKgPerS: 0,
      isDx: preset === 'freon',
      error: 'Расход воздуха L должен быть больше 0 м³/ч.',
    };
  }

  const rawDelta =
    mode === 'heating'
      ? input.supplyTempC - input.outdoorTempC
      : input.outdoorTempC - input.supplyTempC;

  if (!Number.isFinite(rawDelta) || rawDelta <= 0) {
    const rawDiff = input.supplyTempC - input.outdoorTempC;
    const safeDeltaTempC = Number.isFinite(rawDiff) ? Number(rawDiff.toFixed(1)) : 0;
    const avgT = (input.outdoorTempC + input.supplyTempC) / 2;
    const rawRho = Number.isFinite(avgT) ? airDensityKgM3(avgT, baroKPa) : NaN;
    const safeAirDensity = Number.isFinite(rawRho) ? Number(rawRho.toFixed(3)) : 1.2;
    return {
      deltaTempC: safeDeltaTempC,
      airDensityKgM3: safeAirDensity,
      coolantDensityKgM3: 0,
      coolantCpKjKgK: 0,
      massFlowKgPerS: 0,
      thermalPowerKw: 0,
      waterFlowM3h: 0,
      waterFlowKgPerS: 0,
      isDx: preset === 'freon',
      error:
        mode === 'heating'
          ? `Ошибка температур: для нагрева выход (${input.supplyTempC} °C) должен быть теплее входа (${input.outdoorTempC} °C).`
          : `Ошибка температур: для охлаждения выход (${input.supplyTempC} °C) должен быть холоднее входа (${input.outdoorTempC} °C).`,
    };
  }

  const avgAirTempC = (input.outdoorTempC + input.supplyTempC) / 2;
  const basis = input.densityBasis ?? 'mean';
  const densityTempC =
    basis === 'standard' ? 20 : basis === 'inlet' ? input.outdoorTempC : avgAirTempC;
  const rhoAir = airDensityKgM3(densityTempC, baroKPa);
  const cpAir = 1.005; // kJ/(kg·K)
  const massFlowKgPerS = (airflow * rhoAir) / 3600;

  const thermalPowerKw =
    typeof input.enthalpyDeltaKjKg === 'number' &&
    Number.isFinite(input.enthalpyDeltaKjKg) &&
    input.enthalpyDeltaKjKg > 0
      ? massFlowKgPerS * input.enthalpyDeltaKjKg
      : massFlowKgPerS * cpAir * rawDelta;

  const avgCoolantC = (input.waterSupplyC + input.waterReturnC) / 2;
  const coolant = getCoolantProperties(preset, avgCoolantC);

  if (coolant.isDx) {
    return {
      deltaTempC: Number(rawDelta.toFixed(1)),
      airDensityKgM3: Number(rhoAir.toFixed(3)),
      coolantDensityKgM3: 0,
      coolantCpKjKgK: 0,
      massFlowKgPerS: Number(massFlowKgPerS.toFixed(3)),
      thermalPowerKw: Number(thermalPowerKw.toFixed(2)),
      waterFlowM3h: 0,
      waterFlowKgPerS: 0,
      isDx: true,
    };
  }

  const coolantDelta =
    mode === 'heating'
      ? input.waterSupplyC - input.waterReturnC
      : input.waterReturnC - input.waterSupplyC;

  if (!Number.isFinite(coolantDelta) || coolantDelta <= 0) {
    return {
      deltaTempC: Number(rawDelta.toFixed(1)),
      airDensityKgM3: Number(rhoAir.toFixed(3)),
      coolantDensityKgM3: coolant.densityKgM3,
      coolantCpKjKgK: coolant.cpKjKgK,
      massFlowKgPerS: Number(massFlowKgPerS.toFixed(3)),
      thermalPowerKw: Number(thermalPowerKw.toFixed(2)),
      waterFlowM3h: 0,
      waterFlowKgPerS: 0,
      isDx: false,
      error:
        mode === 'heating'
          ? `Подача теплоносителя (${input.waterSupplyC} °C) должна быть выше обратки (${input.waterReturnC} °C).`
          : `Для охлаждения подача холодоносителя (${input.waterSupplyC} °C) должна быть ниже обратки (${input.waterReturnC} °C).`,
    };
  }

  // G_kg/s = Q (kW) / (c_p (kJ/kg·K) * Δt_w (K))
  const waterFlowKgPerS = thermalPowerKw / (coolant.cpKjKgK * coolantDelta);
  const waterFlowM3h = (waterFlowKgPerS / coolant.densityKgM3) * 3600;

  return {
    deltaTempC: Number(rawDelta.toFixed(1)),
    airDensityKgM3: Number(rhoAir.toFixed(3)),
    coolantDensityKgM3: coolant.densityKgM3,
    coolantCpKjKgK: coolant.cpKjKgK,
    massFlowKgPerS: Number(massFlowKgPerS.toFixed(3)),
    thermalPowerKw: Number(thermalPowerKw.toFixed(2)),
    waterFlowM3h: Number(waterFlowM3h.toFixed(3)),
    waterFlowKgPerS: Number(waterFlowKgPerS.toFixed(3)),
    isDx: false,
  };
}

/* ============================================================================
 * 3. AIR EXCHANGE (Max of People, Heat, Moisture, ACH; ceil5; system balance)
 * ============================================================================ */

export interface RoomAirExchangeInput {
  areaM2: number;
  heightM: number;
  achRate: number; // кратность притока 1/ч
  exhaustAchRate?: number; // кратность вытяжки 1/ч (если 0/пусто — равна притоку)
  peopleCount: number;
  normPerPersonM3h: number; // обычно 60 м³/ч на чел.
  heatGainsW?: number; // явные теплоизбытки, Вт
  deltaTC?: number; // tуд - tпр, К
  moistureGainsGh?: number; // влагоизбытки W, г/ч
  deltaDGkg?: number; // dуд - dпр, г/кг
}

export type AirExchangeGoverningFactor = 'ach' | 'people' | 'heat' | 'moisture';

export interface RoomAirExchangeResult {
  volumeM3: number;
  byAchM3h: number;
  byPeopleM3h: number;
  byHeatM3h: number;
  byMoistureM3h: number;
  recommendedAirflowM3h: number;
  supplyRoundedM3h: number;
  exhaustRoundedM3h: number;
  governingFactor: AirExchangeGoverningFactor;
  governingLabel: string;
}

export function ceilTo5(x: number): number {
  if (!Number.isFinite(x) || x <= 0) return 0;
  return Math.ceil(x / 5) * 5;
}

export function calculateRoomAirExchange(
  input: RoomAirExchangeInput,
): RoomAirExchangeResult {
  const volumeM3 = Math.max(0, input.areaM2) * Math.max(0, input.heightM);
  const byAchM3h = Math.round(volumeM3 * Math.max(0, input.achRate));
  const byPeopleM3h = Math.round(
    Math.max(0, input.peopleCount) * Math.max(0, input.normPerPersonM3h),
  );

  // L_heat = 3.6 * Q (W) / (ρ * c * Δt), ρ = 1.2, c = 1.005
  const heatW = Math.max(0, input.heatGainsW ?? 0);
  const dt = input.deltaTC ?? 6;
  const byHeatM3h =
    heatW > 0 && dt > 0 ? Math.round((3.6 * heatW) / (1.2 * 1.005 * dt)) : 0;

  // L_moisture = W (g/h) / (ρ * Δd (g/kg)), ρ = 1.2
  const moistureGh = Math.max(0, input.moistureGainsGh ?? 0);
  const dd = input.deltaDGkg ?? 4;
  const byMoistureM3h =
    moistureGh > 0 && dd > 0 ? Math.round(moistureGh / (1.2 * dd)) : 0;

  const candidates: Array<{
    factor: AirExchangeGoverningFactor;
    label: string;
    value: number;
  }> = [
    { factor: 'heat', label: 'теплоизбытки', value: byHeatM3h },
    { factor: 'moisture', label: 'влагоизбытки', value: byMoistureM3h },
    { factor: 'people', label: 'люди', value: byPeopleM3h },
    { factor: 'ach', label: 'кратность', value: byAchM3h },
  ];

  let winner = candidates[3];
  for (const c of candidates) {
    if (c.value > winner.value) {
      winner = c;
    }
  }

  const recommendedAirflowM3h = winner.value;
  const supplyRoundedM3h = ceilTo5(recommendedAirflowM3h);
  const exhaustAch = Math.max(0, input.exhaustAchRate ?? 0);
  const exhaustRoundedM3h =
    exhaustAch > 0 ? ceilTo5(volumeM3 * exhaustAch) : supplyRoundedM3h;

  return {
    volumeM3: Number(volumeM3.toFixed(1)),
    byAchM3h,
    byPeopleM3h,
    byHeatM3h,
    byMoistureM3h,
    recommendedAirflowM3h,
    supplyRoundedM3h,
    exhaustRoundedM3h,
    governingFactor: winner.factor,
    governingLabel: winner.value > 0 ? winner.label : '—',
  };
}

/* ============================================================================
 * 4. PSYCHROMETRICS & MOLLIER i-d DIAGRAM (Magnus over water & ice)
 * ============================================================================ */

export const PSY = {
  /** Saturation vapor pressure p_ws (Pa): Magnus over water (t >= 0) and over ice (t < 0). */
  pws(tC: number): number {
    if (tC >= 0) {
      return 610.94 * Math.exp((17.625 * tC) / (tC + 243.04));
    }
    return 611.15 * Math.exp((22.452 * tC) / (272.55 + tC));
  },

  /** Moisture content d (g/kg dry air) from t (°C), φ (%), barometric pressure p (Pa). */
  d(tC: number, phiPct: number, pPa = 101325): number {
    const phiClamped = Math.max(0, Math.min(100, phiPct));
    const pv = (phiClamped / 100) * PSY.pws(tC);
    if (pv >= pPa) return 999;
    return (622 * pv) / (pPa - pv);
  },

  /** Specific enthalpy i (kJ/kg dry air) from t (°C) and d (g/kg). */
  i(tC: number, dGKg: number): number {
    return 1.006 * tC + (dGKg / 1000) * (2501 + 1.86 * tC);
  },

  /** Relative humidity φ (%) from t (°C), d (g/kg), p (Pa). */
  phi(tC: number, dGKg: number, pPa = 101325): number {
    const pv = (dGKg * pPa) / (622 + dGKg);
    const pws = PSY.pws(tC);
    if (pws <= 0) return 0;
    return (100 * pv) / pws;
  },

  /** Dew point temperature t_dp (°C) from d (g/kg), p (Pa). */
  tdp(dGKg: number, pPa = 101325): number {
    const pv = (dGKg * pPa) / (622 + dGKg);
    if (pv <= 0) return Number.NaN;
    const a = Math.log(pv / 610.94);
    const tw = (243.04 * a) / (17.625 - a);
    if (tw >= 0) return tw;
    const b = Math.log(pv / 611.15);
    return (272.55 * b) / (22.452 - b);
  },

  /** Humid air density ρ (kg/m³). */
  rho(tC: number, dGKg: number, pPa = 101325): number {
    const kelvin = Math.max(180, tC + 273.15);
    const dKgKg = dGKg / 1000;
    // Specific gas constant of humid air R_m = 287.058 * (1 + 1.6078*d) / (1 + d)
    const rMoist = (287.058 * (1 + 1.6078 * dKgKg)) / (1 + dKgKg);
    return pPa / (rMoist * kelvin);
  },
};

export interface MollierPoint {
  code: string;
  name: string;
  season: 'winter' | 'summer' | 'exhaust';
  tC: number;
  phiPct: number;
  dGKg: number;
  iKjKg: number;
  tdpC: number;
  rhoKgM3: number;
}

export interface MollierProcess {
  id: string;
  fromCode: string;
  toCode: string;
  label: string;
  kind: 'heating' | 'cooling' | 'reheat' | 'recuperation';
  powerKw: number; // positive = heat added, negative = heat removed
  absPowerKw: number;
  condensateKgH: number;
}

export interface MollierIdInput {
  airflowM3h: number;
  baroKPa: number;
  // Winter outdoor -> (optional recuperation) -> Winter supply
  winterOutdoorT: number;
  winterOutdoorPhi: number;
  winterSupplyT: number;
  // Optional exhaust air & recuperator efficiency (0..85 %)
  exhaustT?: number;
  exhaustPhi?: number;
  recuperatorEffPct?: number;
  // Summer outdoor -> Cooler outlet -> Summer supply (optional reheat)
  summerOutdoorT: number;
  summerOutdoorPhi: number;
  coolerOutT: number;
  coolerOutPhi: number;
  summerSupplyT: number;
}

export interface MollierIdResult {
  baroPa: number;
  massFlowKgH: number;
  points: MollierPoint[];
  processes: MollierProcess[];
  heatingPowerKw: number;
  heatingWithoutRecKw: number;
  recuperationPowerKw: number;
  coolingPowerKw: number;
  reheatPowerKw: number;
  condensateKgH: number;
  hasDehumidification: boolean;
  summerDewPointC: number;
  recuperatorFrostRisk: boolean;
  exhaustAfterRecT?: number;
  /** Наибольший КПД рекуператора, %, при котором вытяжной воздух не выходит ниже 0 °C. */
  recuperatorMaxEffNoFrostPct?: number;
  /** Что не сходится в исходных данных (охладитель теплее входа, приток зимой холоднее наружного). */
  issues: string[];
}

function makePoint(
  code: string,
  name: string,
  season: MollierPoint['season'],
  tC: number,
  dGKg: number,
  baroPa: number,
): MollierPoint {
  const phiRaw = PSY.phi(tC, dGKg, baroPa);
  const phiPct = Math.min(100, Math.max(0, Number(phiRaw.toFixed(1))));
  const effectiveD = phiRaw > 100 ? PSY.d(tC, 100, baroPa) : dGKg;
  const iKjKg = PSY.i(tC, effectiveD);
  const tdpC = PSY.tdp(effectiveD, baroPa);
  const rhoKgM3 = PSY.rho(tC, effectiveD, baroPa);
  return {
    code,
    name,
    season,
    tC: Number(tC.toFixed(1)),
    phiPct,
    dGKg: Number(effectiveD.toFixed(2)),
    iKjKg: Number(iKjKg.toFixed(2)),
    tdpC: Number.isFinite(tdpC) ? Number(tdpC.toFixed(1)) : Number.NaN,
    rhoKgM3: Number(rhoKgM3.toFixed(3)),
  };
}

/**
 * Computes winter & summer air-handling processes on the Mollier i-d diagram.
 * Standard mass flow G = L * 1.2 kg/h matches VEZA reference benchmarks:
 * - Winter −19 °C → +18 °C at 4 500 m³/h => ≈ 55.9 kW
 * - Summer 33 °C / 40 % → 13 °C / 95 % at 4 500 m³/h => ≈ 45.1 kW, condensate ≈ 20.2 kg/h
 */
export function calculateMollierId(input: MollierIdInput): MollierIdResult {
  const baroPa = (input.baroKPa > 50 ? input.baroKPa : 101.325) * 1000;
  const massFlowKgH = Math.max(0, input.airflowM3h) * 1.2;

  const points: MollierPoint[] = [];
  const processes: MollierProcess[] = [];

  // Winter outdoor point Нз
  const dNz = PSY.d(input.winterOutdoorT, input.winterOutdoorPhi, baroPa);
  const ptNz = makePoint('Нз', 'Наружный (зима)', 'winter', input.winterOutdoorT, dNz, baroPa);
  points.push(ptNz);

  // Exhaust point Уд (if recuperation enabled)
  const recEff = Math.max(0, Math.min(85, input.recuperatorEffPct ?? 0)) / 100;
  const exhaustT = input.exhaustT ?? 22;
  const exhaustPhi = input.exhaustPhi ?? 45;
  let winterHeaterStart = ptNz;
  let recuperationPowerKw = 0;
  let recuperatorFrostRisk = false;
  let exhaustAfterRecT: number | undefined;
  let recuperatorMaxEffNoFrostPct: number | undefined;
  const issues: string[] = [];

  if (recEff > 0.01) {
    const dUd = PSY.d(exhaustT, exhaustPhi, baroPa);
    const ptUd = makePoint('Уд', 'Удаляемый воздух', 'exhaust', exhaustT, dUd, baroPa);
    points.push(ptUd);

    const tAfterRec = input.winterOutdoorT + recEff * (exhaustT - input.winterOutdoorT);
    const ptRec = makePoint('Рек', 'После рекуператора', 'winter', tAfterRec, ptNz.dGKg, baroPa);
    points.push(ptRec);

    const qRec = (massFlowKgH * (ptRec.iKjKg - ptNz.iKjKg)) / 3600;
    recuperationPowerKw = Number(Math.max(0, qRec).toFixed(2));
    processes.push({
      id: 'proc-rec',
      fromCode: 'Нз',
      toCode: 'Рек',
      label: `Рекуперация (КПД ${Math.round(recEff * 100)} %)`,
      kind: 'recuperation',
      powerKw: recuperationPowerKw,
      absPowerKw: recuperationPowerKw,
      condensateKgH: 0,
    });
    winterHeaterStart = ptRec;

    // Exhaust side exit temperature check for frosting risk
    exhaustAfterRecT = Number((exhaustT - recEff * (exhaustT - input.winterOutdoorT)).toFixed(1));
    // Обмерзание: вытяжной воздух выходит ниже 0 °C и при этом ниже своей точки росы,
    // то есть влага конденсируется на пластинах и замерзает.
    if (exhaustAfterRecT < 0 && exhaustAfterRecT < ptUd.tdpC) {
      recuperatorFrostRisk = true;
    }
    if (input.winterOutdoorT < 0 && exhaustT > 0) {
      // t_выход = t_уд − η·(t_уд − t_н) ≥ 0  ⇒  η ≤ t_уд / (t_уд − t_н)
      recuperatorMaxEffNoFrostPct = Math.floor((exhaustT / (exhaustT - input.winterOutdoorT)) * 100);
    }
  }

  // Winter supply point Пз (constant d from Нз)
  const ptPz = makePoint('Пз', 'Приток (зима)', 'winter', input.winterSupplyT, ptNz.dGKg, baroPa);
  points.push(ptPz);

  if (input.winterSupplyT < input.winterOutdoorT) {
    issues.push(
      `Зимой приток (${input.winterSupplyT} °C) холоднее наружного воздуха (${input.winterOutdoorT} °C): нагрев не нужен, мощность принята 0.`,
    );
  }

  const qHeatWithoutRec = Number(
    Math.max(0, (massFlowKgH * (ptPz.iKjKg - ptNz.iKjKg)) / 3600).toFixed(2),
  );
  const qHeat = Number(
    Math.max(0, (massFlowKgH * (ptPz.iKjKg - winterHeaterStart.iKjKg)) / 3600).toFixed(2),
  );

  processes.push({
    id: 'proc-heat',
    fromCode: winterHeaterStart.code,
    toCode: 'Пз',
    label: recEff > 0.01 ? 'Догрев после рекуператора' : 'Нагрев (зима)',
    kind: 'heating',
    powerKw: qHeat,
    absPowerKw: qHeat,
    condensateKgH: 0,
  });

  // Summer outdoor point Нл
  const dNl = PSY.d(input.summerOutdoorT, input.summerOutdoorPhi, baroPa);
  const ptNl = makePoint('Нл', 'Наружный (лето)', 'summer', input.summerOutdoorT, dNl, baroPa);
  points.push(ptNl);

  // Cooler outlet point О (if coolerOutT <= dew point or cooler saturation d < dNl, dehumidification occurs; else d stays dNl)
  const noCoolingNeeded = input.coolerOutT >= input.summerOutdoorT;
  const dCoolSat = PSY.d(input.coolerOutT, input.coolerOutPhi, baroPa);
  const hasDehumidification =
    !noCoolingNeeded &&
    Number.isFinite(ptNl.tdpC) &&
    (input.coolerOutT <= ptNl.tdpC || dCoolSat < ptNl.dGKg);
  const dO = hasDehumidification ? Math.min(ptNl.dGKg, dCoolSat) : ptNl.dGKg;
  const ptO = makePoint('О', 'После охладителя', 'summer', input.coolerOutT, dO, baroPa);
  points.push(ptO);
  if (noCoolingNeeded) {
    issues.push(
      `Летом после охладителя (${input.coolerOutT} °C) не холоднее наружного воздуха (${input.summerOutdoorT} °C): охлаждение не требуется, мощность принята 0.`,
    );
  }

  const qCoolRaw = noCoolingNeeded ? 0 : (massFlowKgH * (ptO.iKjKg - ptNl.iKjKg)) / 3600;
  const coolingPowerKw = noCoolingNeeded ? 0 : Number(Math.abs(Math.min(0, qCoolRaw)).toFixed(2));
  const condensateKgH = noCoolingNeeded
    ? 0
    : Number(Math.max(0, (massFlowKgH * (ptNl.dGKg - ptO.dGKg)) / 1000).toFixed(2));

  processes.push({
    id: 'proc-cool',
    fromCode: 'Нл',
    toCode: 'О',
    label: noCoolingNeeded
      ? 'Охлаждение не требуется'
      : hasDehumidification
        ? 'Охлаждение и осушение'
        : 'Сухое охлаждение',
    kind: 'cooling',
    powerKw: noCoolingNeeded ? 0 : Number(qCoolRaw.toFixed(2)),
    absPowerKw: coolingPowerKw,
    condensateKgH,
  });

  // Summer supply point Пл (optional reheat at constant d = dO)
  let reheatPowerKw = 0;
  if (input.summerSupplyT > input.coolerOutT + 0.1) {
    const ptPl = makePoint('Пл', 'Приток (лето)', 'summer', input.summerSupplyT, ptO.dGKg, baroPa);
    points.push(ptPl);
    reheatPowerKw = Number(
      Math.max(0, (massFlowKgH * (ptPl.iKjKg - ptO.iKjKg)) / 3600).toFixed(2),
    );
    processes.push({
      id: 'proc-reheat',
      fromCode: 'О',
      toCode: 'Пл',
      label: 'Вторичный подогрев',
      kind: 'reheat',
      powerKw: reheatPowerKw,
      absPowerKw: reheatPowerKw,
      condensateKgH: 0,
    });
  }

  return {
    baroPa,
    massFlowKgH,
    points,
    processes,
    heatingPowerKw: qHeat,
    heatingWithoutRecKw: qHeatWithoutRec,
    recuperationPowerKw,
    coolingPowerKw,
    reheatPowerKw,
    condensateKgH,
    hasDehumidification,
    summerDewPointC: ptNl.tdpC,
    recuperatorFrostRisk,
    exhaustAfterRecT,
    recuperatorMaxEffNoFrostPct,
    issues,
  };
}

/* ============================================================================
 * 5. EQUIPMENT SELECTION & COMPLETENESS HELPERS
 * ============================================================================ */

export interface VezaSelectionQuery {
  category: EquipmentCategory | 'all';
  airflowM3h?: number;
  pressurePa?: number;
  executionFilter?: string;
}

export interface VezaSelectionMatch {
  unit: VezaCatalogUnit;
  isPartialQuery: boolean;
  loadPercent: number | null;
  pressureNote: string;
  fitQuality: 'exact' | 'preliminary' | 'margin';
}

export function selectVezaUnits(
  catalog: VezaCatalogUnit[],
  query: VezaSelectionQuery,
): VezaSelectionMatch[] {
  const hasAirflow =
    typeof query.airflowM3h === 'number' && query.airflowM3h > 0;
  const hasPressure =
    typeof query.pressurePa === 'number' && query.pressurePa > 0;

  return catalog
    .filter((unit) => {
      if (query.category !== 'all' && unit.category !== query.category) {
        return false;
      }
      if (
        query.executionFilter &&
        query.executionFilter !== 'Все' &&
        !unit.executionOptions.some((opt) =>
          opt.toLowerCase().includes(query.executionFilter!.toLowerCase()),
        )
      ) {
        return false;
      }
      if (hasAirflow) {
        const L = query.airflowM3h!;
        if (L < unit.minAirflowM3h * 0.8 || L > unit.maxAirflowM3h * 1.05) {
          return false;
        }
      }
      if (hasPressure) {
        const P = query.pressurePa!;
        if (P < unit.minPressurePa * 0.7 || P > unit.maxPressurePa * 1.05) {
          return false;
        }
      }
      return true;
    })
    .map((unit) => {
      const loadPercent = hasAirflow
        ? Math.min(
            100,
            Math.max(
              15,
              Math.round((query.airflowM3h! / unit.maxAirflowM3h) * 100),
            ),
          )
        : null;

      const isPartialQuery = hasAirflow && !hasPressure;
      let pressureNote = `Рабочий диапазон: ${unit.minPressurePa}–${unit.maxPressurePa} Па`;
      let fitQuality: VezaSelectionMatch['fitQuality'] = 'exact';

      if (isPartialQuery) {
        pressureNote = `Напор не указан — доступный диапазон ${unit.minPressurePa}–${unit.maxPressurePa} Па`;
        fitQuality = 'preliminary';
      } else if (
        hasPressure &&
        query.pressurePa! > unit.maxPressurePa * 0.92
      ) {
        pressureNote = `Близко к границе напора (макс. ${unit.maxPressurePa} Па)`;
        fitQuality = 'margin';
      } else if (hasPressure) {
        pressureNote = `Точка ${query.pressurePa} Па в оптимальной зоне КПД (${unit.minPressurePa}–${unit.maxPressurePa} Па)`;
      }

      return {
        unit,
        isPartialQuery,
        loadPercent,
        pressureNote,
        fitQuality,
      };
    })
    .sort((a, b) => {
      if (a.loadPercent !== null && b.loadPercent !== null) {
        const distA = Math.abs(a.loadPercent - 75);
        const distB = Math.abs(b.loadPercent - 75);
        return distA - distB;
      }
      return a.unit.minAirflowM3h - b.unit.minAirflowM3h;
    });
}

export interface ItemMissingReport {
  filledCount: number;
  totalCount: number;
  missingLabels: string[];
  hasMinimumAirflow: boolean;
  isCompleteForExact: boolean;
}

export function evaluateItemCompleteness(
  item: RequestEquipmentItem,
): ItemMissingReport {
  const missingLabels: string[] = [];
  const needsThermal = item.category === 'ahu' || item.category === 'heater';
  const totalCount = needsThermal ? 6 : 4;
  let filledCount = 0;

  if (item.systemTag.trim().length > 0) {
    filledCount += 1;
  } else {
    missingLabels.push('Обозначение системы');
  }

  const hasMinimumAirflow =
    typeof item.airflowM3h === 'number' && item.airflowM3h > 0;
  if (hasMinimumAirflow) {
    filledCount += 1;
  } else {
    missingLabels.push('Расход воздуха L');
  }

  if (typeof item.pressurePa === 'number' && item.pressurePa > 0) {
    filledCount += 1;
  } else {
    missingLabels.push('Напор ΔP');
  }

  if (item.execution && item.execution !== 'Уточняется') {
    filledCount += 1;
  } else {
    missingLabels.push('Исполнение');
  }

  if (needsThermal) {
    if (
      typeof item.winterTempC === 'number' &&
      typeof item.supplyTempC === 'number'
    ) {
      filledCount += 1;
    } else {
      missingLabels.push('Температуры t° нар/прит');
    }
    if (item.heaterType && item.heaterType !== 'Уточняется') {
      filledCount += 1;
    } else {
      missingLabels.push('Тип нагревателя');
    }
  }

  const isCompleteForExact = missingLabels.length === 0;

  return {
    filledCount,
    totalCount,
    missingLabels,
    hasMinimumAirflow,
    isCompleteForExact,
  };
}

export interface RequestCompletenessSummary {
  percent: number;
  filledFields: number;
  totalFields: number;
  missingSummary: string[];
  canSaveDraft: boolean;
  canSubmitPreliminary: boolean;
  canSubmitExact: boolean;
  hasMissingPressure: boolean;
}

export function evaluateRequestCompleteness(
  title: string,
  items: RequestEquipmentItem[],
): RequestCompletenessSummary {
  if (items.length === 0) {
    return {
      percent: 0,
      filledFields: 0,
      totalFields: 0,
      missingSummary: ['Добавьте минимум одну позицию оборудования'],
      canSaveDraft: false,
      canSubmitPreliminary: false,
      canSubmitExact: false,
      hasMissingPressure: false,
    };
  }

  let filledFields = 0;
  let totalFields = 0;
  const missingSet = new Set<string>();
  let allHaveAirflow = true;
  let allComplete = true;
  let hasMissingPressure = false;

  for (const item of items) {
    const rep = evaluateItemCompleteness(item);
    filledFields += rep.filledCount;
    totalFields += rep.totalCount;
    if (!rep.hasMinimumAirflow) {
      allHaveAirflow = false;
    }
    if (!rep.isCompleteForExact) {
      allComplete = false;
    }
    if (!(typeof item.pressurePa === 'number' && item.pressurePa > 0)) {
      hasMissingPressure = true;
    }
    for (const lbl of rep.missingLabels) {
      missingSet.add(lbl);
    }
  }

  const percent =
    totalFields > 0 ? Math.round((filledFields / totalFields) * 100) : 0;
  const hasTitle = title.trim().length >= 3;

  return {
    percent,
    filledFields,
    totalFields,
    missingSummary: Array.from(missingSet),
    canSaveDraft: hasTitle && items.length > 0,
    canSubmitPreliminary: hasTitle && items.length > 0 && allHaveAirflow,
    canSubmitExact: hasTitle && items.length > 0 && allComplete,
    hasMissingPressure,
  };
}

export function formatCategoryLabel(category: EquipmentCategory): string {
  switch (category) {
    case 'ahu':
      return 'Приточно-вытяжная установка (ВЕРОСА)';
    case 'fan':
      return 'Вентилятор (ВРАН / ВРАВ / КРОС)';
    case 'valve':
      return 'Клапан (КПУ / КПД)';
    case 'heater':
      return 'Воздухонагреватель / Завеса';
  }
}

export function formatCategoryShort(category: EquipmentCategory): string {
  switch (category) {
    case 'ahu':
      return 'ЦК ВЕРОСА';
    case 'fan':
      return 'Вентилятор';
    case 'valve':
      return 'Клапан';
    case 'heater':
      return 'Отопление';
  }
}
