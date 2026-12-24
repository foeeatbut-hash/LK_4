import type { Express, Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { getPrisma, sendError } from '../context.js';
import { readableAccount, addActivity } from '../mail/access.js';
import { sendMail, replySubject, forwardSubject, splitAddrs, htmlToText } from '../mail/send.js';
import { loadBody } from '../mail/sync.js';
import { readableAttachment, attachmentOnDisk } from '../mail/attachments.js';

/**
 * Написать и отправить письмо, а также подписи сотрудника.
 *
 * Подпись личная: сотрудник заводит её себе сам и может завести несколько —
 * с общей рабочей почты подписываются иначе, чем со своей. Подпись с общего
 * ящика тоже личная: письмо ушло от организации, но написал его человек, и
 * получателю важно знать, кто именно.
 */

const str = (v: any, max = 300) => String(v ?? '').trim().slice(0, max);
const bigStr = (v: any, max = 200000) => String(v ?? '').slice(0, max);

export interface ComposeDeps { userDataPath: string }

const sigDir = (base: string) => path.join(base, 'mail_sig');

/**
 * Разрешённые картинки подписи: только растровые, тип — по первым байтам файла.
 *
 * Раньше верили полю mimeType от браузера, а имя с расширением тоже брали у
 * него. «Картинка» x.shtml с HTML внутри раздавалась как страница с адреса
 * программы, и её скрипт работал от имени того, кто открыл ссылку (C1). Теперь
 * файл лежит под именем <id>.<ext>, а расширение выводится из сигнатуры.
 * SVG не принимаем: это документ со скриптами, а не картинка.
 */
const IMAGE_EXT: Record<string, string> = {
  'image/png': '.png', 'image/jpeg': '.jpg', 'image/gif': '.gif', 'image/webp': '.webp',
};

/** Тип картинки по сигнатуре: PNG, JPEG, GIF, WebP. Иначе — пустая строка. */
export function sniffImageType(buf: Buffer): string {
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length >= 6 && /^GIF8[79]a$/.test(buf.subarray(0, 6).toString('latin1'))) return 'image/gif';
  if (buf.length >= 12 && buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  return '';
}

/** Адрес картинки подписи: по имени файла на диске, а не по присланному имени. */
const sigUrl = (img: { id: string; fileName: string; filePath?: string | null }) =>
  `/mail_sig/${img.id}/${encodeURIComponent(path.basename(String(img.filePath || '')) || img.fileName)}`;

/**
 * Файл картинки на диске этого компьютера. Хранится картинка в базе, диск — только
 * копия для раздачи и вложения: загрузить её могли на другом компьютере.
 */
export async function signatureFile(base: string, id: string): Promise<string> {
  const find = (omit?: { data: true }) => getPrisma().mailSignatureImage.findUnique({ where: { id }, ...(omit ? { omit } : {}) });
  const img = await find({ data: true });
  const name = path.basename(String(img?.filePath || '').replace(/\\/g, '/'));
  if (!img || !name) return '';
  const file = path.join(sigDir(base), img.id, name);
  if (fs.existsSync(file)) return file;
  const full = await find();
  if (!full?.data?.length) return '';
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const next = `${file}.${crypto.randomUUID()}`;
  fs.writeFileSync(next, Buffer.from(full.data));
  fs.renameSync(next, file);
  return file;
}

export function registerMailComposeRoutes(app: Express, deps: ComposeDeps): void {
  // ── Подписи ───────────────────────────────────────────────────────────────
  app.get('/api/mail/signatures', async (req: Request, res: Response) => {
    try {
      const prisma = getPrisma();
      const me = (req as any).authUser;
      if (!me) return res.json({ signatures: [], images: [] });
      const [signatures, images] = await Promise.all([
        prisma.mailSignature.findMany({ where: { ownerId: me.id }, orderBy: { createdAt: 'asc' } }),
        prisma.mailSignatureImage.findMany({ where: { ownerId: me.id }, omit: { data: true }, orderBy: { createdAt: 'desc' } }),
      ]);
      res.json({
        signatures,
        images: images.map((i: any) => ({
          id: i.id, fileName: i.fileName, mimeType: i.mimeType, size: i.size, width: i.width,
          url: sigUrl(i),
        })),
      });
    } catch (err) { sendError(res, err); }
  });

  app.post('/api/mail/signatures', async (req: Request, res: Response) => {
    try {
      const prisma = getPrisma();
      const me = (req as any).authUser;
      if (!me) return res.status(401).json({ error: 'Требуется вход' });

      const isDefault = req.body?.isDefault === true;
      const accountId = str(req.body?.accountId, 60);
      // Подпись по умолчанию одна на ящик: две «главных» — это ошибка,
      // из которой потом непонятно, какая подставится
      if (isDefault) {
        await prisma.mailSignature.updateMany({
          where: { ownerId: me.id, accountId }, data: { isDefault: false },
        });
      }
      const sig = await prisma.mailSignature.create({
        data: {
          ownerId: me.id,
          accountId,
          name: str(req.body?.name, 80) || 'Подпись',
          html: bigStr(req.body?.html, 20000),
          isDefault,
        },
      });
      res.json({ signature: sig });
    } catch (err) { sendError(res, err); }
  });

  app.put('/api/mail/signatures/:id', async (req: Request, res: Response) => {
    try {
      const prisma = getPrisma();
      const me = (req as any).authUser;
      const sig = await prisma.mailSignature.findUnique({ where: { id: req.params.id } });
      if (!sig || !me || sig.ownerId !== me.id) return res.status(404).json({ error: 'Подпись не найдена' });

      const data: any = {};
      const b = req.body || {};
      if (b.name !== undefined) data.name = str(b.name, 80) || 'Подпись';
      if (b.html !== undefined) data.html = bigStr(b.html, 20000);
      if (b.accountId !== undefined) data.accountId = str(b.accountId, 60);
      if (b.isDefault !== undefined) {
        data.isDefault = b.isDefault === true;
        if (data.isDefault) {
          await prisma.mailSignature.updateMany({
            where: { ownerId: me.id, accountId: data.accountId ?? sig.accountId, id: { not: sig.id } },
            data: { isDefault: false },
          });
        }
      }
      const next = await prisma.mailSignature.update({ where: { id: sig.id }, data });
      res.json({ signature: next });
    } catch (err) { sendError(res, err); }
  });

  app.delete('/api/mail/signatures/:id', async (req: Request, res: Response) => {
    try {
      const prisma = getPrisma();
      const me = (req as any).authUser;
      const sig = await prisma.mailSignature.findUnique({ where: { id: req.params.id } });
      if (!sig || !me || sig.ownerId !== me.id) return res.status(404).json({ error: 'Подпись не найдена' });
      await prisma.mailSignature.delete({ where: { id: sig.id } });
      res.json({ ok: true });
    } catch (err) { sendError(res, err); }
  });

  /** Картинка для подписи: логотип организации, скан подписи. */
  app.post('/api/mail/signatures/image', async (req: Request, res: Response) => {
    try {
      const prisma = getPrisma();
      const me = (req as any).authUser;
      if (!me) return res.status(401).json({ error: 'Требуется вход' });

      const base64 = String(req.body?.data || '').replace(/^data:[^,]+,/, '');
      const buf = Buffer.from(base64, 'base64');
      if (!buf.length) return res.status(400).json({ error: 'Пустой файл' });
      // Логотип в письме — это килобайты, а не мегабайты: большая картинка
      // раздувает каждое отправленное письмо и часть служб её обрежет
      if (buf.length > 512 * 1024) {
        return res.status(400).json({ error: 'Картинка тяжелее 512 КБ. Для логотипа в письме это много — уменьшите её.' });
      }
      // Тип — по содержимому, а не по словам браузера и не по имени файла
      const mimeType = sniffImageType(buf);
      if (!mimeType) return res.status(400).json({ error: 'Такие картинки не подходят: нужен PNG, JPEG, GIF или WebP' });
      const ext = IMAGE_EXT[mimeType];

      const id = crypto.randomUUID();
      // Присланное имя — только подпись в списке картинок; на диске файл
      // называется <id>.<ext>, и раздача не может принять его за страницу
      const shownName = (str(req.body?.fileName, 80) || `logo${ext}`).replace(/[\\/:*?"<>|]/g, '_');
      const diskName = `${id}${ext}`;
      const dir = path.join(sigDir(deps.userDataPath), id);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, diskName), buf);

      const img = await prisma.mailSignatureImage.create({
        data: {
          id, ownerId: me.id, fileName: shownName, mimeType, size: buf.length, data: Uint8Array.from(buf),
          filePath: path.join(id, diskName),
          width: Math.max(0, Math.min(1200, Number(req.body?.width) || 0)),
        },
      });
      res.json({ image: { id: img.id, fileName: img.fileName, size: img.size, width: img.width, url: sigUrl(img) } });
    } catch (err) { sendError(res, err); }
  });

  app.delete('/api/mail/signatures/image/:id', async (req: Request, res: Response) => {
    try {
      const prisma = getPrisma();
      const me = (req as any).authUser;
      const img = await prisma.mailSignatureImage.findUnique({ where: { id: req.params.id }, omit: { data: true } });
      if (!img || !me || img.ownerId !== me.id) return res.status(404).json({ error: 'Картинка не найдена' });
      await prisma.mailSignatureImage.delete({ where: { id: img.id } });
      try { fs.rmSync(path.join(sigDir(deps.userDataPath), img.id), { recursive: true, force: true }); } catch (_) { /* уже удалена */ }
      res.json({ ok: true });
    } catch (err) { sendError(res, err); }
  });

  // ── Заготовка ответа ──────────────────────────────────────────────────────
  //
  // Кому, тема и цитата считаются на сервере: там лежат заголовки письма и
  // адрес самого ящика, без которого «ответить всем» отправит письмо и себе.
  app.get('/api/mail/compose/prepare', async (req: Request, res: Response) => {
    try {
      const prisma = getPrisma();
      const me = (req as any).authUser;
      const mode = str(req.query.mode as string, 20) || 'NEW';
      const accountId = str(req.query.accountId as string, 60);
      const access = await readableAccount(req, accountId);
      if (!access || !me) return res.status(404).json({ error: 'Ящик не найден' });

      // Подпись: своя для этого ящика, иначе общая своя
      const sigs = await prisma.mailSignature.findMany({ where: { ownerId: me.id } });
      const signature =
        sigs.find((s: any) => s.accountId === accountId && s.isDefault)
        || sigs.find((s: any) => !s.accountId && s.isDefault)
        || null;

      if (mode === 'NEW') {
        return res.json({ draft: { to: '', cc: '', subject: '', quote: '', mode }, signature });
      }

      const src = await prisma.mailMessage.findUnique({ where: { id: str(req.query.messageId as string, 60) } });
      if (!src || src.accountId !== accountId) return res.status(404).json({ error: 'Письмо не найдено' });

      const mine = String(access.acc.email || '').toLowerCase();
      const notMe = (a: string) => a && !a.toLowerCase().includes(mine);
      // Письмо написано нами же (открыли из «Отправленных»): «ответить» тогда
      // значит написать тому, кому оно было адресовано, а не самому себе
      const fromMe = Boolean(mine) && String(src.fromAddr || '').toLowerCase() === mine;

      let to = '';
      let cc = '';
      if (mode === 'REPLY') {
        to = fromMe
          ? splitAddrs(src.toAddrs).join(', ')
          : (src.fromAddr ? `${src.fromName ? `${src.fromName} <${src.fromAddr}>` : src.fromAddr}` : '');
      } else if (mode === 'REPLY_ALL') {
        if (fromMe) {
          to = splitAddrs(src.toAddrs).join(', ');
          cc = splitAddrs(src.ccAddrs).filter(notMe).join(', ');
        } else {
          to = src.fromAddr || '';
          // Себя из копии убираем: иначе каждый ответ приходит и себе самому
          cc = [...splitAddrs(src.toAddrs), ...splitAddrs(src.ccAddrs)].filter(notMe).join(', ');
        }
      }

      const subject = mode === 'FORWARD' ? forwardSubject(src.subject) : replySubject(src.subject);
      const when = new Date(src.sentAt).toLocaleString('ru-RU', { dateStyle: 'long', timeStyle: 'short' });
      // Имя и адрес отправителя пишет сам отправитель — это чужой текст, как
      // и тема. Без экранирования имя вида «<img onerror=…>» становилось
      // разметкой в окне ответа и выполнялось в программе
      const who = src.fromName
        ? `${escapeHtml(src.fromName)} &lt;${escapeHtml(src.fromAddr || '')}&gt;`
        : escapeHtml(src.fromAddr || '');
      const head = mode === 'FORWARD'
        ? `<p>---------- Пересланное письмо ----------<br>От: ${who}<br>Дата: ${when}<br>Тема: ${escapeHtml(src.subject)}</p>`
        : `<p>${when}, ${who} пишет:</p>`;
      // Текст исходного письма. Раньше в цитату шла только шапка, и получатель
      // пересланного письма видел «От/Дата/Тема» без самого письма (R2C-2).
      // Берём текст, а не разметку: чужой HTML в окне программы — дорожка для
      // скриптов, а текст экранируется целиком
      const body = await loadBody(src.id).catch(() => null);
      const plain = String(body?.text || '').trim() || htmlToText(String(body?.html || ''));
      const quote = `${head}${quoteText(plain)}`;

      // Пересылка несёт и вложения письма. Клиент получает только номер и
      // имя: какой файл приложить, сервер найдёт сам по номеру (C10)
      const attachments = mode === 'FORWARD'
        ? (await prisma.mailAttachment.findMany({ where: { messageId: src.id, inline: false } }))
            .map((a: any) => ({ id: a.id, fileName: a.fileName, size: a.size, mimeType: a.mimeType }))
        : [];

      res.json({
        draft: {
          to, cc, subject, quote, mode,
          inReplyToId: src.id,
          attachments,
        },
        signature,
      });
    } catch (err) { sendError(res, err); }
  });

  // ── Отправка ──────────────────────────────────────────────────────────────
  app.post('/api/mail/send', async (req: Request, res: Response) => {
    try {
      const prisma = getPrisma();
      const me = (req as any).authUser;
      if (!me) return res.status(401).json({ error: 'Требуется вход' });

      const accountId = str(req.body?.accountId, 60);
      const access = await readableAccount(req, accountId);
      if (!access) return res.status(404).json({ error: 'Ящик не найден' });

      const inReplyToId = str(req.body?.inReplyToId, 60);
      const found = inReplyToId
        ? await prisma.mailMessage.findUnique({ where: { id: inReplyToId } })
        : null;
      // Отвечать можно только на письмо этого же ящика. Чужое письмо
      // помечалось отвеченным, а его Message-ID уходил наружу в заголовках
      // (C8). Такое «ответ на» просто не учитываем: письмо уйдёт как новое, а
      // отказ подтверждал бы, что письмо с таким номером где-то есть
      const src = found && found.accountId === accountId ? found : null;

      // Вложения — по номерам вложений писем, а не по путям на диске (C10).
      // Раньше браузер присылал путь, и проверялся только каталог: к письму
      // ложилось любое вложение любого ящика. Теперь каждое вложение проходит
      // ту же проверку доступа, что и скачивание
      const attachmentIds: string[] = Array.isArray(req.body?.attachmentIds)
        ? [...new Set<string>(req.body.attachmentIds.slice(0, 20).map((x: any) => str(x, 60)).filter(Boolean))]
        : [];
      const files: Array<{ fileName: string; filePath: string; mimeType: string }> = [];
      for (const attId of attachmentIds) {
        const got = await readableAttachment(req, attId);
        if (!got) return res.status(404).json({ error: 'Вложение не найдено' });
        const disk = await attachmentOnDisk(deps.userDataPath, got.att, got.msg, got.acc);
        if (!disk.ok) return res.status(disk.status).json({ error: `«${got.att.fileName}»: ${disk.error}` });
        files.push({ fileName: got.att.fileName || 'файл', filePath: disk.file, mimeType: got.att.mimeType || '' });
      }

      const result = await sendMail(accountId, {
        to: bigStr(req.body?.to, 2000),
        cc: bigStr(req.body?.cc, 2000),
        bcc: bigStr(req.body?.bcc, 2000),
        subject: str(req.body?.subject, 300),
        html: bigStr(req.body?.html, 500000),
        files,
        replyTo: src ? { messageId: src.messageId, refs: src.refs, subject: src.subject } : null,
        // Подпись личная и в общем ящике: картинки ищем у того, кто пишет.
        // Без этого у общего ящика (владельца нет) логотипы не вкладывались, и
        // в письме оставался внутренний адрес /mail_sig/… (C9)
        senderId: me.id,
      }, (id) => signatureFile(deps.userDataPath, id));

      if (!result.ok) return res.status(400).json({ error: result.error });

      // Ответ помечаем и у себя: в списке сразу видно, что письмо отвечено
      if (src) {
        await prisma.mailMessage.update({ where: { id: src.id }, data: { answered: true } }).catch(() => null);

        // Общий ящик: девять остальных должны видеть, кто ответил — иначе
        // на письмо ответят дважды или не ответят вовсе
        if (access.shared && src.threadKey) {
          const state = await prisma.mailThreadState.findFirst({
            where: { accountId, threadKey: src.threadKey },
          });
          const data = {
            repliedById: me.id, repliedByName: me.name || me.symbol || '',
            repliedAt: new Date(), status: 'ANSWERED',
          };
          if (state) await prisma.mailThreadState.update({ where: { id: state.id }, data });
          else await prisma.mailThreadState.create({ data: { accountId, threadKey: src.threadKey, ...data } });
          await addActivity(accountId, src.threadKey, me, 'REPLIED', str(req.body?.subject, 200));
        }
      }

      res.json({
        ok: true,
        messageId: result.messageId,
        appended: result.appended,
        // Письмо ушло, но копия в «Отправленные» не легла — это стоит сказать
        warning: result.rejected.length
          ? `Письмо отправлено, но сервер не принял адреса: ${result.rejected.join(', ')}.`
          : (result.appended ? '' : 'Письмо отправлено, но копия в «Отправленные» не сохранилась.'),
      });
    } catch (err) { sendError(res, err); }
  });
}

/** Каталоги, откуда можно брать вложения исходящего письма */
export function attachable(userDataPath: string, file: string): boolean {
  return ['mail_files', 'mail_out'].some((d) => insideDir(path.join(userDataPath, d), file));
}

/** Лежит ли существующий файл внутри каталога (по настоящему пути, без обходов через ../ и ссылки). */
export function insideDir(dir: string, file: string): boolean {
  try {
    const base = fs.realpathSync(dir);
    const real = fs.realpathSync(file);
    return real.startsWith(base + path.sep) && fs.statSync(real).isFile();
  } catch (_) {
    return false;
  }
}

/** Предел цитаты: длинную переписку целиком в ответ не кладём. */
export const QUOTE_LIMIT = 100_000;

/**
 * Текст исходного письма — в цитату. Экранируется целиком, переводы строк
 * становятся <br>: в цитату не попадает ни одного чужого тега.
 */
export function quoteText(text: string): string {
  const t = String(text || '').replace(/\r\n?/g, '\n').trim();
  if (!t) return '';
  const cut = t.length > QUOTE_LIMIT ? `${t.slice(0, QUOTE_LIMIT)}\n…` : t;
  return `<p>${escapeHtml(cut).replace(/\n/g, '<br>')}</p>`;
}

export function escapeHtml(s: string): string {
  return String(s || '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
