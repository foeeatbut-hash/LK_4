import type { Express, Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import { getPrisma, sendError } from '../context.js';
import { getDialect } from '../ddl.js';
import { seal, unseal, publicAccount, keySource, keyProblem } from '../mail/secret.js';
import * as imap from '../mail/imap.js';
import { syncAccount, isSyncing, loadBody, credsOf, searchTextOf } from '../mail/sync.js';
import {
  readableAccount, readableAccounts, isShared, msgKeyOf,
  seenKeys, setSeenLocal, unreadByFolder, threadStates,
} from '../mail/access.js';
import { watchAccount, stopWatch, restartWatch } from '../mail/idle.js';
import { verifySmtp } from '../mail/send.js';
import { discover, defaultImapSecure, defaultSmtpSecure } from '../mail/discover.js';
import { validateMailHost } from '../mail/hostGuard.js';
import { readableAttachment, attachmentOnDisk, publicAttachment } from '../mail/attachments.js';
import { dropMessages } from '../mail/attachFile.js';
import { hardenFileResponse } from '../security.js';

/**
 * Маршруты раздела «Почта».
 *
 * Ящики двух родов. Личный видит только владелец — чужую переписку не должен
 * видеть никто, включая администратора; это строже, чем в остальных разделах.
 * Общий рабочий ящик видят все сотрудники, а настраивает тот, кому выдано
 * право `mail.shared.manage`. Правила собраны в ../mail/access.ts и проверяются на
 * каждом маршруте.
 *
 * Пароль наружу не отдаётся ни при каких условиях: ответы собираются только
 * через publicAccount().
 */

// ── Известные почтовые службы ────────────────────────────────────────────────
//
// Человек знает свой адрес и пароль, а адреса серверов и номера портов — нет.
// Подставляем их сами: это разница между «подключилось за минуту» и «пошёл
// искать в интернете, как настроить IMAP».

interface Preset {
  title: string;
  imapHost: string; imapPort: number;
  smtpHost: string; smtpPort: number;
  /** Что сказать человеку про пароль — у большинства нужен отдельный */
  hint: string;
  help: string;
}

const PRESETS: Record<string, Preset> = {
  'gmail.com': {
    title: 'Gmail',
    imapHost: 'imap.gmail.com', imapPort: 993,
    smtpHost: 'smtp.gmail.com', smtpPort: 465,
    hint: 'Нужен пароль приложения: обычный пароль Google не подойдёт. Включите двухэтапную проверку и создайте пароль приложения.',
    help: 'https://support.google.com/accounts/answer/185833',
  },
  'yandex.ru': {
    title: 'Яндекс Почта',
    imapHost: 'imap.yandex.ru', imapPort: 993,
    smtpHost: 'smtp.yandex.ru', smtpPort: 465,
    hint: 'Нужен пароль приложения из настроек Яндекс ID, а не пароль от учётной записи.',
    help: 'https://yandex.ru/support/id/authorization/app-passwords.html',
  },
  'mail.ru': {
    title: 'Mail.ru',
    imapHost: 'imap.mail.ru', imapPort: 993,
    smtpHost: 'smtp.mail.ru', smtpPort: 465,
    hint: 'Нужен пароль для внешнего приложения из настроек безопасности почты.',
    help: 'https://help.mail.ru/mail/security/protection/external',
  },
  'outlook.com': {
    title: 'Outlook',
    imapHost: 'outlook.office365.com', imapPort: 993,
    smtpHost: 'smtp.office365.com', smtpPort: 587,
    hint: 'Для рабочих учётных записей доступ по паролю может быть закрыт политикой организации.',
    help: '',
  },
};

// Один и тот же ящик встречается под разными доменами
const ALIASES: Record<string, string> = {
  'ya.ru': 'yandex.ru', 'yandex.com': 'yandex.ru', 'yandex.by': 'yandex.ru', 'yandex.kz': 'yandex.ru',
  'googlemail.com': 'gmail.com',
  'bk.ru': 'mail.ru', 'inbox.ru': 'mail.ru', 'list.ru': 'mail.ru', 'internet.ru': 'mail.ru',
  'hotmail.com': 'outlook.com', 'live.com': 'outlook.com', 'msn.com': 'outlook.com',
};

function presetFor(email: string): (Preset & { domain: string }) | null {
  const at = String(email || '').lastIndexOf('@');
  if (at < 0) return null;
  const raw = email.slice(at + 1).toLowerCase().trim();
  const domain = ALIASES[raw] || raw;
  const p = PRESETS[domain];
  if (p) return { ...p, domain };
  // Неизвестный домен: почти всегда работает imap.<домен> и smtp.<домен>
  if (!raw.includes('.')) return null;
  return {
    domain: raw,
    title: raw,
    imapHost: `imap.${raw}`, imapPort: 993,
    smtpHost: `smtp.${raw}`, smtpPort: 465,
    hint: 'Настройки подставлены по домену — проверьте их у своего почтового администратора, если связь не установится.',
    help: '',
  };
}

// ── Вспомогательное ──────────────────────────────────────────────────────────

/** Ящик, доступный на чтение: свой личный или общий. Чужой — «не найден». */
async function ownedAccount(req: Request, id: string) {
  const access = await readableAccount(req, id);
  return access ? access.acc : null;
}

/** Письмо через доступный ящик. */
async function ownedMessage(req: Request, id: string) {
  const prisma = getPrisma();
  const msg = await prisma.mailMessage.findUnique({ where: { id } });
  if (!msg) return null;
  const access = await readableAccount(req, msg.accountId);
  if (!access) return null;
  return { msg, acc: access.acc };
}

const str = (v: any, max = 300) => String(v ?? '').trim().slice(0, max);
// Пустая строка для Number() — это 0, и пустое поле формы становилось числом
const num = (v: any, def: number) => (v === '' || v === null || v === undefined || !Number.isFinite(Number(v)) ? def : Number(v));
/** Порт сервера: целое от 1 до 65535, иначе — значение по умолчанию */
const portOf = (v: any, def: number) => {
  const n = num(v, def);
  return Number.isInteger(n) && n >= 1 && n <= 65535 ? n : def;
};

const ALLOWED_IMAP_PORTS = new Set([143, 993]);
const ALLOWED_SMTP_PORTS = new Set([25, 465, 587]);

function validateMailPort(port: number, kind: 'IMAP' | 'SMTP'): string | null {
  const allowed = kind === 'IMAP' ? ALLOWED_IMAP_PORTS : ALLOWED_SMTP_PORTS;
  if (!allowed.has(Number(port))) {
    const list = [...allowed].join(', ');
    return `Недопустимый порт ${kind} (разрешены: ${list})`;
  }
  return null;
}

function sanitizeMailError(raw: unknown, kind: 'IMAP' | 'SMTP'): string {
  const msg = String(raw || '').trim();
  if (!msg) return '';
  const low = msg.toLowerCase();
  if (low.includes('внутреннюю или запрещённую сеть') || low.includes('недопустимый порт')) return msg;
  if (/(auth|authentication|invalid credentials|login|535|неверный логин|неверный пароль|пароль приложения)/i.test(low)) {
    return 'Неверный логин или пароль. Проверьте данные входа или пароль приложения.';
  }
  if (/(etimedout|timeout|timed out|превышено время|не ответил)/i.test(low)) {
    return `Сервер ${kind} не ответил вовремя. Проверьте адрес и порт.`;
  }
  if (/(enotfound|eai_again|не найден|определить адрес)/i.test(low)) {
    return `Адрес сервера ${kind} не найден. Проверьте правильность написания.`;
  }
  if (/(tls|ssl|cert|handshake|wrong version|сертификат|шифрован)/i.test(low)) {
    return `Ошибка защищённого соединения (TLS/SSL) с сервером ${kind}. Проверьте порт и режим шифрования.`;
  }
  if (/(econnrefused|econnreset|ehostunreach|enetunreach|epipe|socket|connect|отклонил|разорвано)/i.test(low)) {
    return `Не удалось подключиться к серверу ${kind}. Проверьте адрес, порт и шифрование.`;
  }
  return `Ошибка соединения с сервером ${kind}. Проверьте настройки подключения.`;
}


export interface MailDeps {
  userDataPath: string;
  /** Проверка выданного права; отвечает клиенту сама, если права нет */
  enforce: (req: Request, res: Response, feature: string) => Promise<boolean>;
  /** Тот же вопрос молча — когда право лишь меняет вид ответа */
  mayFeature: (req: Request, feature: string) => Promise<boolean>;
}

export function registerMailRoutes(app: Express, deps: MailDeps): void {
  // ── Подсказка по адресу ───────────────────────────────────────────────────
  app.get('/api/mail/preset', (req: Request, res: Response) => {
    const p = presetFor(str(req.query.email as string, 200));
    if (!p) return res.json({ preset: null });
    res.json({ preset: p, known: Boolean(PRESETS[p.domain]) });
  });

  // ── Ящики ─────────────────────────────────────────────────────────────────
  app.get('/api/mail/accounts', async (req: Request, res: Response) => {
    try {
      const prisma = getPrisma();
      const me = (req as any).authUser;
      if (!me) return res.json({ accounts: [], keyIn: 'file' });
      const list = await readableAccounts(req);
      const maySetup = await deps.mayFeature(req, 'mail.shared.manage');
      res.json({
        accounts: list.map((a: any) => ({
          ...publicAccount(a),
          syncing: isSyncing(a.id),
          // Настройки общего ящика правит не всякий, кто его видит
          canEdit: !isShared(a) || maySetup,
        })),
        keyIn: keySource(),
        mayShared: maySetup,
      });
    } catch (err) { sendError(res, err); }
  });

  /**
   * Найти сервер по адресу, если подсказка по домену не подошла.
   *
   * Подсказка угадывает «imap.<домен>», и для почты предприятия это почти
   * всегда мимо. Человек получал «Адрес сервера не найден» и упирался: свой
   * адрес он написал правильно, а про сервер не знает ничего и знать не должен.
   */
  app.get('/api/mail/discover', async (req: Request, res: Response) => {
    const email = str(req.query.email as string, 200).toLowerCase();
    if (!email.includes('@')) return res.status(400).json({ error: 'Укажите адрес почты' });
    try {
      const found = await discover(email);
      res.json(found);
    } catch (err) { sendError(res, err); }
  });

  app.post('/api/mail/accounts', async (req: Request, res: Response) => {
    try {
      const prisma = getPrisma();
      const me = (req as any).authUser;
      if (!me) return res.status(401).json({ error: 'Требуется вход' });

      const email = str(req.body?.email, 200).toLowerCase();
      if (!email.includes('@')) return res.status(400).json({ error: 'Укажите адрес почты' });
      const password = String(req.body?.password ?? '');
      if (!password) return res.status(400).json({ error: 'Укажите пароль' });

      // Общий ящик заводится один раз и виден всем — на это нужно право
      const shared = String(req.body?.scope || 'PERSONAL') === 'SHARED';
      if (shared && !(await deps.enforce(req, res, 'mail.shared.manage'))) return;
      if (shared) {
        const already = await prisma.mailAccount.findFirst({ where: { scope: 'SHARED', email } });
        if (already) return res.status(400).json({ error: 'Такой общий ящик уже подключён' });
      }

      // Один личный ящик подключается один раз: повторное нажатие «Подключить»
      // после неудачной проверки иначе плодило одинаковые ящики в списке
      if (!shared) {
        const dup = await prisma.mailAccount.findFirst({ where: { scope: 'PERSONAL', ownerId: me.id, email } });
        if (dup) return res.status(400).json({ error: 'Этот ящик у вас уже подключён — откройте его настройки' });
      }

      const p = presetFor(email);
      const imapHost = str(req.body?.imapHost, 200) || p?.imapHost || '';
      const smtpHost = str(req.body?.smtpHost, 200) || p?.smtpHost || '';
      const imapPort = portOf(req.body?.imapPort, p?.imapPort || 993);
      const smtpPort = portOf(req.body?.smtpPort, p?.smtpPort || 465);
      const portErr = validateMailPort(imapPort, 'IMAP') || validateMailPort(smtpPort, 'SMTP');
      if (portErr) return res.status(400).json({ error: portErr });
      const [imapHostErr, smtpHostErr] = await Promise.all([
        validateMailHost(imapHost, 'IMAP'),
        validateMailHost(smtpHost, 'SMTP'),
      ]);
      if (imapHostErr) return res.status(400).json({ error: imapHostErr });
      if (smtpHostErr) return res.status(400).json({ error: smtpHostErr });

      const sealed = seal(password);
      const acc = await prisma.mailAccount.create({
        data: {
          scope: shared ? 'SHARED' : 'PERSONAL',
          // У общего ящика владельца нет: он переживает увольнение того,
          // кто его настроил
          ownerId: shared ? '' : me.id,
          label: str(req.body?.label, 80) || (shared ? 'Общая почта' : ''),
          sortOrder: shared ? 0 : num(req.body?.sortOrder, 100),
          email,
          displayName: str(req.body?.displayName, 120) || me.name || '',
          imapHost,
          imapPort,
          // Шифрование, не названное явно, определяется портом: форма шлёт только
          // порты, а на 143 и 587 SSL с первого байта не работает
          imapSecure: typeof req.body?.imapSecure === 'boolean' ? req.body.imapSecure : defaultImapSecure(imapPort),
          smtpHost,
          smtpPort,
          smtpSecure: typeof req.body?.smtpSecure === 'boolean' ? req.body.smtpSecure : defaultSmtpSecure(smtpPort),
          login: str(req.body?.login, 200) || email,
          secret: sealed.secret,
          secretNonce: sealed.nonce,
          syncDays: Math.max(1, Math.min(3650, num(req.body?.syncDays, 90))),
        },
      });
      // Ящик подключён — начинаем ждать письма, не дожидаясь «Проверить»
      watchAccount(acc.id);
      res.json({ account: publicAccount(acc) });
    } catch (err) { sendError(res, err); }
  });

  app.put('/api/mail/accounts/:id', async (req: Request, res: Response) => {
    try {
      const prisma = getPrisma();
      const acc = await ownedAccount(req, req.params.id);
      if (!acc) return res.status(404).json({ error: 'Ящик не найден' });
      // Общий ящик видят все, но пароль и серверы правит только тот,
      // кому выдано право: иначе любой сотрудник выбил бы ящик из строя
      if (isShared(acc) && !(await deps.enforce(req, res, 'mail.shared.manage'))) return;

      const data: any = {};
      const b = req.body || {};
      if (b.label !== undefined) data.label = str(b.label, 80);
      // Адрес можно поправить, пока ящик ни разу не читался: опечатка в адресе —
      // самая частая причина неудачной первой проверки, а после неё форма
      // работает уже как правка. Прочитанный ящик не переименовать: письма в
      // базе привязаны к тому адресу, с которого их скачали
      if (b.email !== undefined && !acc.lastSyncAt) {
        const e = str(b.email, 200).toLowerCase();
        if (e.includes('@')) data.email = e;
      }
      if (b.sortOrder !== undefined) data.sortOrder = num(b.sortOrder, acc.sortOrder);
      if (b.displayName !== undefined) data.displayName = str(b.displayName, 120);
      if (b.imapHost !== undefined) {
        const nextImapHost = str(b.imapHost, 200);
        const hostErr = await validateMailHost(nextImapHost, 'IMAP');
        if (hostErr) return res.status(400).json({ error: hostErr });
        data.imapHost = nextImapHost;
      }
      if (b.imapPort !== undefined) {
        const nextImapPort = portOf(b.imapPort, acc.imapPort);
        const pErr = validateMailPort(nextImapPort, 'IMAP');
        if (pErr) return res.status(400).json({ error: pErr });
        data.imapPort = nextImapPort;
      }
      if (typeof b.imapSecure === 'boolean') data.imapSecure = b.imapSecure;
      else if (b.imapPort !== undefined) data.imapSecure = defaultImapSecure(data.imapPort);
      if (b.smtpHost !== undefined) {
        const nextSmtpHost = str(b.smtpHost, 200);
        const hostErr = await validateMailHost(nextSmtpHost, 'SMTP');
        if (hostErr) return res.status(400).json({ error: hostErr });
        data.smtpHost = nextSmtpHost;
      }
      if (b.smtpPort !== undefined) {
        const nextSmtpPort = portOf(b.smtpPort, acc.smtpPort);
        const pErr = validateMailPort(nextSmtpPort, 'SMTP');
        if (pErr) return res.status(400).json({ error: pErr });
        data.smtpPort = nextSmtpPort;
      }
      if (typeof b.smtpSecure === 'boolean') data.smtpSecure = b.smtpSecure;
      else if (b.smtpPort !== undefined) data.smtpSecure = defaultSmtpSecure(data.smtpPort);
      if (b.login !== undefined) data.login = str(b.login, 200);
      if (b.active !== undefined) data.active = b.active !== false;
      if (b.syncDays !== undefined) data.syncDays = Math.max(1, Math.min(3650, num(b.syncDays, acc.syncDays)));
      // Пустой пароль в запросе — «не менять», а не «стереть»: иначе правка
      // подписи выбивала бы ящик из строя
      if (b.password) {
        const sealed = seal(String(b.password), acc);
        data.secret = sealed.secret;
        data.secretNonce = sealed.nonce;
        data.lastError = '';
      }

      const next = await prisma.mailAccount.update({ where: { id: acc.id }, data });
      // Настройки соединения изменились — старое держать нельзя
      await imap.closeConnection(acc.id);
      if (next.active) restartWatch(acc.id); else stopWatch(acc.id);
      res.json({ account: publicAccount(next) });
    } catch (err) { sendError(res, err); }
  });

  app.delete('/api/mail/accounts/:id', async (req: Request, res: Response) => {
    try {
      const prisma = getPrisma();
      const acc = await ownedAccount(req, req.params.id);
      if (!acc) return res.status(404).json({ error: 'Ящик не найден' });
      if (isShared(acc) && !(await deps.enforce(req, res, 'mail.shared.manage'))) return;

      stopWatch(acc.id);
      await imap.closeConnection(acc.id);
      const msgs = await prisma.mailMessage.findMany({ where: { accountId: acc.id }, select: { id: true } });
      const ids = msgs.map((m: any) => m.id);
      if (ids.length) await prisma.mailAttachment.deleteMany({ where: { messageId: { in: ids } } });
      await prisma.mailMessage.deleteMany({ where: { accountId: acc.id } });
      await prisma.mailFolder.deleteMany({ where: { accountId: acc.id } });
      await prisma.mailDraft.deleteMany({ where: { accountId: acc.id } });
      await prisma.mailSeenLocal.deleteMany({ where: { accountId: acc.id } }).catch(() => {});
      await prisma.mailThreadState.deleteMany({ where: { accountId: acc.id } }).catch(() => {});
      await prisma.mailActivity.deleteMany({ where: { accountId: acc.id } }).catch(() => {});
      await prisma.mailAccount.delete({ where: { id: acc.id } });

      // Скачанные вложения тоже убираем: переписки больше нет
      try { fs.rmSync(path.join(deps.userDataPath, 'mail_files', acc.id), { recursive: true, force: true }); } catch (_) { /* нечего удалять */ }
      res.json({ ok: true });
    } catch (err) { sendError(res, err); }
  });

  /** Проверка связи. Отвечает на два вопроса раздельно: IMAP и SMTP. */
  app.post('/api/mail/accounts/:id/verify', async (req: Request, res: Response) => {
    try {
      const acc = await ownedAccount(req, req.params.id);
      if (!acc) return res.status(404).json({ error: 'Ящик не найден' });
      const password = unseal(acc.secret, acc.secretNonce);
      if (!password) return res.json({ imap: { ok: false, error: keyProblem() || 'Пароль не задан или не читается' } });
      // Отправку проверяем тоже — раньше это было только обещано в пояснении, а
      // неверный сервер исходящих обнаруживался в момент, когда человек нажимал
      // «Отправить» на готовом письме и терял его. Обе проверки идут вместе: у
      // каждой свои сроки ожидания, и вдвоём подряд окно «Проверяем связь…»
      // висело бы больше минуты
      const imapPortErr = validateMailPort(acc.imapPort, 'IMAP');
      const smtpPortErr = validateMailPort(acc.smtpPort, 'SMTP');
      const [imapHostErr, smtpHostErr] = await Promise.all([
        imapPortErr ? Promise.resolve(imapPortErr) : validateMailHost(acc.imapHost, 'IMAP'),
        smtpPortErr ? Promise.resolve(smtpPortErr) : validateMailHost(acc.smtpHost, 'SMTP'),
      ]);
      const [rawImap, rawSmtp] = await Promise.all([
        imapHostErr ? Promise.resolve({ ok: false, error: imapHostErr }) : imap.verify({ ...credsOf(acc), password }),
        smtpHostErr
          ? Promise.resolve({ ok: false, error: smtpHostErr })
          : verifySmtp({
              smtpHost: acc.smtpHost, smtpPort: acc.smtpPort, smtpSecure: acc.smtpSecure !== false,
              login: acc.login || acc.email, password,
            }),
      ]);
      const result = rawImap.ok ? rawImap : { ...rawImap, error: sanitizeMailError(rawImap.error, 'IMAP') };
      const smtp = rawSmtp.ok ? rawSmtp : { ...rawSmtp, error: sanitizeMailError(rawSmtp.error, 'SMTP') };
      const prisma = getPrisma();
      await prisma.mailAccount.update({
        where: { id: acc.id },
        data: { lastError: result.ok ? (smtp.ok ? '' : smtp.error) : result.error },
      });
      res.json({ imap: result, smtp });
    } catch (err) { sendError(res, err); }
  });

  // ── Синхронизация ─────────────────────────────────────────────────────────
  app.post('/api/mail/accounts/:id/sync', async (req: Request, res: Response) => {
    try {
      const acc = await ownedAccount(req, req.params.id);
      if (!acc) return res.status(404).json({ error: 'Ящик не найден' });
      const report = await syncAccount(acc.id, {
        deep: req.body?.deep === true,
        only: str(req.body?.folderId, 60) || undefined,
      });
      res.json({ report });
    } catch (err) { sendError(res, err); }
  });

  // ── Папки ─────────────────────────────────────────────────────────────────
  app.get('/api/mail/folders', async (req: Request, res: Response) => {
    try {
      const prisma = getPrisma();
      const acc = await ownedAccount(req, str(req.query.accountId as string, 60));
      if (!acc) return res.json({ folders: [] });
      const me = (req as any).authUser;
      const folders = await prisma.mailFolder.findMany({
        where: { accountId: acc.id }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      });
      // В общем ящике «непрочитано» у каждого своё, поэтому счётчик считается
      // от лица спрашивающего, а не берётся из сохранённого поля папки
      const unread = await unreadByFolder(acc, me?.id || '');
      res.json({
        folders: folders.map((f: any) => ({ ...f, unread: unread[f.id] ?? (isShared(acc) ? 0 : f.unread) })),
        shared: isShared(acc),
      });
    } catch (err) { sendError(res, err); }
  });

  // ── Список писем цепочками ────────────────────────────────────────────────
  //
  // Список показывает переписки, а не отдельные письма: так устроен Gmail, и
  // так человек и думает о почте. Страницы считаем по цепочкам, иначе на
  // границе страницы переписка разрывалась бы пополам.
  app.get('/api/mail/threads', async (req: Request, res: Response) => {
    try {
      const prisma = getPrisma();
      const acc = await ownedAccount(req, str(req.query.accountId as string, 60));
      if (!acc) return res.json({ threads: [], total: 0 });

      const folderId = str(req.query.folderId as string, 60);
      const q = str(req.query.q as string, 200).toLowerCase();
      const onlyUnread = req.query.unread === '1';
      const onlyFlagged = req.query.flagged === '1';
      const take = Math.max(1, Math.min(100, num(req.query.limit, 40)));
      const skip = Math.max(0, num(req.query.skip, 0));

      const me = (req as any).authUser;
      const shared = isShared(acc);
      // Личные отметки прочтения нужны только общему ящику
      const mySeen = shared ? await seenKeys(acc.id, me?.id || '') : new Set<string>();

      const where: any = { accountId: acc.id };
      if (folderId) where.folderId = folderId;
      // Отбор «только непрочитанные» в общем ящике идёт по личным отметкам,
      // а их в запросе к базе не выразить — отбираем уже собранные цепочки
      if (onlyUnread && !shared) where.seen = false;
      if (onlyFlagged) where.flagged = true;
      if (q) where.searchText = { contains: q };

      // Сначала — какие переписки попадают на страницу (+1 для быстрого определения hasMore)
      const rawGroups = await prisma.mailMessage.groupBy({
        by: ['threadKey'],
        where,
        _max: { sentAt: true },
        _count: { _all: true },
        orderBy: { _max: { sentAt: 'desc' } },
        take: take + 1,
        skip,
      });
      const hasMore = rawGroups.length > take;
      const groups = hasMore ? rawGroups.slice(0, take) : rawGroups;
      if (!groups.length) return res.json({ threads: [], total: 0, hasMore: false, shared });

      const keys = groups.map((g: any) => g.threadKey);
      // Затем — сами письма этих переписок
      const msgs = await prisma.mailMessage.findMany({
        where: { ...where, threadKey: { in: keys } },
        orderBy: { sentAt: 'asc' },
        select: {
          id: true, threadKey: true, folderId: true, uid: true, messageId: true, fromName: true,
          fromAddr: true, toAddrs: true, subject: true, snippet: true, sentAt: true, seen: true,
          flagged: true, answered: true, hasFiles: true, size: true,
        },
      });
      // Состояние работы с перепиской: кто взял, кто ответил
      const states = shared ? await threadStates(acc.id, keys) : new Map();
      const isSeen = (m: any) => (shared ? mySeen.has(msgKeyOf(m)) : m.seen);

      const byKey = new Map<string, any[]>();
      for (const m of msgs) {
        const arr = byKey.get(m.threadKey) || [];
        arr.push(m);
        byKey.set(m.threadKey, arr);
      }

      let threads = groups.map((g: any) => {
        const list = byKey.get(g.threadKey) || [];
        const last = list[list.length - 1];
        const st = states.get(g.threadKey) || null;
        return {
          threadKey: g.threadKey,
          count: list.length,
          // Непрочитанной считается вся переписка, если непрочитано хоть одно
          unread: list.some((m: any) => !isSeen(m)),
          flagged: list.some((m: any) => m.flagged),
          hasFiles: list.some((m: any) => m.hasFiles),
          answered: last?.answered || false,
          subject: list[0]?.subject || last?.subject || '',
          snippet: last?.snippet || '',
          sentAt: last?.sentAt || g._max?.sentAt,
          // Отправители в порядке появления — из них раздел соберёт подпись
          from: list.map((m: any) => ({ name: m.fromName, addr: m.fromAddr })),
          lastId: last?.id || '',
          ids: list.map((m: any) => m.id),
          keys: list.map((m: any) => msgKeyOf(m)),
          // Общий ящик: кто взял переписку в работу и кто на неё ответил
          state: st ? {
            status: st.status,
            claimedById: st.claimedById, claimedByName: st.claimedByName, claimedAt: st.claimedAt,
            repliedById: st.repliedById, repliedByName: st.repliedByName, repliedAt: st.repliedAt,
          } : null,
        };
      });

      if (shared && onlyUnread) threads = threads.filter((t: any) => t.unread);
      let totalCount = hasMore ? skip + threads.length + 1 : skip + threads.length;
      try {
        const isPg = getDialect() === 'postgresql';
        const quote = getDialect() === 'mysql' ? '`' : '"';
        const col = (name: string) => `${quote}${name}${quote}`;
        const conds: string[] = [];
        const params: any[] = [];
        const ph = (val: any) => {
          params.push(val);
          return isPg ? `$${params.length}` : '?';
        };
        conds.push(`${col('accountId')} = ${ph(acc.id)}`);
        if (folderId) conds.push(`${col('folderId')} = ${ph(folderId)}`);
        if (onlyUnread && !shared) conds.push(`${col('seen')} = ${ph(isPg ? false : 0)}`);
        if (onlyFlagged) conds.push(`${col('flagged')} = ${ph(isPg ? true : 1)}`);
        if (q) conds.push(`${col('searchText')} LIKE ${ph(`%${q}%`)}`);
        const countRows: any[] = await prisma.$queryRawUnsafe(
          `SELECT COUNT(DISTINCT ${col('threadKey')}) AS cnt FROM ${col('MailMessage')} WHERE ${conds.join(' AND ')}`,
          ...params,
        );
        const parsed = Number(countRows?.[0]?.cnt);
        if (Number.isFinite(parsed)) totalCount = parsed;
      } catch {
        // Fallback: bounded estimate using hasMore
      }
      res.json({ threads, total: totalCount, hasMore, shared });
    } catch (err) { sendError(res, err); }
  });

  /** Письма одной переписки — целиком, с телами уже скачанных. */
  app.get('/api/mail/thread', async (req: Request, res: Response) => {
    try {
      const prisma = getPrisma();
      const acc = await ownedAccount(req, str(req.query.accountId as string, 60));
      if (!acc) return res.json({ messages: [] });
      const key = str(req.query.threadKey as string, 500);
      if (!key) return res.json({ messages: [] });

      const messages = await prisma.mailMessage.findMany({
        where: { accountId: acc.id, threadKey: key },
        orderBy: { sentAt: 'asc' },
        select: {
          id: true, folderId: true, uid: true, messageId: true, fromName: true, fromAddr: true,
          toAddrs: true, ccAddrs: true, subject: true, snippet: true, sentAt: true, size: true,
          seen: true, flagged: true, answered: true, hasFiles: true, bodyAt: true,
        },
      });
      const ids = messages.map((m: any) => m.id);
      const files = ids.length
        ? await prisma.mailAttachment.findMany({ where: { messageId: { in: ids } } })
        : [];

      const me = (req as any).authUser;
      const shared = isShared(acc);
      const mySeen = shared ? await seenKeys(acc.id, me?.id || '') : new Set<string>();
      const shown = messages.map((m: any) => ({
        ...m,
        msgKey: msgKeyOf(m),
        seen: shared ? mySeen.has(msgKeyOf(m)) : m.seen,
      }));

      // Лента общего ящика: что коллеги уже сделали с этой перепиской
      const [state, activity] = shared
        ? await Promise.all([
            prisma.mailThreadState.findFirst({ where: { accountId: acc.id, threadKey: key } }),
            prisma.mailActivity.findMany({
              where: { accountId: acc.id, threadKey: key },
              orderBy: { createdAt: 'asc' }, take: 50,
            }),
          ])
        : [null, []];

      res.json({ messages: shown, attachments: files.map(publicAttachment), shared, state, activity });
    } catch (err) { sendError(res, err); }
  });

  /** Тело письма: из базы или с сервера. */
  app.get('/api/mail/messages/:id/body', async (req: Request, res: Response) => {
    try {
      const owned = await ownedMessage(req, req.params.id);
      if (!owned) return res.status(404).json({ error: 'Письмо не найдено' });
      const body = await loadBody(owned.msg.id);
      const prisma = getPrisma();
      const files = await prisma.mailAttachment.findMany({ where: { messageId: owned.msg.id } });
      res.json({ ...body, attachments: files.map(publicAttachment) });
    } catch (err) { sendError(res, err); }
  });

  // ── Флаги ─────────────────────────────────────────────────────────────────
  //
  // Пишем сразу в базу, а на почтовый сервер отправляем следом. Человек не
  // должен ждать сети, чтобы увидеть, что письмо отмечено прочитанным.
  app.post('/api/mail/flag', async (req: Request, res: Response) => {
    try {
      const prisma = getPrisma();
      const me = (req as any).authUser;
      if (!me) return res.status(401).json({ error: 'Требуется вход' });

      const ids: string[] = Array.isArray(req.body?.ids) ? req.body.ids.slice(0, 500).map((x: any) => String(x)) : [];
      const kind = str(req.body?.flag, 20); // seen | flagged
      const on = req.body?.on === true;
      if (!ids.length || !['seen', 'flagged'].includes(kind)) {
        return res.status(400).json({ error: 'Нечего отмечать' });
      }

      const found = await prisma.mailMessage.findMany({ where: { id: { in: ids } } });
      if (!found.length) return res.json({ ok: true, changed: 0 });
      // Доступ проверяется по ящику первого письма, поэтому остальные должны
      // быть из него же: иначе в список можно подмешать id чужих писем, и
      // они были бы изменены с правами своего ящика
      const msgs = found.filter((m: any) => m.accountId === found[0].accountId);

      const access = await readableAccount(req, msgs[0].accountId);
      if (!access) return res.status(404).json({ error: 'Письма не найдены' });
      const acc = access.acc;
      const shared = access.shared;
      const folderIds = [...new Set(msgs.map((m: any) => m.folderId))] as string[];

      if (shared && kind === 'seen') {
        // В общем ящике «прочитано» личное: отметка ложится только этому
        // сотруднику, у остальных девяти письмо остаётся непрочитанным
        await setSeenLocal(acc.id, me.id, msgs.map((m: any) => msgKeyOf(m)), on);
        return res.json({ ok: true, changed: msgs.length, local: true });
      }

      await prisma.mailMessage.updateMany({
        where: { id: { in: msgs.map((m: any) => m.id) } },
        data: kind === 'seen' ? { seen: on } : { flagged: on },
      });

      // Счётчики непрочитанного пересчитываем по затронутым папкам
      for (const fid of folderIds) {
        const unread = await prisma.mailMessage.count({ where: { folderId: fid, seen: false } });
        await prisma.mailFolder.update({ where: { id: fid }, data: { unread } });
      }

      res.json({ ok: true, changed: msgs.length });

      // На сервер — уже после ответа: раздел не ждёт сети
      const flag = kind === 'seen' ? '\\Seen' : '\\Flagged';
      for (const fid of folderIds) {
        const folder = await prisma.mailFolder.findUnique({ where: { id: fid } });
        if (!folder) continue;
        const uids = msgs.filter((m: any) => m.folderId === fid).map((m: any) => m.uid);
        imap.setFlag(credsOf(acc), folder.path, uids, flag, on).catch(async (err) => {
          await prisma.mailAccount.update({
            where: { id: acc.id }, data: { lastError: imap.explainError(err) },
          }).catch(() => null);
        });
      }
    } catch (err) { sendError(res, err); }
  });

  // ── Перемещение: в корзину, в архив, обратно ──────────────────────────────
  app.post('/api/mail/move', async (req: Request, res: Response) => {
    try {
      const prisma = getPrisma();
      const me = (req as any).authUser;
      if (!me) return res.status(401).json({ error: 'Требуется вход' });

      const ids: string[] = Array.isArray(req.body?.ids) ? req.body.ids.slice(0, 500).map((x: any) => String(x)) : [];
      const toKind = str(req.body?.to, 20).toUpperCase(); // TRASH | ARCHIVE | INBOX
      if (!ids.length) return res.status(400).json({ error: 'Нечего переносить' });

      const found = await prisma.mailMessage.findMany({ where: { id: { in: ids } } });
      if (!found.length) return res.json({ ok: true });
      // Только письма одного ящика — того, к которому проверен доступ
      const msgs = found.filter((m: any) => m.accountId === found[0].accountId);

      const access = await readableAccount(req, msgs[0].accountId);
      if (!access) return res.status(404).json({ error: 'Письма не найдены' });
      const acc = access.acc;

      const target = await prisma.mailFolder.findFirst({ where: { accountId: acc.id, kind: toKind } });
      if (!target) {
        return res.status(400).json({ error: `На сервере нет папки «${toKind === 'TRASH' ? 'Корзина' : toKind === 'ARCHIVE' ? 'Архив' : 'Входящие'}»` });
      }

      const folderIds = [...new Set(msgs.map((m: any) => m.folderId))] as string[];
      for (const fid of folderIds) {
        if (fid === target.id) continue;
        const folder = await prisma.mailFolder.findUnique({ where: { id: fid } });
        if (!folder) continue;
        const group = msgs.filter((m: any) => m.folderId === fid);
        try {
          await imap.moveMessages(credsOf(acc), folder.path, group.map((m: any) => m.uid), target.path);
          // Письмо переехало — его uid в новой папке нам неизвестен. Убираем
          // запись: следующая синхронизация принесёт письмо с верным uid.
          // Вместе с вложениями и их файлами на диске (C16)
          await dropMessages(prisma, { id: { in: group.map((m: any) => m.id) } });
        } catch (err: any) {
          return res.status(400).json({ error: sanitizeMailError(imap.explainError(err), 'IMAP') });
        }
        const unread = await prisma.mailMessage.count({ where: { folderId: fid, seen: false } });
        const total = await prisma.mailMessage.count({ where: { folderId: fid } });
        await prisma.mailFolder.update({ where: { id: fid }, data: { unread, total } });
      }
      res.json({ ok: true });
    } catch (err) { sendError(res, err); }
  });

  // ── Вложения ──────────────────────────────────────────────────────────────
  //
  // Файл скачивается с почтового сервера при первом обращении и остаётся на
  // диске: второй раз то же вложение открывается мгновенно.
  app.get('/api/mail/attachments/:id', async (req: Request, res: Response) => {
    try {
      const me = (req as any).authUser;
      if (!me) return res.status(401).json({ error: 'Требуется вход' });

      const found = await readableAttachment(req, req.params.id);
      if (!found) return res.status(404).json({ error: 'Вложение не найдено' });
      const { att, msg, acc } = found;

      const safeName = att.fileName.replace(/[\\/:*?"<>|]/g, '_') || 'файл';
      const got = await attachmentOnDisk(deps.userDataPath, att, msg, acc);
      if (!got.ok) return res.status(got.status).json({ error: got.error });
      // Присланный кем-то файл: без угадывания типа и в песочнице — открытый
      // с адреса программы, HTML или SVG выполнял бы скрипты от имени того, кто
      // его открыл. Отдаётся вложением (скачиванием), поэтому песочница и PDF
      // не мешает; тип из письма не учитываем — его пишет отправитель
      hardenFileResponse(res, 'application/octet-stream');
      // Отдача файла может не удаться уже после начала ответа (файл исчез,
      // клиент ушёл): ошибку принимает обратный вызов, а не внешний try
      res.download(got.file, safeName, (e) => { if (e) sendError(res, e); });
    } catch (err) { sendError(res, err); }
  });

  /** Пересчёт строки поиска — нужен после обновления программы. */
  app.post('/api/mail/reindex', async (req: Request, res: Response) => {
    try {
      const prisma = getPrisma();
      const acc = await ownedAccount(req, str(req.body?.accountId, 60));
      if (!acc) return res.status(404).json({ error: 'Ящик не найден' });
      // Пачками и только нужные поля: тела писем в память целиком не берём, а
      // пачка идёт одной транзакцией, чтобы сбой не оставил индекс наполовину
      let count = 0;
      let after = '';
      for (;;) {
        const msgs = await prisma.mailMessage.findMany({
          where: { accountId: acc.id, ...(after ? { id: { gt: after } } : {}) },
          select: { id: true, subject: true, fromName: true, fromAddr: true, snippet: true },
          orderBy: { id: 'asc' },
          take: 500,
        });
        if (!msgs.length) break;
        await prisma.$transaction(msgs.map((m: any) => prisma.mailMessage.update({
          where: { id: m.id },
          data: { searchText: searchTextOf(m.subject, m.fromName, m.fromAddr, m.snippet) },
        })));
        count += msgs.length;
        after = msgs[msgs.length - 1].id;
      }
      res.json({ ok: true, count });
    } catch (err) { sendError(res, err); }
  });
}
