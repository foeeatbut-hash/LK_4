/**
 * Права на общий справочник каталога: их спрашивает выгрузка в E3.
 *
 * Токен сессии подставляет общая обёртка fetch (src/config/env.ts).
 */
import { ENV_CONFIG } from '../config/env';

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${ENV_CONFIG.apiUrl}${path}`, {
      method,
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new Error('Нет связи с сервером — изменения не сохранены');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    // Код ответа — вместе с текстом: 409 «позицию уже изменили» окно разбирает
    // особо (перечитывает ведомость), а не показывает как любую ошибку
    const err = new Error(String((data as any)?.error || `Сервер ответил ${res.status}`)) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }
  return data as T;
}

export const catalogService = {
  /** Кому можно менять общий справочник: им пользуется и E3 */
  rights: () => call<{ edit: boolean; import: boolean }>('GET', '/catalog/rights'),
};
