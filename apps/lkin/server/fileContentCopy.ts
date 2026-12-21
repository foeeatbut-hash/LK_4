/**
 * Содержимое файла — в другой файл: кусками, как оно и лежит.
 *
 * Копия через /api/files/copy переносила только строку FileNode, а содержимое
 * новых файлов лежит в FileChunk: копия получала прежний размер и ни одного
 * куска и открывалась пустой (S3). Здесь куски переписываются пачками, память
 * не растёт с размером файла. Файл прежнего вида (содержимое строкой в
 * `content`) копируется вместе со строкой — этим занимается вызывающий.
 */

/** Сколько кусков читаем за раз */
const PAGE = 4;

/** Переписать куски `fromId` в `toId`. Возвращает число байт */
export async function copyFileContent(db: any, fromId: string, toId: string): Promise<number> {
  let last = -1;
  let bytes = 0;
  for (;;) {
    const page = await db.fileChunk.findMany({
      where: { fileId: fromId, idx: { gt: last } }, orderBy: { idx: 'asc' }, take: PAGE, select: { idx: true, data: true },
    });
    if (!page.length) break;
    for (const part of page) {
      await db.fileChunk.create({ data: { fileId: toId, idx: part.idx, data: part.data } });
      bytes += Buffer.from(part.data).length;
      last = part.idx;
    }
  }
  return bytes;
}
