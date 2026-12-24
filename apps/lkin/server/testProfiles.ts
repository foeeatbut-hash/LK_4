import type { Express } from 'express';
import { OWNER_ID } from './routes/owner.js';

/**
 * Встроенные тестовые профили: готовые учётные записи сотрудников, пока программу проверяют.
 *
 * По умолчанию выключены. Включаются только явным LKIN_TEST_PROFILES=1 и никогда при
 * NODE_ENV=production (S20: прежний комментарий говорил обратное). Вход идёт обычным путём
 * (/api/login: scrypt, пауза после промахов); кода из почты в LKIN нет. Пока тестовые
 * профили включены, код запуска владельца не нужен: тестовый владелец уже есть (если в
 * базе нет настоящего владельца).
 *
 * U7: профили остаются в базе и после выключения режима, а пароль у них известный.
 * Поэтому при выключенном режиме ими нельзя войти (вход и сессия отказывают), а рядом с
 * настоящим владельцем не заводятся и не оживают тестовые владелец и администратор.
 */
export const TEST_PASSWORD = 'Test-Profile-2026';
export const OBSERVER_ROLE_CODE = 'TEST_OBSERVER';

export interface TestProfile {
  symbol: string;
  name: string;
  lastName: string;
  firstName: string;
  /** Уровень доступа ('OWNER' | 'ADMIN') либо код должности */
  role: string;
  title: string;
}

export const TEST_PROFILES: readonly TestProfile[] = [
  { symbol: 'test.owner', name: 'Тест Владелец', lastName: 'Тест', firstName: 'Владелец', role: 'OWNER', title: 'Владелец' },
  { symbol: 'test.admin', name: 'Тест Администратор', lastName: 'Тест', firstName: 'Администратор', role: 'ADMIN', title: 'Администратор' },
  { symbol: 'test.manager', name: 'Тест Менеджер', lastName: 'Тест', firstName: 'Менеджер', role: 'MANAGER', title: 'Менеджер проектов (координатор)' },
  { symbol: 'test.engineer', name: 'Тест Инженер', lastName: 'Тест', firstName: 'Инженер', role: 'ENGINEER_VENT', title: 'Инженер ОВиК' },
  { symbol: 'test.observer', name: 'Тест Наблюдатель', lastName: 'Тест', firstName: 'Наблюдатель', role: OBSERVER_ROLE_CODE, title: 'Наблюдатель (без прав на изменения)' },
];

export function testProfilesEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.LKIN_TEST_PROFILES?.trim() === '1' && env.NODE_ENV?.trim().toLowerCase() !== 'production';
}

/** Логин встроенного тестового профиля (без учёта регистра, как вход) */
export function isTestProfileSymbol(symbol: unknown): boolean {
  const low = String(symbol ?? '').trim().toLowerCase();
  return TEST_PROFILES.some((p) => p.symbol === low);
}

export function publicTestProfiles() {
  return TEST_PROFILES.map((p) => ({ symbol: p.symbol, title: p.title, role: p.role, password: TEST_PASSWORD }));
}

/** Создаёт недостающие профили и возвращает известный пароль у существующих. Повторный вызов безопасен. */
export async function seedTestProfiles(
  prisma: any,
  hashPassword: (plain: string) => string | Promise<string>,
  verifyPassword: (plain: string, stored: string | null | undefined) => boolean | Promise<boolean>,
  log: (message: string) => void,
): Promise<void> {
  const ownerRow = await prisma.user.findFirst({ where: { role: 'OWNER' }, select: { id: true, symbol: true, password: true } });
  // Настоящему владельцу рядом второго не заводим
  const realOwner = !!ownerRow?.password && ownerRow.symbol !== 'test.owner';

  const role = await prisma.role.findUnique({ where: { code: OBSERVER_ROLE_CODE } }).catch(() => null);
  if (!role) {
    await prisma.role.create({ data: {
      code: OBSERVER_ROLE_CODE, name: 'Наблюдатель (тест)', color: 'slate', icon: 'eye', level: 90, sortOrder: 900,
      description: 'Тестовая должность без прав на изменения', permissions: '{}', isSystem: false,
    } }).catch(() => {});
  }

  for (const p of TEST_PROFILES) {
    if ((p.role === 'OWNER' || p.role === 'ADMIN') && realOwner) {
      log(`[Тестовые профили] В базе уже есть настоящий владелец — ${p.role === 'OWNER' ? 'тестовый владелец' : 'тестовый администратор'} не создаётся и не включается.`);
      continue;
    }
    const existing = await prisma.user.findUnique({ where: { symbol: p.symbol } });
    const isPosition = p.role !== 'OWNER' && p.role !== 'ADMIN';
    if (!existing) {
      await prisma.user.create({ data: {
        ...(p.role === 'OWNER' ? { id: OWNER_ID } : {}),
        symbol: p.symbol, name: p.name, lastName: p.lastName, firstName: p.firstName,
        password: await hashPassword(TEST_PASSWORD), role: p.role,
        ...(isPosition ? { positionCode: p.role } : {}),
        isActive: true, validUntil: null,
      } });
      continue;
    }
    const data: Record<string, unknown> = {};
    if (!(await verifyPassword(TEST_PASSWORD, existing.password))) data.password = await hashPassword(TEST_PASSWORD);
    if (existing.isActive === false) data.isActive = true;
    if (existing.validUntil) data.validUntil = null;
    if (Object.keys(data).length) await prisma.user.update({ where: { id: existing.id }, data });
  }
}

/**
 * Публичный список профилей для окна входа. Показываются только те, которыми в открытой
 * сейчас базе действительно можно войти: после подключения другой базы (или рядом с
 * настоящим владельцем) строка, отвечающая «неверный пароль», лишь сбивала бы с толку.
 */
export function registerTestProfileRoutes(app: Express, enabled: boolean, getDatabase: () => any): void {
  app.get('/api/test-profiles', async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!enabled) return res.json({ enabled: false, profiles: [] });
    try {
      const rows = await getDatabase().user.findMany({ where: { symbol: { in: TEST_PROFILES.map((p) => p.symbol) }, isActive: true }, select: { symbol: true } });
      const present = new Set(rows.map((row: any) => row.symbol));
      return res.json({ enabled: true, profiles: publicTestProfiles().filter((p) => present.has(p.symbol)) });
    } catch (_) { return res.json({ enabled: true, profiles: [] }); }
  });
}
