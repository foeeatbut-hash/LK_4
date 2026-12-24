import { isTestProfileSymbol, testProfilesEnabled } from '../testProfiles.js';
import type { Express, Request, Response } from 'express';
import crypto from 'crypto';
import { getPrisma } from '../context.js';
import { nextProjectId } from '../entityIds.js';
import { beginLoginAttempt, LOGIN_REFUSED, waitText, type LoginAttempt } from '../security.js';
import { databaseFailure } from '../databaseFailure.js';
import { checkNewPassword, MIN_OWNER_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from '../passwords.js';
import { isLegacyBootstrapAdmin, LEGACY_BOOTSTRAP_REFUSAL } from '../legacyIdentity.js';
import { ensureUserProfileSchema } from '../userProfileSchema.js';
import { SessionRefused } from '../authSessions.js';
import { recordServerError } from '../diagnostics.js';

// Вход, проверка сессии и начальное заполнение базы.
//
// Вынесено из server.ts. Кэши профилей и сессий, подпись токена, хеш пароля и
// «надёжное время» остались там же: ими пользуются и другие места server.ts
// (права, промежуточный слой авторизации), поэтому сюда они не копировались, а
// передаются при подключении.

interface AuthDeps {
  hashPassword: (plain: string) => string | Promise<string>;
  verifyPassword: (plain: string, stored: string | null | undefined) => boolean | Promise<boolean>;
  /** Подписанный токен сессии: его клиент шлёт в Authorization */
  issueAuthToken: (userId: string) => string | Promise<string>;
  /** Сессия владельца (отдельный учёт в authSessions); без него — обычная */
  issueOwnerAuthToken?: (userId: string) => string | Promise<string>;
  /** Права должностей (основной и дополнительных) отдаются вместе с профилем при входе */
  positionPermissionsOf: (user: any) => Promise<Record<string, any>>;
  /** Полная проверка времени при входе: якорь из базы + часы базы */
  trustedNowFull: () => Promise<{ now: number; tampered: boolean; source: string }>;
  /** Быстрая оценка надёжного времени; заодно двигает якорь вперёд */
  trustedNowSync: () => number;
  /** Признак «часы переведены назад» — переменная в server.ts, её читают и права */
  isClockTampered: () => boolean;
  /** Профиль изменился: сбросить кэш и закрыть его сокеты */
  invalidateAuthUser?: (userId: string) => void;
}

export function registerAuthRoutes(app: Express, deps: AuthDeps): void {
  const {
    hashPassword, verifyPassword, issueAuthToken, issueOwnerAuthToken, positionPermissionsOf,
    trustedNowFull, trustedNowSync, isClockTampered, invalidateAuthUser,
  } = deps;

  // Хеш-приманка для входа несуществующим логином: считается ради времени ответа
  const DUMMY_HASH = Promise.resolve(hashPassword(crypto.randomBytes(16).toString('hex')));

  const issueFor = (user: any) => (user.role === 'OWNER' && issueOwnerAuthToken ? issueOwnerAuthToken(user.id) : issueAuthToken(user.id));
  /** Профиль для окна: без хеша, зато с правами должностей — интерфейсу они нужны на каждом экране */
  const publicProfile = async (user: any) => {
    const { password: _password, ...safe } = user;
    return { ...safe, rolePermissions: JSON.stringify(await positionPermissionsOf(user)) };
  };
  const tooManyAttempts = (res: Response, wait: number) => {
    res.setHeader('Retry-After', String(Math.ceil(wait / 1000)));
    return res.status(429).json({ success: false, code: 'LOGIN_PAUSED', retryAfter: Math.ceil(wait / 1000), message: waitText(wait) });
  };
  const failed = (res: Response, err: any, context: string, fallback: string) => {
    if (err instanceof SessionRefused) return res.status(403).json({ success: false, message: err.message });
    const failure = databaseFailure(err);
    if (failure) return res.status(failure.status).json({ success: false, code: failure.code, message: failure.message });
    recordServerError(context, err);
    return res.status(500).json({ success: false, message: fallback });
  };

  /** Логин без учёта регистра: точное совпадение, иначе поиск по нижнему регистру (только id и логин) */
  async function findByLogin(prisma: any, symbol: string): Promise<any | null> {
    const exact = await prisma.user.findUnique({ where: { symbol } });
    if (exact) return exact;
    const all = await prisma.user.findMany({ select: { id: true, symbol: true } });
    const found = all.find((u: any) => String(u.symbol).toLowerCase() === symbol.toLowerCase());
    return found ? prisma.user.findUnique({ where: { id: found.id } }) : null;
  }

  /** Почему человеку с верным паролем всё же нельзя войти; null — можно */
  async function loginRefusal(user: any): Promise<{ code: string; message: string } | null> {
    if (isLegacyBootstrapAdmin(user)) return { code: 'LEGACY_PROFILE', message: LEGACY_BOOTSTRAP_REFUSAL };
    if (user.isActive === false) return { code: 'PROFILE_DISABLED', message: 'Ваш профиль отключён. Обратитесь к администратору.' };
    const temporaryUntil = user.mustChangePassword && user.tempPasswordUntil ? new Date(user.tempPasswordUntil).getTime() : null;
    if (!user.validUntil && temporaryUntil === null) {
      // Обновляем якорь времени и для бессрочных входов
      trustedNowSync();
      return null;
    }
    // Сроки проверяем по надёжному времени: якорь + часы базы (перевод часов не помогает)
    const { now, tampered } = await trustedNowFull();
    if (user.validUntil && tampered && user.role !== 'ADMIN' && user.role !== 'OWNER') {
      return { code: 'CLOCK_TAMPERED', message: 'Часы компьютера переведены назад. Верните верные дату и время и повторите вход.' };
    }
    if (user.validUntil && user.role !== 'OWNER' && new Date(user.validUntil).getTime() < now) {
      return { code: 'PROFILE_EXPIRED', message: `Срок действия профиля истёк ${new Date(user.validUntil).toLocaleDateString('ru-RU')}. Обратитесь к администратору.` };
    }
    if (temporaryUntil !== null && temporaryUntil < now) {
      return { code: 'TEMP_PASSWORD_EXPIRED', message: 'Срок временного пароля истёк. Попросите администратора выдать новый.' };
    }
    return null;
  }

  app.post('/api/login', async (req: Request, res: Response) => {
    const { symbol, password } = req.body || {};
    // Не-строка (число, объект, пропуск поля) раньше превращалась в 'undefined'
    // или '[object Object]' и шла в сравнение как будто так и введено
    if (typeof symbol !== 'string' || typeof password !== 'string' || !symbol.trim() || symbol.length > 256) {
      return res.status(400).json({ success: false, message: 'Введите логин и пароль.' });
    }
    const login = symbol.trim();
    // req.ip учитывает доверенный прокси (trust proxy в server.ts): за ним у
    // всех клиентов один адрес соединения, и счёт попыток шёл бы на всех разом
    const attempt: LoginAttempt = beginLoginAttempt(login, String(req.ip || req.socket.remoteAddress || ''));
    if (attempt.wait > 0) return tooManyAttempts(res, attempt.wait);

    try {
      const prisma = getPrisma();
      await ensureUserProfileSchema(prisma);
      let user = await findByLogin(prisma, login);
      // U7: тестовый профиль с известным паролем при выключенном тестовом режиме не входит —
      // ответ тот же, что на неверный пароль, чтобы не подсказывать, что профиль есть
      if (user && isTestProfileSymbol(user.symbol) && !testProfilesEnabled()) user = null;
      // Владелец без пароля (не завершён первый запуск) не входит
      if (user && user.role === 'OWNER' && !user.password) user = null;
      // Хеш считается и для несуществующего логина: иначе время ответа выдаёт, какие логины есть
      const right = await verifyPassword(password, user ? user.password : await DUMMY_HASH);
      if (!user || !right) return res.status(401).json({ success: false, code: 'WRONG_CREDENTIALS', message: LOGIN_REFUSED });

      // Пароль верный, поэтому причину отказа можно назвать прямо
      const refusal = await loginRefusal(user);
      if (refusal) {
        attempt.release();
        return res.status(403).json({ success: false, ...refusal });
      }
      const token = await issueFor(user);
      const profile = await publicProfile(user);
      attempt.succeeded();
      // Отметка входа: в «Сотрудниках» администратор видит, кто когда заходил.
      // Её сбой входу не мешает
      try { await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } }); } catch (_) { /* отметка не обязательна */ }
      return res.json({ success: true, user: profile, token });
    } catch (err: any) {
      attempt.release();
      return failed(res, err, 'auth.login', 'Не удалось выполнить вход. Повторите попытку; если ошибка повторяется, сообщите администратору.');
    }
  });

  /**
   * Свой пароль — для всех, включая владельца, и он же снимает временный пароль.
   *
   * Сеанс привязан к паролю, поэтому все прежние сеансы закрываются. Этому окну
   * сразу выдаётся новый: человек, только что подтвердивший себя старым паролем,
   * не должен входить ещё раз и терять открытые окна.
   */
  app.post('/api/auth/password', async (req: Request, res: Response) => {
    const actor = (req as any).authUser;
    if (!actor?.id) return res.status(401).json({ success: false, message: 'Требуется вход' });
    const { currentPassword, password } = req.body || {};
    if (typeof currentPassword !== 'string' || !currentPassword || currentPassword.length > 1024) {
      return res.status(400).json({ success: false, field: 'current', message: 'Введите текущий пароль.' });
    }
    // Угнанный сеанс не должен давать бесконечно подбирать пароль, минуя паузы входа
    const attempt = beginLoginAttempt(`password-change:${actor.id}`, String(req.ip || req.socket.remoteAddress || ''));
    if (attempt.wait > 0) return tooManyAttempts(res, attempt.wait);
    try {
      const prisma = getPrisma();
      const user = await prisma.user.findUnique({ where: { id: actor.id } });
      // 403, а не 401: 401 окно понимает как конец сеанса
      if (!user || !(await verifyPassword(currentPassword, user.password))) {
        return res.status(403).json({ success: false, field: 'current', message: 'Текущий пароль указан неверно.' });
      }
      attempt.succeeded();
      const problem = checkNewPassword(password, user.symbol, user.role === 'OWNER' ? MIN_OWNER_PASSWORD_LENGTH : MIN_PASSWORD_LENGTH)
        || (password === currentPassword ? 'Новый пароль совпадает с текущим.' : null);
      if (problem) return res.status(400).json({ success: false, field: 'next', message: problem });
      // Условие на прежний хеш: если администратор в эту же минуту сбросил пароль, его сброс остаётся в силе
      const written = await prisma.user.updateMany({
        where: { id: user.id, password: user.password },
        data: { password: await hashPassword(password), mustChangePassword: false, tempPasswordUntil: null },
      });
      if (written.count !== 1) return res.status(409).json({ success: false, message: 'Пароль только что изменил администратор. Войдите заново.' });
      invalidateAuthUser?.(user.id);
      const fresh = await prisma.user.findUnique({ where: { id: user.id } });
      return res.json({ success: true, user: await publicProfile(fresh), token: await issueFor(fresh) });
    } catch (err: any) {
      attempt.release();
      return failed(res, err, 'auth.password', 'Не удалось сменить пароль. Повторите попытку.');
    }
  });

  // Периодическая проверка действительности профиля во время работы:
  // фронтенд опрашивает и принудительно завершает сессию, если доступ отозван
  app.get('/api/auth/check', async (req: Request, res: Response) => {
    const prisma = getPrisma();
    // Проверяется профиль вошедшего, а не названный в запросе: иначе по номеру
    // можно было выяснять состояние чужой учётной записи (отключена, срок вышел)
    const userId = String((req as any).authUser?.id || '');
    if (!userId) {
      return res.json({ valid: false, reason: 'Не указан идентификатор пользователя.' });
    }
    try {
      const user = await prisma.user.findUnique({ where: { id: userId } });
      if (!user) {
        return res.json({ valid: false, reason: 'Профиль не найден в базе данных. Выйдите и войдите заново.' });
      }
      if (user.role === 'OWNER') return res.json({ valid: true });
      if (user.isActive === false) {
        return res.json({ valid: false, reason: 'Ваш профиль отключён администратором.' });
      }
      if (user.validUntil) {
        const now = trustedNowSync();
        if (isClockTampered() && user.role !== 'ADMIN') {
          return res.json({ valid: false, reason: 'Обнаружен перевод системных часов назад. Верните корректную дату и время.' });
        }
        if (new Date(user.validUntil).getTime() < now) {
          return res.json({ valid: false, reason: `Срок действия профиля истек ${new Date(user.validUntil).toLocaleDateString('ru-RU')}.` });
        }
      }
      return res.json({ valid: true });
    } catch (err: any) {
      // При временной недоступности БД не выбрасываем пользователя из сессии
      return res.json({ valid: true, degraded: true });
    }
  });

  // For dummy data generation so we can test the app
  app.post('/api/seed', async (req: Request, res: Response) => {
    const prisma = getPrisma();
    try {
      const existingProject = await prisma.project.findFirst({
        where: { name: { in: ['Проект Альфа', 'Технологический Проект Альфа'] } }
      });
      if (!existingProject) {
        await prisma.project.create({
          data: {
            id: await nextProjectId(prisma),
            name: 'Проект Альфа',
          }
        });
      }

      const existingAhu = await prisma.equipment.findFirst({
        where: { type: 'AHU' }
      });
      if (!existingAhu) {
        await prisma.equipment.create({
          data: {
            type: 'AHU',
            description: 'Air Handling Unit',
          }
        });
      }

      res.json({ success: true });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err.message });
    }
  });
}
