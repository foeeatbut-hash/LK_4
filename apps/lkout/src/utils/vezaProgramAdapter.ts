// Тонкий переход между LKOUT и программами подбора `@veza/selection`.
//
// Программы считают по настоящим каталогам ВЕЗА и одинаковы в LKOUT и LKIN.
// Здесь только то, что относится к кабинету: как из требования собрать вход
// программы, как из варианта программы получить вариант кабинета и каким
// типоразмерным рядом показать каталог на вкладке «Каталог».
import {
  CATALOG_SNAPSHOT,
  PROGRAMS,
  resultHash,
  type ProgramId,
  type ProgramInput,
  type SelectResult,
  type Variant,
} from '@veza/selection';
import type { Accessory, EquipmentCategory, Requirement, VezaCatalogUnit } from '../types/hvac';

export type ProgramCategory = Exclude<EquipmentCategory, 'ahu'>;

export function isProgramCategory(category: EquipmentCategory): category is ProgramCategory {
  return category === 'fan' || category === 'valve' || category === 'heater';
}

const numParam = (req: Requirement, key: string): number | undefined => {
  const f = req.params.find((p) => p.key === key);
  const n = f && f.value !== null && f.value !== '' ? Number(f.value) : NaN;
  return Number.isFinite(n) && n > 0 ? n : undefined;
};
const signedNumParam = (req: Requirement, key: string): number | undefined => {
  const f = req.params.find((p) => p.key === key);
  const n = f && f.value !== null && f.value !== undefined && f.value !== '' ? Number(f.value) : NaN;
  return Number.isFinite(n) ? n : undefined;
};
const textParam = (req: Requirement, key: string): string | undefined => {
  const f = req.params.find((p) => p.key === key);
  const s = f && f.value !== null && f.value !== undefined ? String(f.value).trim() : '';
  return s || undefined;
};

/**
 * Какая из трёх клапанных программ нужна. В требовании нет отдельного поля вида
 * клапана, поэтому смотрим явный параметр, а затем слова в названии и ограничениях:
 * противопожарные и дымовые — только слова «КПУ», «огнезадерж», «противопожар», «дым».
 */
export function programForRequirement(req: Requirement, category: ProgramCategory): ProgramId {
  if (category === 'fan') return 'osa-axial';
  if (category === 'heater') return 'hemah-heater';
  const kind = textParam(req, 'valveKind');
  if (kind === 'fire' || kind === 'check' || kind === 'air') return `${kind}-valve` as ProgramId;
  const text = `${req.title ?? ''} ${req.limits.join(' ')} ${textParam(req, 'execution') ?? ''}`;
  if (/КПУ|огнезадерж|противопожар|дымов|дымоудал|\bEI\s*\d+/i.test(text)) return 'fire-valve';
  if (/обратн|КЛАРА|ТЮЛЬПАН/i.test(text)) return 'check-valve';
  return 'air-valve';
}

// Исполнения кабинета → исполнения ОСА. «Дымоудаление» в каталоге — область
// применения, а не исполнение, поэтому остаётся общепромышленным: проверку по
// ней делает инженер.
const OSA_EXEC: Record<string, string> = {
  'Взрывозащищённое (В)': 'В',
  Общепромышленное: 'Н',
};

export function buildProgramInput(
  programId: ProgramId,
  req: Requirement,
  preferredExecution?: string,
): ProgramInput {
  const airflowM3h = numParam(req, 'airflowM3h');
  const exec = preferredExecution && preferredExecution !== 'Все' ? preferredExecution : textParam(req, 'execution');
  switch (programId) {
    case 'osa-axial':
      return {
        airflowM3h,
        pressurePa: numParam(req, 'pressurePa'),
        execution: exec ? OSA_EXEC[exec] ?? 'Н' : 'Н',
      };
    case 'hemah-heater':
      return {
        airflowM3h,
        heatKw: numParam(req, 'heatKw'),
        tInC: signedNumParam(req, 'winterTempC'),
        tOutC: signedNumParam(req, 'supplyTempC'),
      };
    case 'fire-valve': {
      const allowedEi = new Set(
        CATALOG_SNAPSHOT.valves.families
          .map((f) => (f.ei != null ? String(f.ei) : null))
          .filter((v): v is string => v !== null),
      );
      const m = `${req.title ?? ''} ${req.limits.join(' ')}`.match(/EI\s*(\d+)/i);
      const regexEi = m?.[1] && allowedEi.has(m[1]) ? m[1] : undefined;
      return {
        airflowM3h,
        eiMin: textParam(req, 'eiMin') ?? regexEi,
        valveType: /дым/i.test(`${req.title ?? ''} ${exec ?? ''}`) ? 'SMOKE' : undefined,
      };
    }
    default:
      return { airflowM3h, pressurePa: numParam(req, 'pressurePa') };
  }
}

export interface ProgramRun {
  programId: ProgramId;
  input: ProgramInput;
  result: SelectResult;
}

export function runProgramForRequirement(
  req: Requirement,
  category: ProgramCategory,
  preferredExecution?: string,
): ProgramRun {
  const programId = programForRequirement(req, category);
  const input = buildProgramInput(programId, req, preferredExecution);
  const result = PROGRAMS[programId].select(input, CATALOG_SNAPSHOT);
  // Недостающие данные программа называет сама («Не указано поле …»); добавляем,
  // что именно принято по умолчанию, чтобы проектировщик не принял их за введённые.
  if (
    programId === 'hemah-heater' &&
    input.heatKw === undefined &&
    (input.tInC === undefined || input.tOutC === undefined)
  ) {
    const missingTemps: string[] = [];
    if (input.tInC === undefined) missingTemps.push('tнар = −26 °C');
    if (input.tOutC === undefined) missingTemps.push('tприт = +20 °C');
    result.warnings.push({
      code: 'defaults_used',
      text:
        missingTemps.length === 2
          ? 'Мощность не задана: нагрев принят по умолчанию с −26 до +20 °C.'
          : `Мощность не задана: по умолчанию принято ${missingTemps.join(', ')}.`,
    });
  }
  return { programId, input, result };
}

export const variantResultHash = (input: ProgramInput, variant: Variant): string => resultHash(input, variant);

/**
 * Комплектация. Берём только то, что есть в каталоге: привод клапана — из выбора
 * программы, а для ОСА — перечень «Дополнительной комплектации» каталога
 * (необязательные позиции, проектировщик включает сам).
 */
export function programAccessories(programId: ProgramId, variant: Variant): Accessory[] {
  const id = `acc-${variant.modelId}`;
  if (programId === 'osa-axial') {
    return [
      ['ВКО-ОСА', 'Входной коллектор'],
      ['ЗОНТ-ОСА', 'Защита от атмосферных осадков'],
      ['МОП-ОСА', 'Монтажная опора'],
      ['СОМ', 'Соединитель мягкий'],
      ['СЕП', 'Сетка защитная проволочная'],
    ].map(([model, name]) => ({
      id: `${id}-${model}`, name, model, qty: 1, unit: 'шт', needed: false, origin: 'module', supplier: 'ВЕЗА',
    }));
  }
  const act = variant.values.find((v) => v.key === 'actuator');
  if (act) {
    const [count, code] = String(act.value).split('×');
    return [{
      id: `${id}-act`, name: 'Электропривод', model: code, qty: Number(count) || 1, unit: 'шт', needed: true,
      origin: 'module', supplier: 'ВЕЗА',
    }];
  }
  return [];
}

/* ----------------------- типоразмерный ряд для вкладки «Каталог» ----------------------- */

const ru = (n: number) => String(n).replace('.', ',');

/**
 * Единицы каталога кабинета для ОСА, клапанов и нагревателей — из снимка каталога,
 * чтобы вкладка «Каталог» и подбор показывали одни и те же изделия.
 */
export function programCatalogUnits(): VezaCatalogUnit[] {
  const out: VezaCatalogUnit[] = [];
  for (const s of CATALOG_SNAPSHOT.osa.sizes) {
    const powers = s.curves.map((c) => c.powerKw);
    out.push({
      id: `osa-${s.size}-${s.poles}`,
      series: 'ОСА 300/301',
      model: `ОСА 300/301-${s.size}, ${s.poles} полюса`,
      category: 'fan',
      minAirflowM3h: Math.round(s.envelope.qMaxM3h * 0.15),
      maxAirflowM3h: s.envelope.qMaxM3h,
      minPressurePa: 0,
      maxPressurePa: s.envelope.pMaxPa,
      powerKw: `${ru(Math.min(...powers))}–${ru(Math.max(...powers))} кВт`,
      noiseDb: 0,
      dimensionsMm: `Ø${s.diameterMm}`,
      executionOptions: ['Общепромышленное', 'Взрывозащищённое (В)'],
      bimFormats: [],
      summary: `Осевой вентилятор, ${s.curves.length} кривых; область параметров оценена, мощности — по таблице каталога, стр. ${s.page} PDF.`,
    });
  }
  const vel: Record<string, number> = { air: 6, fire: 10, check: 8 };
  for (const f of CATALOG_SNAPSHOT.valves.families) {
    const shape = f.shapes.includes('rect') && f.h && f.w ? 'rect' : 'round';
    const maxGross = shape === 'rect'
      ? (f.h![1] * f.w![1]) / 1e6
      : (Math.PI / 4) * ((f.d?.[1] ?? 1000) / 1000) ** 2;
    const minGross = shape === 'rect'
      ? (f.h![0] * f.w![0]) / 1e6
      : (Math.PI / 4) * ((f.d?.[0] ?? 100) / 1000) ** 2;
    const v = Math.min(vel[f.kind] ?? 8, f.maxVelocityMs ?? 99);
    const ratio = CATALOG_SNAPSHOT.valves.freeAreaRatio;
    out.push({
      id: f.id,
      series: f.code,
      model: f.title,
      category: 'valve',
      minAirflowM3h: Math.round(minGross * ratio * (f.minVelocityMs ?? 1) * 3600),
      maxAirflowM3h: Math.round(maxGross * ratio * v * 3600),
      minPressurePa: 0,
      maxPressurePa: f.pressurePa ?? 1500,
      powerKw: f.ei ? `EI ${f.ei}` : f.kind === 'check' ? 'Без привода' : 'Привод НЕМАН',
      noiseDb: 0,
      dimensionsMm: shape === 'rect' ? `${f.h![0]}–${f.h![1]} × ${f.w![0]}–${f.w![1]}` : `Ø${f.d?.[0] ?? 100}–${f.d?.[1] ?? 1000}`,
      executionOptions: f.ei ? ['Общепромышленное', 'Дымоудаление (ДУ)'] : ['Общепромышленное'],
      bimFormats: [],
      summary: `${f.title}; стр. ${f.introPage} PDF каталога ${f.edition}.`,
    });
  }
  for (const it of CATALOG_SNAPSHOT.heaters.ladder) {
    const a = (it.widthMm * it.heightMm) / 1e6;
    out.push({
      id: `heater-${it.id}`,
      series: 'Воздухонагреватель',
      model: `Воздухонагреватель ${it.widthMm}×${it.heightMm}`,
      category: 'heater',
      minAirflowM3h: Math.round(a * 1.5 * 3600),
      maxAirflowM3h: Math.round(a * 4.5 * 3600),
      minPressurePa: 0,
      maxPressurePa: 300,
      powerKw: 'по расчёту',
      noiseDb: 0,
      dimensionsMm: `${it.widthMm} × ${it.heightMm}`,
      executionOptions: ['Общепромышленное'],
      bimFormats: [],
      summary: 'Условный типоразмер: в каталогах нет воздухонагревателей, мощность оценивается.',
    });
  }
  return out;
}
