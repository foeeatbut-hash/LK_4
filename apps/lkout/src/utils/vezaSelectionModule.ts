import type {
  Accessory,
  CalcField,
  EquipmentCategory,
  EquipmentPosition,
  FieldSource,
  Requirement,
  SelectionOperatingPoint,
  SelectionVariantSummary,
  VezaCatalogUnit,
} from '../types/hvac';
import { CATALOG_SNAPSHOT, PROGRAMS, type ProgramId } from '@veza/selection';
import { selectVezaUnits } from './hvacCalculations';
import {
  isProgramCategory,
  programAccessories,
  runProgramForRequirement,
  variantResultHash,
} from './vezaProgramAdapter';

// ВЕРОСА (ahu) остаётся примером без каталога; остальные категории считают
// программы подбора `@veza/selection` на настоящих каталогах ВЕЗА.
export type VezaSelectionModuleId = 'verosa-web' | ProgramId;

export interface VezaModuleDescriptor {
  id: VezaSelectionModuleId;
  name: string;
  shortName: string;
  category: EquipmentCategory;
  moduleVersion: string;
  catalogVersion: string;
  catalogDate: string;
  description: string;
}

const programDescriptor = (
  id: ProgramId,
  category: EquipmentCategory,
  shortName: string,
  description: string,
): VezaModuleDescriptor => ({
  id,
  name: PROGRAMS[id].descriptor.title,
  shortName,
  category,
  moduleVersion: `v${PROGRAMS[id].descriptor.version}`,
  catalogVersion: CATALOG_SNAPSHOT.editions[id],
  catalogDate: CATALOG_SNAPSHOT.editions[id],
  description,
});

export const VEZA_SELECTION_MODULES: Record<EquipmentCategory, VezaModuleDescriptor> = {
  ahu: {
    id: 'verosa-web',
    name: 'ВЕЗА-Подбор ВЕРОСА',
    shortName: 'ВЕРОСА Web',
    category: 'ahu',
    moduleVersion: 'v4.8.2',
    catalogVersion: '2026.11',
    catalogDate: '12.11.2026',
    description: 'Центральные кондиционеры и приточные установки с рекуперацией, i-d и BIM.',
  },
  fan: programDescriptor(
    'osa-axial',
    'fan',
    'ОСА 300/301',
    'Осевые вентиляторы ОСА 300/301: типоразмер, кривая и двигатель по таблицам каталога.',
  ),
  valve: programDescriptor(
    'air-valve',
    'valve',
    'Клапаны ВЕЗА',
    'Воздушные, противопожарные и обратные клапаны: размер по расходу и скорости, привод.',
  ),
  heater: programDescriptor(
    'hemah-heater',
    'heater',
    'Воздухонагреватели',
    'Воздухонагреватели: типоразмер по расходу и мощности (оценка).',
  ),
};

export interface VezaModuleRequest {
  requirement: Requirement;
  preferredExecution?: string;
}

export interface VezaSelectionVariant extends SelectionVariantSummary {
  accessories: Accessory[];
  docs: EquipmentPosition['docs'];
  summary: string;
  bimFormats: string[];
  isPartialPoint: boolean;
  /** Подбор по оценочным данным (по правилам проверки такая позиция идёт инженеру). */
  estimated?: boolean;
  estimatedReasons?: string[];
  /** Страница каталога-источника. */
  sourceLabel?: string;
  sourceFile?: string;
  sourcePage?: number;
  /** Хэш результата: версия подбора, по которой позиция становится `stale`. */
  resultHash?: string;
  /** Ключевые величины с признаком «из таблицы каталога / оценка». */
  keyValues?: Array<{ label: string; value: string; exact: boolean }>;
  traits?: Record<string, boolean | undefined>;
}

export interface VezaModuleResponse {
  moduleId: VezaSelectionModuleId;
  moduleName: string;
  moduleVersion: string;
  catalogVersion: string;
  computedAt: string;
  requirementId: string;
  requirementRevision: number;
  variants: VezaSelectionVariant[];
  /** true — данные примерные и не из каталога (ВЕРОСА). */
  isExample: boolean;
  /** Издание каталога человеческим текстом (для подписи экрана). */
  catalogEdition: string;
  warnings: string[];
  estimated: boolean;
}

export function normalizeRequirementCategory(category: string): EquipmentCategory {
  const lower = category.toLowerCase();
  if (lower === 'valve' || lower.includes('клап') || lower.includes('кпу')) {
    return 'valve';
  }
  if (lower === 'heater' || lower.includes('завес') || lower.includes('нагрев') || lower.includes('калориф')) {
    return 'heater';
  }
  if (
    lower === 'fan' ||
    lower.includes('вент') ||
    lower.includes('вран') ||
    /(^|[^а-яё])ду([^а-яё]|$)/i.test(lower)
  ) {
    return 'fan';
  }
  return 'ahu';
}

export function getRequirementNumericParam(req: Requirement, key: string): number | undefined {
  const field = req.params.find((p) => p.key === key);
  if (!field || field.value === null || field.value === undefined || field.value === '') {
    return undefined;
  }
  const num = Number(field.value);
  return Number.isFinite(num) && num > 0 ? num : undefined;
}

export function getRequirementTextParam(req: Requirement, key: string): string | undefined {
  const field = req.params.find((p) => p.key === key);
  if (!field || field.value === null || field.value === undefined) return undefined;
  const s = String(field.value).trim();
  return s || undefined;
}

function buildModuleAccessories(unit: VezaCatalogUnit, heatKw?: number): Accessory[] {
  if (unit.category === 'ahu') {
    const items: Accessory[] = [
      {
        id: `acc-${unit.id}-shau`,
        name: 'Шкаф автоматики и управления (Modbus RTU)',
        model: `ШАУ-ВЕРОСА-${unit.series}`,
        qty: 1,
        unit: 'шт',
        needed: true,
        origin: 'module',
        supplier: 'ВЕЗА',
        massKg: 18,
      },
      {
        id: `acc-${unit.id}-flex`,
        name: 'Гибкие вставки приток / забор',
        model: `ГВ-${unit.series}`,
        qty: 2,
        unit: 'шт',
        needed: true,
        origin: 'module',
        supplier: 'ВЕЗА',
        massKg: 4.5,
      },
      {
        id: `acc-${unit.id}-vibro`,
        name: 'Комплект виброопор под раму установки',
        model: 'ВОП-М12',
        qty: 6,
        unit: 'шт',
        needed: true,
        origin: 'module',
        supplier: 'ВЕЗА',
        massKg: 3.6,
      },
    ];
    if (heatKw !== undefined && heatKw > 0) {
      items.push({
        id: `acc-${unit.id}-sur`,
        name: 'Узел обвязки водяного воздухонагревателя (СУР)',
        model: heatKw && heatKw > 45 ? 'СУР-25-3Х' : 'СУР-20-3Х',
        qty: 1,
        unit: 'компл.',
        needed: true,
        origin: 'module',
        supplier: 'ВЕЗА',
        massKg: 14,
      });
    }
    return items;
  }

  if (unit.category === 'fan') {
    return [
      {
        id: `acc-${unit.id}-vfd`,
        name: 'Преобразователь частоты (ПЧ)',
        model: `ПЧВ-ВЕЗА (${unit.powerKw})`,
        qty: 1,
        unit: 'шт',
        needed: true,
        origin: 'module',
        supplier: 'ВЕЗА',
        massKg: 6.5,
      },
      {
        id: `acc-${unit.id}-flex`,
        name: 'Гибкая вставка на всасывание / нагнетание',
        model: `ГВ-ВРАН`,
        qty: 2,
        unit: 'шт',
        needed: true,
        origin: 'module',
        supplier: 'ВЕЗА',
        massKg: 3.2,
      },
      {
        id: `acc-${unit.id}-vibro`,
        name: 'Пружинные виброизоляторы ДО',
        model: 'ДО-39',
        qty: 4,
        unit: 'шт',
        needed: true,
        origin: 'module',
        supplier: 'ВЕЗА',
        massKg: 4.0,
      },
    ];
  }

  if (unit.category === 'valve') {
    return [
      {
        id: `acc-${unit.id}-act`,
        name: 'Электропривод с возвратной пружиной 24В / 220В',
        model: 'ВЕЗА-Привод ЭП-15',
        qty: 1,
        unit: 'шт',
        needed: true,
        origin: 'module',
        supplier: 'ВЕЗА',
        massKg: 1.8,
      },
    ];
  }

  return [
    {
      id: `acc-${unit.id}-ctrl`,
      name: 'Пульт управления с термостатом и узлом обвязки',
      model: 'ПУ-AeroBlast',
      qty: 1,
      unit: 'компл.',
      needed: true,
      origin: 'module',
      supplier: 'ВЕЗА',
      massKg: 2.4,
    },
  ];
}

function buildModuleDocs(unit: VezaCatalogUnit): EquipmentPosition['docs'] {
  const docs: EquipmentPosition['docs'] = [
    {
      kind: 'pdf',
      label: `Лист подбора ${unit.model} (PDF)`,
      url: `#doc/${unit.id}/selection-sheet.pdf`,
    },
    {
      kind: 'passport',
      label: `Паспорт и руководство ${unit.series}`,
      url: `#doc/${unit.id}/passport.pdf`,
    },
  ];
  for (const fmt of unit.bimFormats) {
    const upper = fmt.toUpperCase();
    if (upper.includes('RFA') || upper.includes('REVIT')) {
      docs.push({ kind: 'rfa', label: `Семейство Revit (.rfa)`, url: `#doc/${unit.id}/model.rfa` });
    } else if (upper.includes('DWG')) {
      docs.push({ kind: 'dwg', label: `Габаритный чертёж (.dwg)`, url: `#doc/${unit.id}/drawing.dwg` });
    } else if (upper.includes('IFC')) {
      docs.push({ kind: 'ifc', label: `BIM-модель (.ifc)`, url: `#doc/${unit.id}/model.ifc` });
    }
  }
  return docs;
}

function buildVariantReason(
  unit: VezaCatalogUnit,
  loadPercent: number | null,
  airflowM3h: number | undefined,
  pressurePa: number | undefined,
  rankIndex: number,
  noiseLimitDbA?: number,
): { reason: string; score: number } {
  const parts: string[] = [];
  let score = 96 - rankIndex * 8;

  if (loadPercent !== null) {
    if (loadPercent >= 55 && loadPercent <= 82) {
      parts.push(`оптимальная загрузка ${loadPercent} % (макс. КПД)`);
      score += 4;
    } else if (loadPercent < 55) {
      parts.push(`загрузка ${loadPercent} % — значительный запас по расходу`);
      score -= 4;
    } else {
      parts.push(`загрузка ${loadPercent} % — компактный типоразмер, запас минимальный`);
      score -= 6;
    }
  } else if (airflowM3h) {
    parts.push(`диапазон ${unit.minAirflowM3h.toLocaleString('ru-RU')}–${unit.maxAirflowM3h.toLocaleString('ru-RU')} м³/ч`);
  }

  if (pressurePa) {
    if (pressurePa <= unit.maxPressurePa * 0.85) {
      parts.push(`напор ${pressurePa} Па с запасом (до ${unit.maxPressurePa} Па)`);
    } else {
      parts.push(`напор ${pressurePa} Па близок к границе характеристики (${unit.maxPressurePa} Па)`);
      score -= 5;
    }
  } else {
    parts.push(`предварительный подбор без ΔP (диапазон ${unit.minPressurePa}–${unit.maxPressurePa} Па)`);
  }

  if (noiseLimitDbA && unit.noiseDb > noiseLimitDbA + 20) {
    parts.push(`шум ${unit.noiseDb} дБА — потребуется шумоглушитель`);
    score -= 3;
  }

  const label = parts.join('; ');
  return {
    reason: label.charAt(0).toUpperCase() + label.slice(1),
    score: Math.max(55, Math.min(99, score)),
  };
}

/**
 * External VEZA Selection Module Contract stub (Plan 1.6).
 * Input: Requirement (+ optional execution override).
 * Output: Ranked variants with operating point, match reason, accessories, docs, and module/catalog versions.
 */
export function runVezaSelectionModule(
  request: VezaModuleRequest,
  catalog: VezaCatalogUnit[],
): VezaModuleResponse {
  const { requirement } = request;
  const category = normalizeRequirementCategory(requirement.category);
  const descriptor = VEZA_SELECTION_MODULES[category];

  if (isProgramCategory(category)) {
    return runProgramModule(request, category);
  }

  const airflowM3h = getRequirementNumericParam(requirement, 'airflowM3h');
  const pressurePa = getRequirementNumericParam(requirement, 'pressurePa');
  const heatKw = getRequirementNumericParam(requirement, 'heatKw');
  const coolKw = getRequirementNumericParam(requirement, 'coolKw');
  const noiseLimitDbA = getRequirementNumericParam(requirement, 'noiseLimitDbA');
  const executionFilter =
    request.preferredExecution ||
    getRequirementTextParam(requirement, 'execution') ||
    'Все';

  let matches = selectVezaUnits(catalog, {
    category,
    airflowM3h,
    pressurePa,
    executionFilter,
  });

  // If strict pressure or execution yields no matches, relax pressure/execution to show closest alternatives with clear reason
  if (matches.length === 0) {
    matches = selectVezaUnits(catalog, {
      category,
      airflowM3h,
      executionFilter: 'Все',
    });
  }
  if (matches.length === 0) {
    matches = selectVezaUnits(catalog, { category });
  }

  const variants: VezaSelectionVariant[] = matches.slice(0, 4).map((m, idx) => {
    const effectiveL = airflowM3h ?? Math.round((m.unit.minAirflowM3h + m.unit.maxAirflowM3h) / 2);
    const { reason, score } = buildVariantReason(
      m.unit,
      m.loadPercent,
      airflowM3h,
      pressurePa,
      idx,
      noiseLimitDbA,
    );
    const operatingPoint: SelectionOperatingPoint = {
      airflowM3h: effectiveL,
      pressurePa,
      heatKw,
      coolKw,
      loadPercent: m.loadPercent,
      motorPowerKw: m.unit.powerKw,
      noiseDbA: m.unit.noiseDb,
      dimensionsMm: m.unit.dimensionsMm,
    };

    return {
      unitId: m.unit.id,
      model: m.unit.model,
      series: m.unit.series,
      category: m.unit.category,
      execution:
        executionFilter !== 'Все'
          ? executionFilter
          : m.unit.executionOptions?.[0] || 'Общепромышленное',
      recommended: idx === 0,
      matchScore: score,
      reason,
      operatingPoint,
      accessories: buildModuleAccessories(m.unit, heatKw),
      docs: buildModuleDocs(m.unit),
      summary: m.unit.summary,
      bimFormats: m.unit.bimFormats,
      isPartialPoint: !pressurePa,
    };
  });

  // Sort by matchScore descending and ensure top variant is marked recommended
  variants.sort((a, b) => b.matchScore - a.matchScore);
  variants.forEach((v, idx) => {
    v.recommended = idx === 0;
  });

  return {
    moduleId: descriptor.id,
    moduleName: descriptor.name,
    moduleVersion: descriptor.moduleVersion,
    catalogVersion: descriptor.catalogVersion,
    computedAt: new Date().toISOString(),
    requirementId: requirement.id,
    requirementRevision: requirement.revision ?? 1,
    variants,
    isExample: true,
    catalogEdition: `${descriptor.catalogVersion}, ${descriptor.catalogDate}`,
    warnings: [],
    estimated: false,
  };
}

/** Подбор по программам `@veza/selection`: вариант программы → вариант кабинета. */
function runProgramModule(
  request: VezaModuleRequest,
  category: Exclude<EquipmentCategory, 'ahu'>,
): VezaModuleResponse {
  const { requirement } = request;
  const run = runProgramForRequirement(requirement, category, request.preferredExecution);
  const prog = PROGRAMS[run.programId].descriptor;
  const heatKw = getRequirementNumericParam(requirement, 'heatKw');
  const variants: VezaSelectionVariant[] = run.result.variants.map((v, idx) => {
    const num = (key: string) => {
      const x = v.values.find((k) => k.key === key)?.value;
      return typeof x === 'number' ? x : undefined;
    };
    const size = v.values.find((k) => k.key === 'size' || k.key === 'section')?.value;
    const motorKw = num('motorKw');
    const operatingPoint: SelectionOperatingPoint = {
      airflowM3h: v.operatingPoint.airflowM3h ?? 0,
      pressurePa: v.operatingPoint.pressurePa ?? getRequirementNumericParam(requirement, 'pressurePa'),
      heatKw: v.operatingPoint.heatKw ?? heatKw,
      loadPercent: null,
      motorPowerKw: motorKw !== undefined ? `${motorKw} кВт` : undefined,
      dimensionsMm: typeof size === 'string' ? size.replace('×', ' × ') : undefined,
    };
    const reason = [v.margin?.text, v.estimated ? 'оценочно' : null].filter(Boolean).join('; ');
    return {
      unitId: v.modelId,
      model: v.designation,
      series: v.series,
      category,
      execution: v.execution ?? 'Общепромышленное',
      recommended: idx === 0,
      matchScore: Math.max(55, 96 - idx * 8),
      reason: reason.charAt(0).toUpperCase() + reason.slice(1),
      operatingPoint,
      accessories: programAccessories(run.programId, v),
      docs: [
        {
          kind: 'pdf',
          label: `Каталог ВЕЗА: ${v.source.label}`,
          url: `#catalog/${encodeURIComponent(v.source.file)}?page=${v.source.page}`,
        },
      ],
      summary: `${prog.title}. ${v.estimatedReasons[0] ?? ''}`.trim(),
      bimFormats: [],
      isPartialPoint: v.estimated,
      estimated: v.estimated,
      estimatedReasons: v.estimatedReasons,
      sourceLabel: v.source.label,
      sourceFile: v.source.file,
      sourcePage: v.source.page,
      resultHash: variantResultHash(run.input, v),
      keyValues: v.values.map((k) => ({
        label: k.label,
        value: `${k.value}${k.unit ? ` ${k.unit}` : ''}`,
        exact: k.exact,
      })),
      traits: { ...v.traits },
    };
  });
  return {
    moduleId: run.programId,
    moduleName: prog.title,
    moduleVersion: `v${prog.version}`,
    catalogVersion: run.result.catalogEdition,
    computedAt: new Date().toISOString(),
    requirementId: requirement.id,
    requirementRevision: requirement.revision ?? 1,
    variants,
    isExample: false,
    catalogEdition: run.result.catalogEdition,
    warnings: run.result.warnings.map((w) => w.text),
    estimated: run.result.estimated,
  };
}

/**
 * Converts an accepted VEZA selection module variant into a persisted EquipmentPosition
 * that remembers its Requirement, Requirement revision, source calculation, and module/catalog versions.
 */
export function buildPositionFromSelection(params: {
  requirement: Requirement;
  moduleResponse: VezaModuleResponse;
  variant: VezaSelectionVariant;
  existingPositionId?: string;
}): EquipmentPosition {
  const { requirement, moduleResponse, variant, existingPositionId } = params;
  const nowIso = new Date().toISOString();
  const catalogSource: FieldSource = {
    kind: 'catalog',
    refId: `${moduleResponse.moduleId}:${variant.unitId}`,
    revision: requirement.revision ?? 1,
    label: `${moduleResponse.moduleName} ${moduleResponse.moduleVersion} (кат. ${moduleResponse.catalogVersion})`,
  };

  const posParams: CalcField[] = [
    {
      key: 'airflowM3h',
      value: variant.operatingPoint.airflowM3h,
      unit: 'м³/ч',
      source:
        requirement.params.find((p) => p.key === 'airflowM3h')?.source ?? catalogSource,
    },
  ];

  if (variant.operatingPoint.pressurePa) {
    posParams.push({
      key: 'pressurePa',
      value: variant.operatingPoint.pressurePa,
      unit: 'Па',
      source:
        requirement.params.find((p) => p.key === 'pressurePa')?.source ?? catalogSource,
    });
  }
  if (variant.operatingPoint.heatKw) {
    posParams.push({
      key: 'heatKw',
      value: variant.operatingPoint.heatKw,
      unit: 'кВт',
      source:
        requirement.params.find((p) => p.key === 'heatKw')?.source ?? catalogSource,
    });
  }
  if (variant.operatingPoint.coolKw) {
    posParams.push({
      key: 'coolKw',
      value: variant.operatingPoint.coolKw,
      unit: 'кВт',
      source:
        requirement.params.find((p) => p.key === 'coolKw')?.source ?? catalogSource,
    });
  }
  if (variant.operatingPoint.dimensionsMm) {
    posParams.push({
      key: 'dimensionsMm',
      value: variant.operatingPoint.dimensionsMm,
      unit: 'мм',
      source: catalogSource,
    });
  }
  if (variant.operatingPoint.motorPowerKw) {
    const rawMotor = String(variant.operatingPoint.motorPowerKw).trim();
    const cleanedMotor = rawMotor.replace(/\s*(?:квт|kw)\.?$/i, '').trim();
    posParams.push({
      key: 'motorPowerKw',
      value: cleanedMotor || rawMotor,
      unit: 'кВт',
      source: catalogSource,
    });
  }
  if (variant.operatingPoint.noiseDbA) {
    posParams.push({
      key: 'noiseDbA',
      value: variant.operatingPoint.noiseDbA,
      unit: 'дБА',
      source: catalogSource,
    });
  }

  const kindLabel =
    variant.category === 'ahu'
      ? 'Центральный кондиционер / ПВУ'
      : variant.category === 'fan'
        ? 'Вентилятор'
        : variant.category === 'valve'
          ? 'Клапан'
          : 'Воздушно-тепловая завеса / АВО';

  return {
    id: existingPositionId || `pos-${Date.now()}`,
    projectId: requirement.projectId,
    systemTag: requirement.systemTag,
    kind: kindLabel,
    model: variant.model,
    series: variant.series,
    execution: variant.execution,
    params: posParams,
    qty: 1,
    unit: 'шт',
    supplier: 'ВЕЗА',
    state: variant.isPartialPoint ? 'preliminary' : 'selected',
    requirementId: requirement.id,
    requirementRevision: requirement.revision ?? 1,
    sourceCalcId: requirement.sourceCalcId,
    sourceCalcRevision: requirement.sourceCalcRevision,
    selectionId: `sel-${moduleResponse.moduleId}-${Date.now()}`,
    moduleId: moduleResponse.moduleId,
    moduleName: moduleResponse.moduleName,
    moduleVersion: moduleResponse.moduleVersion,
    catalogVersion: moduleResponse.catalogVersion,
    operatingPoint: variant.operatingPoint,
    resultHash: variant.resultHash,
    estimated: variant.estimated,
    variants: moduleResponse.variants.map((v) => ({
      unitId: v.unitId,
      model: v.model,
      series: v.series,
      category: v.category,
      execution: v.execution,
      recommended: v.recommended,
      matchScore: v.matchScore,
      reason: v.reason,
      operatingPoint: v.operatingPoint,
    })),
    updatedAt: nowIso,
    accessories: variant.accessories.map((a) => ({ ...a })),
    docs: variant.docs.map((d) => ({ ...d })),
  };
}
