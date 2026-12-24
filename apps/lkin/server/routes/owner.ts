import type { Express } from 'express';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { getPrisma, onDatabaseSwapped } from '../context.js';
import { beginLoginAttempt, waitText } from '../security.js';
import { classifyDbError } from '../dbError.js';
import { isLocalWorkplace } from '../localWorkplace.js';
import { checkNewPassword, MIN_OWNER_PASSWORD_LENGTH } from '../passwords.js';

/**
 * Первый запуск: владелец заводится прямо в браузере.
 *
 * Пока в базе нет владельца с паролем, сервер выдаёт одноразовый код запуска:
 * пишет его в журнал запуска и в файл `owner-setup-code.txt` папки данных.
 * Код видит только тот, у кого есть доступ к серверу, — иначе владельцем
 * стал бы первый, кто открыл адрес в сети. Код можно задать заранее
 * переменной `LKIN_OWNER_SETUP_CODE` (автоматическая установка, проверки).
 *
 * На своём рабочем месте (ЗАПУСК.cmd, server/localWorkplace.ts) код не нужен: там
 * человек и так держит в руках и программу, и адрес базы, а искать файл в папке
 * данных ему незачем.
 *
 * После создания владелец входит обычной формой (логин и пароль), файл кода
 * удаляется, а маршрут создания больше ничего не принимает.
 */
export const OWNER_ID = 'flux-owner';
const CODE_FILE = 'owner-setup-code.txt';

// Запоминается только «есть»: владельца той же базы мог создать соседний компьютер,
// и запомненное «нет» позволяло отсюда завести владельца поверх него
let ownerKnown = false;
onDatabaseSwapped(() => { ownerKnown = false; });

/** Есть ли владелец, которым можно войти. */
export async function ownerExists(): Promise<boolean> {
  if (ownerKnown) return true;
  const rows = await getPrisma().user.findMany({ where: { role: 'OWNER' }, select: { role: true, password: true } });
  ownerKnown = rows.some((row: any) => row.role === 'OWNER' && !!row.password);
  return ownerKnown;
}

export interface OwnerRouteDeps {
  issueOwnerAuthToken: (id: string) => string | Promise<string>;
  hashPassword: (plain: string) => string | Promise<string>;
  invalidateAuthUser?: (id?: string) => void;
  dataDir: string;
  log: (message: string) => void;
}

export function registerOwnerRoutes(app: Express, deps: OwnerRouteDeps): { prepareOwnerSetup: () => Promise<void> } {
  const codeFile = path.join(deps.dataDir, CODE_FILE);
  let setupCode = '';

  /** Код запуска: из переменной окружения, из прежнего файла или новый. */
  const ensureCode = (): string => {
    if (setupCode) return setupCode;
    const fromEnv = String(process.env.LKIN_OWNER_SETUP_CODE || '').trim();
    if (fromEnv) return (setupCode = fromEnv);
    try { setupCode = fs.readFileSync(codeFile, 'utf8').trim(); } catch (_) { /* файла ещё нет */ }
    if (!setupCode) {
      setupCode = crypto.randomBytes(9).toString('base64url');
      try { fs.writeFileSync(codeFile, `${setupCode}\n`, { encoding: 'utf8', mode: 0o600 }); }
      catch (error: any) { deps.log(`[Owner Setup] Не удалось записать ${codeFile}: ${error?.message}`); }
    }
    return setupCode;
  };

  const prepareOwnerSetup = async () => {
    try {
      // На рабочем месте код не спрашивается — и файла с ним в папке программы быть не должно
      if (process.env.LKIN_SETTINGS_ID || await ownerExists()) return;
      const code = ensureCode();
      const where = process.env.LKIN_OWNER_SETUP_CODE ? 'задан переменной LKIN_OWNER_SETUP_CODE' : `файл ${codeFile}`;
      deps.log(`[Owner Setup] Владельца ещё нет. Откройте программу в браузере и создайте владельца. Код запуска: ${code} (${where}).`);
    } catch (error: any) {
      deps.log(`[Owner Setup] Проверка владельца не выполнена: ${error?.message}`);
    }
  };

  app.get('/api/owner/setup', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const needed = !(await ownerExists());
      const codeRequired = !isLocalWorkplace(req);
      // Базу могли сменить уже после запуска: код должен существовать к моменту, когда его спросят
      if (needed && codeRequired && !setupCode) await prepareOwnerSetup();
      // Владельца нет, но администраторы уже есть (server/firstAdmins.ts): окну нужен и обычный вход
      const canLogin = needed && await getPrisma().user.count({ where: { role: 'ADMIN', isActive: true, password: { not: '' } } }) > 0;
      res.json({ needed, codeRequired, canLogin });
    } catch (error) {
      const failure = classifyDbError(error);
      res.status(503).json({ code: failure?.code || 'DB_UNAVAILABLE', error: failure?.message || 'База временно недоступна.' });
    }
  });

  app.post('/api/owner/setup', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const local = isLocalWorkplace(req);
    const { symbol, name, password } = req.body || {};
    const code = local ? '' : req.body?.code;
    if ([code, symbol, name, password].some(v => typeof v !== 'string')) {
      return res.status(400).json({ success: false, message: 'Заполните все поля.' });
    }
    const login = symbol.trim();
    const displayName = name.trim() || 'Владелец';
    if (!/^[\p{L}\p{N}._-]{3,64}$/u.test(login)) return res.status(400).json({ success: false, message: 'Логин: от 3 до 64 букв, цифр, точек, дефисов или подчёркиваний.' });
    const weak = checkNewPassword(password, login, MIN_OWNER_PASSWORD_LENGTH);
    if (weak) return res.status(400).json({ success: false, message: weak });
    const attempt = beginLoginAttempt('owner-setup', String(req.ip || req.socket.remoteAddress || ''));
    if (attempt.wait > 0) return res.status(429).json({ success: false, message: waitText(attempt.wait) });
    try {
      if (await ownerExists()) {
        attempt.release();
        return res.status(409).json({ success: false, code: 'OWNER_EXISTS', message: 'Владелец уже создан. Войдите своим логином и паролем.' });
      }
      if (!local) {
        const expected = Buffer.from(ensureCode());
        const given = Buffer.from(code.trim());
        if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) {
          return res.status(401).json({ success: false, message: 'Код запуска не подходит. Он записан в журнале запуска сервера и в папке данных.' });
        }
      }
      attempt.succeeded();
      const prisma = getPrisma();
      const all = await prisma.user.findMany({ select: { id: true, symbol: true } });
      if (all.some((u: any) => u.id !== OWNER_ID && String(u.symbol || '').toLowerCase() === login.toLowerCase())) {
        return res.status(409).json({ success: false, message: 'Такой логин уже занят.' });
      }
      const data = { symbol: login, name: displayName, role: 'OWNER', password: await deps.hashPassword(password), isActive: true, validUntil: null, mustChangePassword: false, tempPasswordUntil: null, lastLoginAt: new Date() };
      // Двое на разных компьютерах могут дойти сюда вместе. Создаёт первый: строка либо
      // появляется (единственный id), либо занимается, только пока пароль в ней пуст
      const claimed = await prisma.user.updateMany({ where: { id: OWNER_ID, password: '' }, data });
      if (claimed.count === 0) {
        try { await prisma.user.create({ data: { id: OWNER_ID, ...data } }); }
        catch (error: any) {
          if (error?.code !== 'P2002') throw error;
          return res.status(409).json({ success: false, code: 'OWNER_EXISTS', message: 'Владельца только что создали на другом компьютере. Войдите его логином и паролем.' });
        }
      }
      const user = await prisma.user.findUnique({ where: { id: OWNER_ID } });
      ownerKnown = true;
      setupCode = '';
      try { fs.rmSync(codeFile, { force: true }); } catch (_) { /* файл удалит администратор */ }
      deps.invalidateAuthUser?.(user.id);
      deps.log(`[Owner Setup] Владелец «${login}» создан.`);
      const { password: _password, ...safeUser } = user;
      res.json({ success: true, user: { ...safeUser, rolePermissions: '{}' }, token: await deps.issueOwnerAuthToken(user.id) });
    } catch (error) {
      attempt.release();
      const failure = classifyDbError(error);
      deps.log(`[Owner Setup] Владелец не создан: ${(error as any)?.message || error}`);
      res.status(503).json({ success: false, code: failure?.code, message: failure?.message || 'Не удалось записать владельца в базу. Повторите попытку.' });
    }
  });

  return { prepareOwnerSetup };
}
