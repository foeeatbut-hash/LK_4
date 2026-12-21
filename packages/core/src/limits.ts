// Лимиты нагрузки на проектировщика. Значения настраиваются администратором.

export interface Limits {
  /** Активных заявок на проектировщика. */
  maxActiveRequests: number;
  /** Позиций в одной заявке. */
  maxPositionsPerRequest: number;
}

export const DEFAULT_LIMITS: Limits = { maxActiveRequests: 3, maxPositionsPerRequest: 10 };

export type LimitReasonCode = 'active_requests_limit' | 'positions_limit' | 'organization_positions_limit';

export type LimitCheck =
  | { allowed: true }
  | { allowed: false; code: LimitReasonCode; limit: number; current: number; message: string };

// «Активная» заявка — по isActiveRequestStatus (status/request): черновики
// и завершённые не считаются. Считает вызывающий: ядро базы не видит.
export function canSubmitRequest(activeRequests: number, limits: Limits = DEFAULT_LIMITS): LimitCheck {
  if (activeRequests >= limits.maxActiveRequests) {
    return {
      allowed: false,
      code: 'active_requests_limit',
      limit: limits.maxActiveRequests,
      current: activeRequests,
      message: `Активных заявок уже ${activeRequests} из ${limits.maxActiveRequests}. Дождитесь результата по одной из них.`,
    };
  }
  return { allowed: true };
}

// `adding` — сколько позиций хотят добавить сейчас (по умолчанию одну).
export function canAddPositions(currentPositions: number, adding = 1, limits: Limits = DEFAULT_LIMITS): LimitCheck {
  if (currentPositions + adding > limits.maxPositionsPerRequest) {
    return {
      allowed: false,
      code: 'positions_limit',
      limit: limits.maxPositionsPerRequest,
      current: currentPositions,
      message: `В заявке не больше ${limits.maxPositionsPerRequest} позиций (сейчас ${currentPositions}).`,
    };
  }
  return { allowed: true };
}

// --- Два режима лимитов (link-programs.md, раздел 5) ----------------------
// `designer` — нагрузка считается на проектировщика: активные заявки и позиции
// в одной заявке. `organization` — на организацию целиком: позиции в работе по
// всем её проектировщикам. Режим и числа задаёт администратор в настройках
// кабинета; заявка берёт их из снимка на момент отправки.

export type LimitsMode = 'designer' | 'organization';

export interface LimitSettings {
  mode: LimitsMode;
  /** `designer`: активных заявок на проектировщика. */
  designerActiveRequests: number;
  /** `designer`: позиций в заявке. */
  designerPositionsPerRequest: number;
  /** `organization`: позиций в работе на организацию. */
  organizationPositionsInWork: number;
}

export const DEFAULT_LIMIT_SETTINGS: LimitSettings = {
  mode: 'designer',
  designerActiveRequests: DEFAULT_LIMITS.maxActiveRequests,
  designerPositionsPerRequest: DEFAULT_LIMITS.maxPositionsPerRequest,
  organizationPositionsInWork: 30,
};

// Нагрузку считает вызывающий (ядро базы не видит). «В работе» — позиции заявок
// в активных статусах; позиции черновика, который отправляют сейчас, сюда не входят.
export interface LimitUsage {
  /** Активных заявок у этого проектировщика (без отправляемой). */
  designerActiveRequests: number;
  /** Позиций в заявке, с которой работаем. */
  positionsInRequest: number;
  /** Позиций в работе у организации (без позиций заявки, с которой работаем). */
  organizationPositionsInWork: number;
}

// Отправка заявки: в режиме `designer` важно число активных заявок, в режиме
// `organization` — сколько позиций эта заявка добавит к уже взятым в работу.
export function checkSubmit(settings: LimitSettings, usage: LimitUsage): LimitCheck {
  if (settings.mode === 'designer') {
    const byRequests = canSubmitRequest(usage.designerActiveRequests, {
      maxActiveRequests: settings.designerActiveRequests,
      maxPositionsPerRequest: settings.designerPositionsPerRequest,
    });
    if (!byRequests.allowed) return byRequests;
    // Позиции уже лежат в заявке: сравниваем их число с пределом. Через
    // canAddPositions(0, n) в сообщении выходило «сейчас 0».
    const perRequest = settings.designerPositionsPerRequest;
    if (usage.positionsInRequest > perRequest) {
      return {
        allowed: false,
        code: 'positions_limit',
        limit: perRequest,
        current: usage.positionsInRequest,
        message: `В заявке не больше ${perRequest} позиций, сейчас ${usage.positionsInRequest}. Отправьте часть позиций отдельной заявкой.`,
      };
    }
    return { allowed: true };
  }
  return organizationCheck(settings, usage.organizationPositionsInWork, usage.positionsInRequest);
}

// Добавление позиций в заявку (`adding` — сколько добавляют сейчас).
export function checkAddPositions(settings: LimitSettings, usage: LimitUsage, adding = 1): LimitCheck {
  if (settings.mode === 'designer') {
    return canAddPositions(usage.positionsInRequest, adding, {
      maxActiveRequests: settings.designerActiveRequests,
      maxPositionsPerRequest: settings.designerPositionsPerRequest,
    });
  }
  return organizationCheck(settings, usage.organizationPositionsInWork, usage.positionsInRequest + adding);
}

function organizationCheck(settings: LimitSettings, inWork: number, adding: number): LimitCheck {
  if (inWork + adding > settings.organizationPositionsInWork) {
    return {
      allowed: false,
      code: 'organization_positions_limit',
      limit: settings.organizationPositionsInWork,
      current: inWork,
      message: `У организации в работе ${inWork} позиций из ${settings.organizationPositionsInWork}; с этой заявкой выйдет ${inWork + adding}. Дождитесь результата по другим заявкам.`,
    };
  }
  return { allowed: true };
}
