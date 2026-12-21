import type { ActuatorRef, CatalogSnapshot, ValveFamily } from '../types';
import { AIR_DENSITY } from '../util';

export const ROUND_SERIES = [100, 125, 140, 150, 160, 180, 200, 225, 250, 280, 315, 355, 400, 450, 500, 560, 630, 710, 800, 900, 1000, 1120, 1250];

export interface SizeOption {
  shape: 'rect' | 'round';
  /** Для прямоугольного: высота, ширина, мм. Для круглого: d в h, w = d. */
  h: number;
  w: number;
  grossM2: number;
  freeM2: number;
  /** Живое сечение прочитано из таблицы каталога. */
  exactArea: boolean;
  /** Страница таблицы, если сечение из таблицы. */
  tablePage?: number;
}

const rectValues = (range: [number, number], step: number): number[] => {
  const [lo, hi] = range;
  const out = [lo];
  for (let v = Math.ceil((lo + 1) / step) * step; v <= hi; v += step) out.push(v);
  if (out[out.length - 1] !== hi && hi % step !== 0) out.push(hi);
  return out;
};

/** Все типоразмеры семейства: ряд из таблицы каталога или сетка 50 мм в его пределах. */
export function sizeOptions(f: ValveFamily, ratio: number, shape: 'any' | 'rect' | 'round'): SizeOption[] {
  const out: SizeOption[] = [];
  if ((shape === 'any' || shape === 'rect') && f.shapes.includes('rect') && f.h && f.w) {
    if (f.freeArea?.length) {
      for (const t of f.freeArea) {
        for (const row of t.rows) {
          if (row.h < f.h[0] || row.h > f.h[1]) continue;
          t.cols.forEach((w, i) => {
            if (w < f.w![0] || w > f.w![1]) return;
            out.push({ shape: 'rect', h: row.h, w, grossM2: (row.h * w) / 1e6, freeM2: row.areas[i]!, exactArea: true, tablePage: t.page });
          });
        }
      }
    } else {
      const step = f.step ?? 50;
      for (const h of rectValues(f.h, step)) {
        for (const w of rectValues(f.w, 50)) {
          const gross = (h * w) / 1e6;
          out.push({ shape: 'rect', h, w, grossM2: gross, freeM2: gross * ratio, exactArea: false });
        }
      }
    }
  }
  if ((shape === 'any' || shape === 'round') && f.shapes.includes('round')) {
    const series = f.dSeries ?? ROUND_SERIES.filter((d) => f.d && d >= f.d[0] && d <= f.d[1]);
    for (const d of series) {
      if (f.d && (d < f.d[0] || d > f.d[1])) continue;
      const gross = (Math.PI / 4) * (d / 1000) ** 2;
      out.push({ shape: 'round', h: d, w: d, grossM2: gross, freeM2: gross * ratio, exactArea: false });
    }
  }
  return out;
}

export interface Pick {
  size: SizeOption;
  /** Скорость в живом сечении, м/с. */
  vFree: number;
  /** Скорость в сечении воздуховода (габарит клапана), м/с. */
  vDuct: number;
}

/**
 * Берёт наименьший по габариту типоразмер, у которого скорость в живом сечении
 * не выше допустимой (и не ниже `vMin`). Вытянутые сечения (больше 1:3)
 * считаются только если других нет — так же выбирает проектировщик.
 */
export function pickSize(opts: SizeOption[], airflowM3h: number, vMax: number, vMin = 0): Pick | undefined {
  const q = airflowM3h / 3600;
  let best: { p: Pick; score: number } | undefined;
  for (const s of opts) {
    const vFree = q / s.freeM2;
    if (vFree > vMax || vFree < vMin) continue;
    const aspect = s.shape === 'round' ? 1 : Math.max(s.h / s.w, s.w / s.h);
    const score = s.grossM2 * (aspect > 3 ? 100 : 1) * (1 + 0.02 * Math.abs(aspect - 1.5));
    if (!best || score < best.score) best = { p: { size: s, vFree, vDuct: q / s.grossM2 }, score };
  }
  return best?.p;
}

/** Потеря давления открытого клапана по скорости в сечении воздуховода: ΔP = ζ·ρ·v²/2. */
export const pressureDropPa = (zeta: number, vDuct: number): number => zeta * AIR_DENSITY * vDuct * vDuct / 2;

export interface ActuatorPick {
  actuator: ActuatorRef;
  count: number;
  needNm: number;
}

/**
 * Привод по оценочному моменту. Момент каталог даёт в карточках приводов, а
 * удельный момент на площадь клапана — в таблицах комплектации, которые в
 * разобранном тексте не читаются, поэтому потребность оценивается.
 */
export function pickActuator(catalog: CatalogSnapshot, grossM2: number, voltage: 24 | 230, perM2Nm: number): ActuatorPick | undefined {
  const need = Math.max(2, perM2Nm * grossM2) * 1.25;
  const pool = catalog.valves.actuators.filter((a) => a.voltage === voltage && !a.springReturn);
  if (!pool.length) return undefined;
  const fit = pool.find((a) => a.torqueNm >= need);
  if (fit) return { actuator: fit, count: 1, needNm: need };
  const biggest = pool[pool.length - 1]!;
  return { actuator: biggest, count: Math.ceil(need / biggest.torqueNm), needNm: need };
}

export function familySource(f: ValveFamily, size?: SizeOption): { file: string; edition: string; page: number } {
  return { file: f.file, edition: f.edition, page: size?.tablePage ?? f.introPage };
}
