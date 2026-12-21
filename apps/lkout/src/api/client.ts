export interface ApiSimConfig {
  /** Artificial latency in ms for mock API calls (0 in tests, small value in dev). */
  latencyMs: number;
  /** Probability [0..1] of simulated transient failure in dev mode. */
  errorRate: number;
}

export class ApiError extends Error {
  readonly code: 'FORBIDDEN' | 'NOT_FOUND' | 'NETWORK' | 'VALIDATION';

  constructor(
    code: 'FORBIDDEN' | 'NOT_FOUND' | 'NETWORK' | 'VALIDATION',
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
  }
}

let simConfig: ApiSimConfig = {
  latencyMs: 35,
  errorRate: 0,
};

let forceNextNetworkError = false;

export function getApiSimConfig(): ApiSimConfig {
  return { ...simConfig };
}

export function setApiSimConfig(partial: Partial<ApiSimConfig>): void {
  simConfig = {
    ...simConfig,
    ...partial,
  };
}

/** Forces the very next API call to reject with a simulated network error (useful for testing error states). */
export function failNextApiCallOnce(): void {
  forceNextNetworkError = true;
}

export async function runMockRequest<T>(operationName: string, fn: () => T): Promise<T> {
  if (simConfig.latencyMs > 0) {
    await new Promise((resolve) => setTimeout(resolve, simConfig.latencyMs));
  }

  if (forceNextNetworkError) {
    forceNextNetworkError = false;
    throw new ApiError(
      'NETWORK',
      `Сервер ВЕЗА временно недоступен (${operationName}). Повторите попытку.`,
    );
  }

  if (simConfig.errorRate > 0 && Math.random() < simConfig.errorRate) {
    throw new ApiError(
      'NETWORK',
      `Ошибка соединения с сервером при выполнении операции «${operationName}».`,
    );
  }

  return fn();
}
