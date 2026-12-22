// Файлы переписки для сотрудников ВЕЗА: общие правила для карточки заявки и списка сообщений.
import type { ServerResponse } from 'node:http';
import { getDb } from '../../src/api/mockDb';
import type { ChatThread } from '../../src/types/hvac';
import { sendStaffJson } from './events';

export type RawChatAttachment = {
  id?: string;
  fileId?: string;
  refId?: string;
  type?: string;
  name?: string;
  label?: string;
  mime?: string;
  size?: number;
  storageKind?: 'file' | 'external_link';
  externalUrl?: string;
  externalProvider?: string;
  declaredSizeLabel?: string;
  accessNote?: string;
  linkStatus?: string;
};
export type RawChatFile = {
  name?: string;
  mime?: string;
  size?: number;
  dataBase64?: string;
  base64?: string;
  dataUrl?: string;
};
export type RawChatMsg = {
  deletedAt?: string;
  timestamp?: string;
  createdAt?: string;
  senderName?: string;
  authorName?: string;
  attachment?: RawChatAttachment;
  attachments?: RawChatAttachment[];
};
export const extractAttachments = (msg: RawChatMsg): RawChatAttachment[] =>
  Array.isArray(msg.attachments) ? msg.attachments : msg.attachment ? [msg.attachment] : [];
export const attachmentFileId = (a: RawChatAttachment): string | undefined => a.refId || a.fileId || a.id;
export const isExternalLinkAttachment = (a: RawChatAttachment): boolean =>
  a.type === 'external_link' || a.storageKind === 'external_link' || Boolean(a.externalUrl);

/** Отдаёт файл, если он приложен к сообщению одной из переданных тем. */
export function sendChatFile(res: ServerResponse, threads: ChatThread[], fileId: string): void {
  const db = getDb();
  let ownsFile = false;
  let matchedAtt: RawChatAttachment | undefined;
  let fallbackName = fileId;
  let fallbackMime = 'application/octet-stream';
  for (const th of threads) {
    for (const rawMsg of th.messages ?? []) {
      const msg = rawMsg as unknown as RawChatMsg;
      if (msg.deletedAt) continue;
      const atts = extractAttachments(msg);
      const hit = atts.find((a) => attachmentFileId(a) === fileId);
      if (hit) {
        ownsFile = true;
        matchedAtt = hit;
        if (hit.label || hit.name) fallbackName = hit.label || hit.name!;
        if (hit.mime) fallbackMime = hit.mime;
        break;
      }
    }
    if (ownsFile) break;
  }
  if (!ownsFile) {
    sendStaffJson(res, 404, { ok: false, code: 'NOT_FOUND', message: 'Файл не найден.' });
    return;
  }
  if (matchedAtt && isExternalLinkAttachment(matchedAtt)) {
    sendStaffJson(res, 422, {
      ok: false,
      code: 'EXTERNAL_LINK',
      message: 'Вложение является внешней облачной ссылкой и недоступно для бинарного скачивания.',
      externalUrl: matchedAtt.externalUrl,
    });
    return;
  }
  const chatFiles = (db as unknown as { chatFiles?: Record<string, RawChatFile> }).chatFiles ?? {};
  const stored = chatFiles[fileId];
  if (!stored) {
    sendStaffJson(res, 404, { ok: false, code: 'NOT_FOUND', message: 'Файл не найден.' });
    return;
  }
  const raw = stored.dataBase64 || stored.base64 || (stored.dataUrl ? stored.dataUrl.replace(/^data:[^;]+;base64,/, '') : '');
  if (!raw) {
    sendStaffJson(res, 404, { ok: false, code: 'NOT_FOUND', message: 'Содержимое файла отсутствует.' });
    return;
  }
  const buf = Buffer.from(raw, 'base64');
  // В заголовке допустима только латиница: русское имя передаёт filename*, иначе Node обрывает ответ
  const safeName = (stored.name || fallbackName).replace(/[^\x20-\x7e]|["\\/]/g, '_');
  const encodedName = encodeURIComponent(stored.name || fallbackName);
  const rawMime = stored.mime || fallbackMime;
  const mime = typeof rawMime === 'string' && /^[\w.+-]+\/[\w.+-]+$/.test(rawMime) ? rawMime : 'application/octet-stream';
  res.writeHead(200, {
    'Content-Type': mime,
    'Content-Length': String(buf.length),
    'Content-Disposition': `attachment; filename="${safeName}"; filename*=UTF-8''${encodedName}`,
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "sandbox; default-src 'none'",
    'Cache-Control': 'no-store',
  });
  res.end(buf);
}
