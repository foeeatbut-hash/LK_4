import type {
  EquipmentPosition,
  HvacProject,
  PositionVerificationRecord,
  VerificationCheckItem,
  VerificationPolicy,
  VerificationStatus,
} from '../types/hvac';

export const LARGE_UNIT_AIRFLOW_THRESHOLD_M3H = 15000;

export interface VerificationStatusDisplay {
  label: string;
  shortLabel: string;
  dotClass: string;
  badgeClass: string;
  isVerifiedForKp: boolean;
}

export const VERIFICATION_STATUS_META: Record<VerificationStatus, VerificationStatusDisplay> = {
  auto_ok: {
    label: 'Предварительный · автопроверка пройдена',
    shortLabel: 'Автопроверка OK',
    dotClass: 'bg-[var(--sky)]',
    badgeClass: 'bg-[var(--sky-soft)] text-[var(--sky-text)] border-[var(--sky)]/30',
    isVerifiedForKp: false,
  },
  auto_warn: {
    label: 'Предварительный · есть замечания',
    shortLabel: 'Есть замечания',
    dotClass: 'bg-[var(--amber)]',
    badgeClass: 'bg-[var(--amber-soft)] text-[var(--amber-text)] border-[var(--amber)]/35',
    isVerifiedForKp: false,
  },
  queued: {
    label: 'На проверке у инженера ВЕЗА',
    shortLabel: 'В очереди ВЕЗА',
    dotClass: 'bg-[var(--amber)]',
    badgeClass: 'bg-[var(--amber-soft)] text-[var(--amber-text)] border-[var(--amber)]/35',
    isVerifiedForKp: false,
  },
  in_review: {
    label: 'Инженер ВЕЗА проверяет подбор',
    shortLabel: 'Проверяется',
    dotClass: 'bg-[var(--sky)]',
    badgeClass: 'bg-[var(--sky-soft)] text-[var(--sky-text)] border-[var(--sky)]/35',
    isVerifiedForKp: false,
  },
  verified: {
    label: 'Проверен инженером ВЕЗА',
    shortLabel: 'Проверен',
    dotClass: 'bg-[var(--green)]',
    badgeClass: 'bg-[var(--green-soft)] text-[var(--green-text)] border-[var(--green)]/35',
    isVerifiedForKp: true,
  },
  corrected: {
    label: 'Исправлен инженером ВЕЗА',
    shortLabel: 'Исправлен',
    dotClass: 'bg-[var(--accent)]',
    badgeClass: 'bg-[var(--accent-soft)] text-[var(--accent-text)] border-[var(--accent)]/35',
    isVerifiedForKp: true,
  },
  rejected: {
    label: 'Отклонён инженером ВЕЗА',
    shortLabel: 'Отклонён',
    dotClass: 'bg-[var(--rose)]',
    badgeClass: 'bg-[var(--rose-soft)] text-[var(--rose-text)] border-[var(--rose)]/35',
    isVerifiedForKp: false,
  },
};

export interface EvaluateValidationOptions {
  /** Whether the client organization is new (< 3 approved requests). */
  isNewClient?: boolean;
  /** Deterministic pseudo-random sample roll in [0, 1) for risk policy sampling (default 0.5). */
  sampleRoll?: number;
  /** Sample rate for random audit under risk policy (default 0.1 per decisions.md P2). */
  sampleRate?: number;
  /** Current ISO timestamp override for deterministic tests. */
  nowIso?: string;
}

function getNumericParam(position: EquipmentPosition, key: string): number | undefined {
  const found = position.params.find((p) => p.key === key);
  if (found && typeof found.value === 'number' && Number.isFinite(found.value)) {
    return found.value;
  }
  return undefined;
}

export function isSmokeOrLifeSafetyPosition(position: EquipmentPosition): boolean {
  const tag = position.systemTag.toUpperCase();
  const kind = position.kind.toLowerCase();
  const exec = (position.execution ?? '').toLowerCase();
  const model = (position.model ?? '').toUpperCase();
  return (
    tag.startsWith('ДУ') ||
    tag.startsWith('ПД') ||
    tag.startsWith('ВД') ||
    kind.includes('дымоуд') ||
    kind.includes('подпор') ||
    kind.includes('противопожар') ||
    exec.includes('дымоуд') ||
    /(^|[^а-яё])ду([^а-яё]|$)/i.test(exec) ||
    model.includes('ДУ') ||
    model.includes('КПУ') ||
    model.includes('КПД')
  );
}

export function isSpecialExecution(position: EquipmentPosition): boolean {
  const exec = (position.execution ?? '').toLowerCase();
  return (
    exec.includes('взрыв') ||
    exec.includes('медицин') ||
    exec.includes('гигиенич') ||
    exec.includes('нестандарт') ||
    exec.includes('спец')
  );
}

/**
 * Computes SLA deadline for engineer verification per decisions.md §P2:
 * - Requests arriving after 18:00 go to morning check (next day 12:00).
 * - Otherwise project slaHours (default 4h).
 */
export function computeVerificationDueAt(
  project?: HvacProject | null,
  nowIso?: string,
): string {
  const base = nowIso ? new Date(nowIso) : new Date();
  const hours = base.getHours();
  if (hours >= 18) {
    const nextDay = new Date(base.getTime());
    nextDay.setDate(nextDay.getDate() + 1);
    nextDay.setHours(12, 0, 0, 0);
    return nextDay.toISOString();
  }
  const slaHours = project?.settings?.vezaContact?.slaHours ?? 4;
  return new Date(base.getTime() + slaHours * 3600 * 1000).toISOString();
}

/**
 * Core auto-validation engine (Step 1.7 / decisions.md P2).
 * Runs 6 engineering checks and routes the position according to `policy` ('full' | 'risk').
 */
export function evaluatePositionValidation(
  position: EquipmentPosition,
  project: HvacProject | null | undefined,
  policy: VerificationPolicy,
  options: EvaluateValidationOptions = {},
): PositionVerificationRecord {
  const nowIso = options.nowIso ?? new Date().toISOString();
  const sampleRate = options.sampleRate ?? 0.1;
  const sampleRoll = options.sampleRoll ?? 0.5;

  const airflow =
    position.operatingPoint?.airflowM3h ?? getNumericParam(position, 'airflowM3h');
  const pressure =
    position.operatingPoint?.pressurePa ?? getNumericParam(position, 'pressurePa');
  const loadPct = position.operatingPoint?.loadPercent;
  const noiseDbA = position.operatingPoint?.noiseDbA;

  const checks: VerificationCheckItem[] = [];

  // 1. Operating point in fan/unit zone
  if (typeof loadPct === 'number') {
    const inZone = loadPct >= 35 && loadPct <= 95;
    checks.push({
      id: 'operating_zone',
      label: 'Рабочая точка в зоне КПД',
      passed: inZone,
      severity: inZone ? 'ok' : loadPct > 95 ? 'error' : 'warn',
      detail: inZone
        ? `Загрузка типоразмера ${loadPct}% — в оптимальном диапазоне 35–95%`
        : loadPct > 95
          ? `Перегрузка типоразмера (${loadPct}% > 95%) — требуется следующий типоразмер`
          : `Низкая загрузка (${loadPct}% < 35%) — возможно уменьшение габарита`,
    });
  } else {
    checks.push({
      id: 'operating_zone',
      label: 'Рабочая точка в зоне КПД',
      passed: Boolean(airflow && airflow > 0),
      severity: airflow && airflow > 0 ? 'ok' : 'warn',
      detail: airflow
        ? `Расход ${airflow.toLocaleString('ru-RU')} м³/ч подтверждён`
        : 'Не задан расход воздуха для проверки зоны кривой',
    });
  }

  // 2. Pressure & thermal reserve according to project rules
  const pressureReserveRule = project?.settings?.rules.find(
    (r) => r.key.toLowerCase().includes('reserve') || r.label?.toLowerCase().includes('запас'),
  );
  const hasPressure = typeof pressure === 'number' && pressure > 0;
  checks.push({
    id: 'reserves',
    label: 'Запасы по правилам проекта',
    passed: hasPressure,
    severity: hasPressure ? 'ok' : 'warn',
    detail: hasPressure
      ? `Свободный напор ${pressure} Па учтён${pressureReserveRule ? ` (правило: ${pressureReserveRule.value}${pressureReserveRule.unit})` : ''}`
      : 'Свободный напор ΔP не задан — подбор предварительный, запас не подтверждён',
  });

  // 3. Noise & acoustic check vs project indoor limits
  const indoorRules = project?.settings?.indoor ? Object.values(project.settings.indoor) : [];
  const noiseLimit = indoorRules.reduce<number>(
    (min, r) => (typeof r.noiseDbA === 'number' ? Math.min(min, r.noiseDbA) : min),
    45,
  );
  const hasSilencer = position.accessories.some(
    (a) => a.needed && a.name.toLowerCase().includes('шумоглуш'),
  );
  const noiseNeedsAttention =
    typeof noiseDbA === 'number' && noiseDbA > noiseLimit + 25 && !hasSilencer;
  checks.push({
    id: 'noise_velocity',
    label: 'Акустика и скорости',
    passed: !noiseNeedsAttention,
    severity: noiseNeedsAttention ? 'warn' : 'ok',
    detail:
      typeof noiseDbA === 'number'
        ? noiseNeedsAttention
          ? `Шум агрегата ${noiseDbA} дБА при норме помещений ≤ ${noiseLimit} дБА — проверьте шумоглушитель`
          : `Шум агрегата ${noiseDbA} дБА (норма помещений ≤ ${noiseLimit} дБА — в допустимых пределах с венткамерой)`
        : 'Уровень шума будет подтверждён бланком подбора',
  });

  // 4. Environment / execution match (ДУ, взрывозащита, улица, медицина)
  const isSmoke = isSmokeOrLifeSafetyPosition(position);
  const execText = position.execution ?? '';
  const execMismatch =
    (isSmoke && !/(^|[^а-яё])ду([^а-яё]|$)/i.test(execText) && !execText.toLowerCase().includes('дым')) ||
    execText === 'Уточняется';
  checks.push({
    id: 'execution_env',
    label: 'Исполнение под среду',
    passed: !execMismatch,
    severity: execMismatch ? 'warn' : 'ok',
    detail: execMismatch
      ? isSmoke
        ? `Система ${position.systemTag} относится к противодымной защите — требуется подтверждение огнестойкого исполнения`
        : 'Исполнение указано как «Уточняется» — требуется согласование с ВЕЗА'
      : `Исполнение «${execText || 'Общепромышленное'}» соответствует среде установки`,
  });

  // 5. Accessories completeness
  const activeAccessories = position.accessories.filter((a) => a.needed);
  const isRoofFan =
    position.kind.toLowerCase().includes('крыш') ||
    (position.model ?? '').toUpperCase().includes('КРОС');
  const hasMountingCup = activeAccessories.some((a) =>
    a.name.toLowerCase().includes('стакан'),
  );
  const missingCup = isRoofFan && !hasMountingCup;
  checks.push({
    id: 'accessories',
    label: 'Комплектность для спецификации',
    passed: !missingCup && activeAccessories.length > 0,
    severity: missingCup ? 'warn' : activeAccessories.length > 0 ? 'ok' : 'warn',
    detail: missingCup
      ? 'Для крышного вентилятора не включён монтажный стакан (СТАМ) в спецификацию'
      : activeAccessories.length > 0
        ? `Включено комплектующих: ${activeAccessories.length} шт. (${activeAccessories
            .slice(0, 2)
            .map((a) => a.name)
            .join(', ')})`
        : 'Комплектующие не выбраны — проверьте состав для спецификации',
  });

  // 6. Data completeness & estimated inputs
  const hasEstimated =
    position.state === 'preliminary' ||
    position.params.some((p) => p.estimated || p.source.kind === 'estimate');
  const isComplete = !hasEstimated && hasPressure && Boolean(airflow && airflow > 0);
  checks.push({
    id: 'completeness',
    label: 'Полнота исходных данных',
    passed: isComplete,
    severity: isComplete ? 'ok' : 'warn',
    detail: isComplete
      ? 'Все ключевые параметры заданы из расчёта или каталога'
      : 'Есть оценочные или неполные данные — подбор имеет статус предварительного',
  });

  const hasWarnOrError = checks.some((c) => !c.passed);
  const autoStatus: 'auto_ok' | 'auto_warn' = hasWarnOrError ? 'auto_warn' : 'auto_ok';

  // Risk rules per docs/lkout/decisions.md §P2 ("alwaysCheck")
  const riskReasons: string[] = [];
  if (isSmoke) {
    riskReasons.push('Противодымная техника (ДУ / ПД / огнезадерживающий клапан)');
  }
  if (isSpecialExecution(position)) {
    riskReasons.push(`Специсполнение (${position.execution})`);
  }
  if (typeof airflow === 'number' && airflow >= LARGE_UNIT_AIRFLOW_THRESHOLD_M3H) {
    riskReasons.push(
      `Крупная установка (L = ${airflow.toLocaleString('ru-RU')} ≥ ${LARGE_UNIT_AIRFLOW_THRESHOLD_M3H.toLocaleString('ru-RU')} м³/ч)`,
    );
  }
  if (hasEstimated || !hasPressure) {
    riskReasons.push('Подбор по оценочным или неполным данным');
  }
  if (autoStatus === 'auto_warn') {
    riskReasons.push('Есть замечания автовалидации (auto_warn)');
  }
  if (options.isNewClient) {
    riskReasons.push('Первые заявки нового клиента пилота');
  }
  if (policy === 'risk' && riskReasons.length === 0 && sampleRoll < sampleRate) {
    riskReasons.push(`Контрольная выборка (${Math.round(sampleRate * 100)}%)`);
  }

  const mustQueue = policy === 'full' || riskReasons.length > 0;
  if (policy === 'full' && riskReasons.length === 0) {
    riskReasons.push('Политика пилота: полная проверка всех подборов (full)');
  }

  const status: VerificationStatus = mustQueue ? 'queued' : autoStatus;
  const dueAt = mustQueue ? computeVerificationDueAt(project, nowIso) : undefined;

  return {
    status,
    autoStatus,
    policy,
    checks,
    riskReasons,
    queuedAt: mustQueue ? nowIso : undefined,
    dueAt,
  };
}

/**
 * Checks whether a single equipment position is allowed to enter a Commercial Proposal (КП)
 * according to Step 1.7 / decisions.md §P2.
 */
export function canPositionEnterKp(
  position: EquipmentPosition,
  policy: VerificationPolicy,
): { allowed: boolean; reason?: string } {
  // Non-VEZA equipment does not go into VEZA KP
  if (position.supplier !== 'ВЕЗА') {
    return { allowed: true };
  }
  if (position.state === 'stale') {
    return {
      allowed: false,
      reason: `${position.systemTag}: требует переподбора после изменения расчёта`,
    };
  }
  const status = position.verificationRecord?.status ?? position.verification;
  if (status === 'rejected') {
    return {
      allowed: false,
      reason: `${position.systemTag}: подбор отклонён инженером ВЕЗА`,
    };
  }
  if (policy === 'full') {
    if (status !== 'verified' && status !== 'corrected') {
      return {
        allowed: false,
        reason: `${position.systemTag}: политика «Полная проверка» — требуется подтверждение инженера ВЕЗА`,
      };
    }
    return { allowed: true };
  }
  // Under 'risk' policy: queued, in_review, auto_warn, or missing status block KP; auto_ok/verified/corrected pass
  if (status === 'verified' || status === 'corrected' || status === 'auto_ok') {
    return { allowed: true };
  }
  return {
    allowed: false,
    reason: `${position.systemTag}: отобрано в очередь проверки по риск-правилам`,
  };
}

export interface KpReadinessReport {
  ready: boolean;
  vezaCount: number;
  verifiedCount: number;
  blockers: string[];
}

export function evaluateKpReadiness(
  positions: EquipmentPosition[],
  policy: VerificationPolicy,
): KpReadinessReport {
  const vezaPositions = positions.filter((p) => p.supplier === 'ВЕЗА');
  if (vezaPositions.length === 0) {
    return {
      ready: false,
      vezaCount: 0,
      verifiedCount: 0,
      blockers: ['В спецификации нет позиций оборудования ВЕЗА'],
    };
  }

  const blockers: string[] = [];
  let verifiedCount = 0;

  for (const pos of vezaPositions) {
    const check = canPositionEnterKp(pos, policy);
    if (check.allowed) {
      verifiedCount += 1;
    } else if (check.reason) {
      blockers.push(check.reason);
    }
  }

  return {
    ready: blockers.length === 0,
    vezaCount: vezaPositions.length,
    verifiedCount,
    blockers,
  };
}

/**
 * Sorts positions awaiting VEZA engineer review:
 * 1. in_review first, then queued / auto_warn
 * 2. Smoke/life-safety (ДУ/ПД) first
 * 3. Earliest SLA dueAt
 */
export function sortEngineerReviewQueue(positions: EquipmentPosition[]): EquipmentPosition[] {
  return [...positions]
    .filter((p) => {
      const st = p.verificationRecord?.status ?? p.verification;
      return st === 'queued' || st === 'in_review' || st === 'auto_warn';
    })
    .sort((a, b) => {
      const stA = a.verificationRecord?.status ?? a.verification;
      const stB = b.verificationRecord?.status ?? b.verification;
      if (stA === 'in_review' && stB !== 'in_review') return -1;
      if (stB === 'in_review' && stA !== 'in_review') return 1;

      const smokeA = isSmokeOrLifeSafetyPosition(a) ? 0 : 1;
      const smokeB = isSmokeOrLifeSafetyPosition(b) ? 0 : 1;
      if (smokeA !== smokeB) return smokeA - smokeB;

      const dueA = a.verificationRecord?.dueAt ? Date.parse(a.verificationRecord.dueAt) : Number.MAX_SAFE_INTEGER;
      const dueB = b.verificationRecord?.dueAt ? Date.parse(b.verificationRecord.dueAt) : Number.MAX_SAFE_INTEGER;
      return dueA - dueB;
    });
}
