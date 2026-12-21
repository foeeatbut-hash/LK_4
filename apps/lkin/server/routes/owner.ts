import type { Express } from 'express';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { getPrisma, onDatabaseSwapped } from '../context.js';
import { loginWait, loginFailed, loginSucceeded } from '../security.js';

/**
 * Первый запуск: владелец заводится прямо в браузере.
 *
 * Пока в базе нет владельца с паролем, сервер выдаёт одноразовый код запуска:
 * пишет его в журнал запуска и в файл `owner-setup-code.txt` папки данных.
 * Код видит только тот, у кого есть доступ к серверу, — иначе владельцем
 * стал бы первый, кто открыл адрес в сети. Код можно задать заранее
 * переменной `LKIN_OWNER_SETUP_CODE` (автоматическая установка, проверки).
 *
 * После создания владелец входит обычной формой (логин и пароль), файл кода
 * удаляется, а маршрут создания больше ничего не принимает.
 */
export const OWNER_ID = 'flux-owner';
const CODE_FILE = 'owner-setup-code.txt';

let ownerKnown: Promise<boolean> | null = null;
onDatabaseSwapped(() => { ownerKnown = null; });

/** Есть ли владелец, которым можно войти. */
export async function ownerExists(): Promise<boolean> {
  if (!ownerKnown) ownerKnown = (async () => {
    const owner = await getPrisma().user.findFirst({ where: { role: 'OWNER' }, select: { password: true } });
    return !!owner?.password;
  })().catch(error => { ownerKnown = null; throw error; });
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
      if (await ownerExists()) return;
      const code = ensureCode();
      const where = process.env.LKIN_OWNER_SETUP_CODE ? 'задан переменной LKIN_OWNER_SETUP_CODE' : `файл ${codeFile}`;
      deps.log(`[Owner Setup] Владельца ещё нет. Откройте программу в браузере и создайте владельца. Код запуска: ${code} (${where}).`);
    } catch (error: any) {
      deps.log(`[Owner Setup] Проверка владельца не выполнена: ${error?.message}`);
    }
  };

  app.get('/api/owner/setup', async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try { res.json({ needed: !(await ownerExists()) }); }
    catch (_) { res.status(503).json({ error: 'База временно недоступна.' }); }
  });

  app.post('/api/owner/setup', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const addr = String(req.ip || req.socket.remoteAddress || '');
    if (loginWait('owner-setup', addr) > 0) return res.status(429).json({ success: false, message: 'Слишком много попыток. Повторите позже.' });
    const { code, symbol, name, password } = req.body || {};
    if ([code, symbol, name, password].some(v => typeof v !== 'string')) {
      return res.status(400).json({ success: false, message: 'Заполните код запуска, логин, имя и пароль.' });
    }
    const login = symbol.trim();
    const displayName = name.trim() || 'Владелец';
    if (!/^[\p{L}\p{N}._-]{3,64}$/u.test(login)) return res.status(400).json({ success: false, message: 'Логин: от 3 до 64 букв, цифр, точек, дефисов или подчёркиваний.' });
    if (password.length < 10 || password.length > 1024) return res.status(400).json({ success: false, message: 'Пароль владельца — не короче 10 символов.' });
    try {
      if (await ownerExists()) return res.status(409).json({ success: false, message: 'Владелец уже создан. Войдите своим логином и паролем.' });
      const expected = Buffer.from(ensureCode());
      const given = Buffer.from(code.trim());
      if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) {
        loginFailed('owner-setup', addr);
        return res.status(401).json({ success: false, message: 'Код запуска не подходит. Он записан в журнале запуска сервера и в папке данных.' });
      }
      const prisma = getPrisma();
      const taken = await prisma.user.findFirst({ where: { symbol: login, NOT: { id: OWNER_ID } }, select: { id: true } });
      if (taken) return res.status(409).json({ success: false, message: 'Такой логин уже занят.' });
      const hash = await deps.hashPassword(password);
      const user = await prisma.user.upsert({ where: { id: OWNER_ID },
        update: { symbol: login, name: displayName, role: 'OWNER', password: hash, isActive: true, validUntil: null, lastLoginAt: new Date() },
        create: { id: OWNER_ID, symbol: login, name: displayName, role: 'OWNER', password: hash, isActive: true, validUntil: null, lastLoginAt: new Date() },
      });
      ownerKnown = Promise.resolve(true);
      setupCode = '';
      try { fs.rmSync(codeFile, { force: true }); } catch (_) { /* файл удалит администратор */ }
      loginSucceeded('owner-setup', addr);
      deps.invalidateAuthUser?.(user.id);
      deps.log(`[Owner Setup] Владелец «${login}» создан.`);
      const { password: _password, ...safeUser } = user;
      res.json({ success: true, user: { ...safeUser, rolePermissions: '{}' }, token: await deps.issueOwnerAuthToken(user.id) });
    } catch (_) {
      res.status(503).json({ success: false, message: 'Не удалось записать владельца в базу. Повторите после восстановления подключения.' });
    }
  });

  return { prepareOwnerSetup };
}
