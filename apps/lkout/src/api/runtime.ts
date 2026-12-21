// Поведение, которое различается в браузерном моке и на сервере.
// По умолчанию — мок для тестов и разработки; сервер переопределяет всё
// через configureRuntime() при старте.

export interface ApiRuntime {
  /** Можно ли брать пользователя из аргумента функции. На сервере — нет:
   *  пользователь берётся только из сессии, иначе клиент подставит чужого. */
  trustActorArgument: boolean;
  hashPassword(password: string): string;
  verifyPassword(stored: string | undefined, password: string): boolean;
  /** Код подтверждения почты или сброса пароля. */
  makeCode(kind: 'email' | 'reset'): string;
  /** Случайная часть токена приглашения. */
  makeToken(): string;
  /** Отправка письма. В моке код возвращается в ответе (demoCode). */
  sendMail?: (mail: { to: string; subject: string; text: string }) => void;
  /** Идентификатор сессии (UserSession.id) устройства, которое сейчас делает запрос.
   *  Сервер знает его по cookie; в моке его нет — тогда «текущая» — последняя вошедшая. */
  currentSessionId?: () => string | null;
  /** Вид, в котором код подтверждения хранится (сервер — HMAC; мок — как есть). */
  hashCode?: (code: string) => string;
}

function randomPart(len: number): string {
  const bytes = new Uint8Array(len);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => (b % 36).toString(36)).join('');
}

const mockRuntime: ApiRuntime = {
  trustActorArgument: true,
  hashPassword: (p) => p,
  verifyPassword: (stored, p) => stored !== undefined && stored === p,
  makeCode: (kind) => (kind === 'email' ? '482910' : '731904'),
  makeToken: () => randomPart(10),
};

let runtime: ApiRuntime = { ...mockRuntime };

export function configureRuntime(partial: Partial<ApiRuntime>): void {
  runtime = { ...runtime, ...partial };
}

export function getRuntime(): ApiRuntime {
  return runtime;
}

/** Пользователь из аргумента — только если это разрешено (мок и тесты). */
export function pickActor<T>(actor: T | undefined): T | undefined {
  return runtime.trustActorArgument ? actor : undefined;
}
