/**
 * Запросы окна к маршрутам программ (`/api/modules/...`).
 *
 * Настольной оболочки нет: `bridge()` всегда пуст, и службы программ идут
 * по своим веткам «без моста» (подключения к внешним устройствам, файловое
 * хранилище и журнал на компьютере недоступны).
 */
export async function call<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api/modules${url}`, {
    method, headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  // status отличает отказ сервера по правилам от обрыва связи: первый отменяет действие, второй нет
  if (!res.ok) throw Object.assign(new Error(data?.error || `Запрос не выполнен (${res.status})`), { status: res.status });
  return data as T;
}

export const bridge = (): { invoke: (channel: string, ...args: unknown[]) => Promise<any> } | undefined => undefined;
