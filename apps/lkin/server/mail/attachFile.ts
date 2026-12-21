import path from 'path';

/**
 * Где на диске лежит скачанное вложение письма.
 *
 * В имя файла входит id вложения. Раньше файл назывался просто по имени
 * вложения, и два вложения одного письма с одинаковым именем («image.png» у
 * двух картинок в подписи, «Скан.pdf» дважды) писались в один файл: второе
 * затирало первое, и обе строки вложений скачивали одно и то же.
 */
export function attachmentFile(
  base: string, accountId: string, messageId: string, attachmentId: string, fileName: string,
): string {
  const safe = String(fileName || 'файл').replace(/[\\/:*?"<>|]/g, '_') || 'файл';
  return path.join(base, 'mail_files', accountId, messageId, `${attachmentId}_${safe}`);
}

/**
 * Удалить письма вместе с их вложениями — строками и файлами на диске (C16).
 *
 * Синхронизация убирает письма, когда папка пропала с сервера или сменился
 * uidValidity. Раньше уходили только письма: строки вложений оставались без
 * письма, а скачанные файлы — в mail_files навсегда. Пачками, чтобы большая
 * папка не держала в памяти все id разом.
 */
export async function dropMessages(prisma: any, where: Record<string, unknown>): Promise<number> {
  let removed = 0;
  for (;;) {
    const batch: Array<{ id: string }> = await prisma.mailMessage.findMany({ where, select: { id: true }, take: 500 });
    if (!batch.length) break;
    const ids = batch.map((m) => m.id);
    const files: Array<{ filePath: string | null }> = await prisma.mailAttachment.findMany({
      where: { messageId: { in: ids } }, select: { filePath: true },
    });
    await prisma.mailAttachment.deleteMany({ where: { messageId: { in: ids } } });
    await prisma.mailMessage.deleteMany({ where: { id: { in: ids } } });
    removed += ids.length;
    await removeFiles(files.map((f) => f.filePath || ''));
  }
  return removed;
}

/** Убрать файлы вложений и опустевшие папки писем. Сбой диска письма не возвращает. */
export async function removeFiles(paths: string[]): Promise<void> {
  const fsp = (await import('node:fs')).promises;
  const dirs = new Set<string>();
  for (const p of paths) {
    if (!p) continue;
    await fsp.rm(p, { force: true }).catch(() => null);
    dirs.add(path.dirname(p));
  }
  for (const d of dirs) await fsp.rmdir(d).catch(() => null); // только пустая
}
