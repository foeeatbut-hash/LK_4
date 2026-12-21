import fs from 'fs';
import type { Request } from 'express';
import { getPrisma } from '../context.js';
import { readableAccount } from './access.js';
import * as imap from './imap.js';
import { credsOf } from './sync.js';
import { attachmentFile } from './attachFile.js';

/**
 * Вложения писем: доступ, скачивание на диск, что видит клиент.
 *
 * Одно место для трёх маршрутов — скачать вложение, положить его в Проводник
 * и переслать с письмом. Раньше у каждого был свой путь, и пересылка вовсе
 * брала с клиента путь к файлу на сервере (C10).
 */

/** Больше этого вложение в программу не скачиваем: его открывают в почте (C15). */
export const MAIL_ATTACHMENT_LIMIT = 200 * 1024 * 1024;

/** Вложение, его письмо и ящик — только если ящик доступен на чтение. */
export async function readableAttachment(req: Request, id: string) {
  const prisma = getPrisma();
  const att = await prisma.mailAttachment.findUnique({ where: { id: String(id || '') } });
  if (!att) return null;
  const msg = await prisma.mailMessage.findUnique({ where: { id: att.messageId } });
  if (!msg) return null;
  const access = await readableAccount(req, msg.accountId);
  if (!access) return null;
  return { att, msg, acc: access.acc };
}

/** ok — файл на диске (file, size); иначе — код ответа и текст отказа. */
export interface AttachmentFileResult { ok: boolean; file?: string; size?: number; status?: number; error?: string }

/**
 * Файл вложения на диске: уже скачанный или скачанный сейчас потоком.
 * Путь проверяется по записи, а не по тому, что прислал клиент.
 */
export async function attachmentOnDisk(
  userDataPath: string, att: any, msg: any, acc: any, limit = MAIL_ATTACHMENT_LIMIT,
): Promise<AttachmentFileResult> {
  const prisma = getPrisma();
  if (att.filePath && await fs.promises.access(att.filePath).then(() => true, () => false)) {
    return { ok: true, file: att.filePath, size: Number(att.size || 0) };
  }
  if (Number(att.size || 0) > limit) return tooLarge(limit);
  const folder = await prisma.mailFolder.findUnique({ where: { id: msg.folderId } });
  if (!folder) return { ok: false, status: 404, error: 'Папка письма не найдена' };

  const full = attachmentFile(userDataPath, acc.id, msg.id, att.id, att.fileName);
  let size: number | null;
  try {
    size = await imap.downloadAttachment(credsOf(acc), folder.path, msg.uid, att.partId, full, limit);
  } catch (err) {
    if (err instanceof imap.AttachmentTooLarge) return tooLarge(limit);
    throw err;
  }
  if (size === null) return { ok: false, status: 502, error: 'Не удалось получить вложение с почтового сервера' };
  await prisma.mailAttachment.update({ where: { id: att.id }, data: { filePath: full, size } });
  return { ok: true, file: full, size };
}

const tooLarge = (limit: number): AttachmentFileResult => ({
  ok: false, status: 413,
  error: `Вложение больше ${Math.round(limit / 1024 / 1024)} МБ — откройте его в самой почте.`,
});

/**
 * Что отдаём клиенту о вложении. Путь на диске сервера наружу не уходит: он
 * раскрывал каталог данных, а пересылка принимала его обратно как пропуск к
 * файлу (C10).
 */
export function publicAttachment(att: any) {
  const { filePath: _hidden, ...rest } = att || {};
  return rest;
}
