/**
 * Вход владельца для проверок против живого сервера.
 *
 * На пустой базе владелец создаётся маршрутом первого запуска: код берётся из
 * LKIN_OWNER_SETUP_CODE (с ним же должен быть запущен сервер). Если владелец
 * уже есть — обычный вход логином и паролем.
 */
export async function ownerTestLogin(base: string): Promise<{ token: string; user: any }> {
  const symbol = process.env.LKIN_OWNER_LOGIN || 'owner';
  const password = process.env.LKIN_OWNER_PASSWORD || 'owner-test-password';
  const state = await (await fetch(base + '/api/owner/setup')).json() as any;
  const response = state?.needed
    ? await fetch(base + '/api/owner/setup', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: process.env.LKIN_OWNER_SETUP_CODE || '', symbol, name: 'Владелец', password }) })
    : await fetch(base + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ symbol, password }) });
  const result = await response.json() as any;
  if (!response.ok || !result.token || result.user?.role !== 'OWNER') throw new Error('Проверочный вход владельца не выполнен');
  return result;
}
