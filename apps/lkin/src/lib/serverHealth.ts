/** Ответ /api/health: сервер отвечает 200 всегда, пока жив; о базе говорит поле database */
export interface ServerHealth {
  ok: boolean; version?: string; needsSetup?: boolean | null; dialect?: string; databaseMode?: string;
  /** Ключ смены базы: есть только у окна на том же компьютере, где работает сервер */
  instance?: string;
  /** Адрес задан настройками сервера, из окна его не меняют */
  managed?: boolean;
  database?: { state: 'ready' | 'not_configured' | 'connecting' | 'unavailable' | 'schema'; code: string | null; message: string; target: string };
}

export async function readServerHealth(timeoutMs = 4000): Promise<ServerHealth> {
  const response = await fetch('/api/health', { cache: 'no-store', signal: AbortSignal.timeout(timeoutMs) });
  return response.json();
}

/** Выбрать базу. Структура новой базы создаётся здесь же, поэтому срок щедрый. */
export async function connectDatabase(path: '/api/login/database' | '/api/db/connection', instance: string, body: { uri: string; action?: 'test' | 'apply'; remember?: boolean }) {
  try {
    const response = await fetch(path, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-LKIN-Settings': instance },
      body: JSON.stringify(body), signal: AbortSignal.timeout(180_000),
    });
    const answer = await response.json().catch(() => ({}));
    if (!response.ok) return { ok: false as const, error: String(answer.error || 'Подключиться к базе не удалось.') };
    return { ok: true as const, saved: !!answer.saved, needsSetup: !!answer.needsSetup, message: String(answer.message || '') };
  } catch { return { ok: false as const, error: 'Программа не ответила. Проверьте, что она запущена, и повторите.' }; }
}
