// Политика проверки подборов (decisions.md, Р2; plan.md, 1.3).
// Отвечает на один вопрос: отдавать ли позицию инженеру и почему.

export type VerificationMode = 'full' | 'risk';

// Признаки позиции, которые знает сервер. Все — «да/нет»: ядро не угадывает
// их по названиям («подвал» в названии ≠ Ex), признак должен быть задан явно.
export interface PositionTraits {
  /** Дымоудаление и противодымная техника (клапаны). Всегда инженеру — запрещено автоматике. */
  smoke?: boolean;
  /** Подпор воздуха (отдельно от дымоудаления, чтобы их можно было включать по отдельности). */
  pressurization?: boolean;
  /** Огнестойкое исполнение. */
  fireResistant?: boolean;
  /** Взрывозащищённое исполнение. */
  ex?: boolean;
  /** Морское исполнение. */
  marine?: boolean;
  /** Нестандарт. */
  custom?: boolean;
  /** Подбор по оценочным или неполным данным. */
  estimatedInput?: boolean;
}

export interface PositionFacts {
  id: string;
  traits: PositionTraits;
  /** Расход воздуха, м³/ч, для порога крупной установки. */
  airflowM3h?: number;
  /** Итог автопроверки. */
  autoStatus: 'auto_ok' | 'auto_warn';
}

export interface ClientContext {
  /** Порядковый номер заявки клиента, считая с 1 (текущая включена). */
  requestOrdinal: number;
}

// Ключи списка «проверять всегда». Дымоудаление и огнестойкость, Ex и море
// сюда не входят: они запрещены автоматике и настройкой не отключаются
// (в решении Р2 дымоудаление значится в списке «всегда» — здесь оно строже).
export const ALWAYS_CHECK_KEYS = ['pressurization', 'custom', 'largeUnit', 'estimatedInput', 'autoWarn'] as const;
export type AlwaysCheckKey = (typeof ALWAYS_CHECK_KEYS)[number];

export interface VerificationConfig {
  mode: VerificationMode;
  alwaysCheck: readonly AlwaysCheckKey[];
  /** Первые N заявок нового клиента — всегда инженеру. */
  newClientRequests: number;
  /** Доля случайной выборки в режиме `risk`, 0…1. */
  sampleRate: number;
  /** Соль выборки: смена соли даёт другую, но так же повторяемую выборку. */
  sampleSalt: string;
  /** Порог расхода воздуха для «крупной установки», м³/ч. */
  largeUnitAirflowM3h: number;
}

export const DEFAULT_VERIFICATION_CONFIG: VerificationConfig = {
  mode: 'full',
  alwaysCheck: ALWAYS_CHECK_KEYS,
  newClientRequests: 3,
  sampleRate: 0.1,
  sampleSalt: 'veza',
  largeUnitAirflowM3h: 20_000,
};

export type VerificationReasonCode =
  | 'policy_full'
  | 'forbidden_smoke'
  | 'forbidden_fire_resistant'
  | 'forbidden_ex'
  | 'forbidden_marine'
  | 'always_pressurization'
  | 'always_custom'
  | 'always_large_unit'
  | 'always_estimated_input'
  | 'always_auto_warn'
  | 'new_client'
  | 'sample';

export interface VerificationReason {
  code: VerificationReasonCode;
  text: string;
}

export interface VerificationDecision {
  decision: 'engineer' | 'auto';
  reasons: VerificationReason[];
}

// Детерминированная доля 0…1 от строки: FNV-1a с финальным перемешиванием,
// чтобы близкие ID не давали близких чисел. Math.random не годится: повтор
// проверки обязан дать тот же ответ, иначе позиция «мигает» между очередью
// и автоматикой.
export function stableFraction(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 0x1_0000_0000;
}

export function isSampled(positionId: string, salt: string, rate: number): boolean {
  if (!(rate > 0)) return false;
  if (rate >= 1) return true;
  return stableFraction(`${positionId}\u0000${salt}`) < rate;
}

export function decideVerification(
  position: PositionFacts,
  client: ClientContext,
  config: VerificationConfig = DEFAULT_VERIFICATION_CONFIG,
): VerificationDecision {
  const reasons: VerificationReason[] = [];
  const t = position.traits;
  const add = (code: VerificationReasonCode, text: string) => reasons.push({ code, text });

  // Запрещено автоматике — настройкой не отключается и от режима не зависит.
  if (t.smoke) add('forbidden_smoke', 'Дымоудаление и противодымная техника — только инженер');
  if (t.fireResistant) add('forbidden_fire_resistant', 'Огнестойкое исполнение — только инженер');
  if (t.ex) add('forbidden_ex', 'Ex-исполнение — только инженер');
  if (t.marine) add('forbidden_marine', 'Морское исполнение — только инженер');

  const always = new Set<AlwaysCheckKey>(config.alwaysCheck);
  if (t.pressurization && always.has('pressurization')) add('always_pressurization', 'Подпор воздуха');
  if (t.custom && always.has('custom')) add('always_custom', 'Нестандарт');
  if (
    always.has('largeUnit') &&
    position.airflowM3h !== undefined &&
    position.airflowM3h > config.largeUnitAirflowM3h
  ) {
    add('always_large_unit', `Расход выше порога ${config.largeUnitAirflowM3h} м³/ч`);
  }
  if (t.estimatedInput && always.has('estimatedInput')) add('always_estimated_input', 'Подбор по оценочным данным');
  if (position.autoStatus === 'auto_warn' && always.has('autoWarn')) add('always_auto_warn', 'Замечания автопроверки');

  if (client.requestOrdinal <= config.newClientRequests) {
    add('new_client', `Одна из первых ${config.newClientRequests} заявок клиента`);
  }

  if (config.mode === 'full') {
    add('policy_full', 'Полная проверка: все подборы идут инженеру');
  } else if (isSampled(position.id, config.sampleSalt, config.sampleRate)) {
    add('sample', 'Случайная выборка');
  }

  return { decision: reasons.length > 0 ? 'engineer' : 'auto', reasons };
}
