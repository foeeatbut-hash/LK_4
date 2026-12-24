/**
 * Содержимое файла кусками — вместо одной строки в записи файла.
 *
 * Почему это вообще понадобилось. Файл лежал строкой base64 в колонке
 * `FileNode.content`, а строка целиком едет в базу одним пакетом. У MariaDB
 * размер пакета ограничен (`@@max_allowed_packet`), и при скромной настройке
 * предел на файл получался около пяти мегабайт — не потому, что так решили, а
 * потому, что больше просто не проходило. Хуже того: MariaDB на слишком
 * большой пакет не отвечает ошибкой, а разрывает соединение, и программа
 * видит «connection closed», по которому причину не угадать.
 *
 * Тем же способом уже ездит файл обновления (server/updates.ts): куски по
 * размеру, спрошенному у самой базы. Здесь то же самое для файлов Проводника,
 * и предела на размер больше нет — остаются место на диске базы и время
 * передачи, о чём человеку говорится честно.
 *
 * Старые файлы не переписываются: у записи с `content` он и читается. Кусков
 * нет — значит файл старый, и это не поломка.
 */
import type { Express, Request, Response } from 'express';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { getPrisma, sendError } from '../context.js';
import { shareOf } from '../fileSharing.js';
import { FILE_NOT_FOUND, canReadFile, canWriteFile } from '../fileAccess.js';
import { isIssuedOfficeFile, immutableOfficeFileError } from '../officeRevisions.js';
import { ensureVersionTable, keepBefore, trimVersions } from '../fileVersions.js';

/** Самый большой файл, который принимают куски: от него считается предел номера куска */
const MAX_FILE_BYTES = 4 * 1024 * 1024 * 1024;
/** Сколько кусков держим в памяти за раз при чтении потоком и подсчёте размера */
const PAGE = 4;
/** Строгий base64: Buffer.from молча принимает мусор и отдаёт «короче, чем прислали» */
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

export interface FileChunkDeps {
  /** Размер куска под предел пакета этой базы */
  chunkBytes: () => Promise<number>;
  /**
   * Можно ли писать в этот файл. Возвращает текст отказа или пустую строку.
   * Право на общий диск считается там же, где для остальных действий с файлами
   */
  mayWrite: (req: Request, fileId: string) => Promise<string>;
}

/** Куски одного файла по порядку. Пусто — файл старый или ещё не дописан */
async function chunksOf(fileId: string): Promise<Buffer[]> {
  const rows = await getPrisma().fileChunk.findMany({
    where: { fileId },
    orderBy: { idx: 'asc' },
    select: { data: true },
  });
  return rows.map((r: any) => Buffer.from(r.data));
}

/**
 * Содержимое прежнего вида — строкой в записи. Списки и поиск по пути берут
 * запись без него (server/explorerCore.ts, LIGHT): `undefined` значит «не
 * читали», а не «пусто», и тогда спрашиваем базу. Иначе старый файл скачался
 * бы пустым.
 */
async function oldContent(file: any): Promise<string> {
  if (file.content !== undefined) return String(file.content || '');
  const row = await getPrisma().fileNode.findUnique({ where: { id: file.id }, select: { content: true } });
  return String(row?.content || '');
}

/**
 * Байты файла: из кусков, а если их нет — из строки прежнего вида.
 * Экспортируется: тем же способом файл читают выгрузка и резервная копия.
 */
export async function fileBytes(file: any): Promise<Buffer> {
  const parts = await chunksOf(file.id);
  if (parts.length) return Buffer.concat(parts);
  const raw = await oldContent(file);
  if (!raw) return Buffer.alloc(0);
  const b64 = raw.includes(',') ? raw.slice(raw.indexOf(',') + 1) : raw;
  return Buffer.from(b64, 'base64');
}

/**
 * Содержимое файла кусками по порядку — для скачивания, архива и потоковой
 * отдачи. Память не растёт с размером файла: за раз держим PAGE кусков.
 * Файл прежних версий лежит строкой в записи и отдаётся одним куском.
 */
export async function* fileParts(file: any): AsyncGenerator<Buffer> {
  const prisma = getPrisma();
  let last = -1;
  let sent = 0;
  for (;;) {
    const page = await prisma.fileChunk.findMany({
      where: { fileId: file.id, idx: { gt: last } }, orderBy: { idx: 'asc' }, take: PAGE, select: { idx: true, data: true },
    });
    if (!page.length) break;
    for (const p of page) { sent++; last = p.idx; yield Buffer.from(p.data); }
  }
  if (sent) return;
  const raw = await oldContent(file);
  if (!raw) return;
  const b64 = raw.includes(',') ? raw.slice(raw.indexOf(',') + 1) : raw;
  yield Buffer.from(b64, 'base64');
}

/** Записать порцию в ответ и дождаться буфера сокета; клиент мог уйти — тогда ждать 'drain' бессмысленно */
export async function writeBuffer(res: Response, part: Buffer): Promise<void> {
  if (res.destroyed) return;
  if (!res.write(part)) {
    const gone = new AbortController();
    await Promise.race([once(res, 'drain', { signal: gone.signal }), once(res, 'close', { signal: gone.signal })]).catch(() => {}).finally(() => gone.abort());
  }
}

/** Записать файл в ответ с учётом буфера сокета; закрывает ответ не он, а вызывающий */
export async function writeFileTo(res: Response, file: any): Promise<void> {
  for await (const part of fileParts(file)) {
    if (res.destroyed) return;
    await writeBuffer(res, part);
  }
}

/**
 * Черновик перезаписи файла кусками (S6, C23): скрытая запись FileNode
 * (type=CHAT_FILE — её не показывает ни один список и не читает выгрузка;
 * брошенную стирает уборка сирот через сутки). Номер — от сотрудника и файла:
 * повтор куска после обрыва попадает в тот же черновик, а два сотрудника не
 * мешают друг другу.
 */
const REWRITE = 'FILE_REWRITE';
export const rewriteDraftId = (userId: string, fileId: string) =>
  `rw-${createHash('sha256').update(`${userId}|${fileId}`).digest('hex').slice(0, 32)}`;

async function ensureRewriteDraft(prisma: any, userId: string, fileId: string, name: string): Promise<string> {
  const id = rewriteDraftId(userId, fileId);
  const found = await prisma.fileNode.findUnique({ where: { id }, select: { id: true, type: true, department: true, createdById: true } });
  if (found) {
    if (found.type !== 'CHAT_FILE' || found.department !== REWRITE || found.createdById !== userId) throw Object.assign(new Error(FILE_NOT_FOUND), { status: 404 });
    return id;
  }
  try {
    await prisma.fileNode.create({ data: { id, name, type: 'CHAT_FILE', department: REWRITE, filePath: `/file-rewrite/${userId}/${fileId}`, size: 0, createdById: userId, content: null } });
  } catch (err) {
    // Два куска пришли одновременно и оба создавали черновик: второй берёт уже созданный
    const again = await prisma.fileNode.findUnique({ where: { id }, select: { id: true } });
    if (!again) throw err;
  }
  return id;
}

export function registerFileChunkRoutes(app: Express, deps: FileChunkDeps): void {
  // Сколько байт слать за раз — спрашивает окно перед отправкой
  app.get('/api/files/chunk-size', async (_req: Request, res: Response) => {
    try {
      res.json({ chunkBytes: await deps.chunkBytes() });
    } catch (err: any) { sendError(res, err); }
  });

  /**
   * Кусок содержимого. Перезапись, а не добавление: повторная отправка того же
   * номера после обрыва не должна плодить дубли — иначе файл, собранный
   * обратно, окажется длиннее себя, и заметит это не программа, а человек,
   * открывший испорченную книгу.
   *
   * Куски идут НЕ в живой файл, а в его черновик (S6, C23): скрытую запись
   * этого сотрудника для этого файла (rewriteDraftId). Раньше первый же кусок
   * заменял начало живого файла: до `done` файл был смесью нового и старого,
   * обрыв связи портил его навсегда, а прежнее содержимое не попадало в версии.
   * Теперь живой файл меняется одним действием в `done`, а прежнее содержимое
   * ложится в версии (FileVersion), как у загрузки Проводника.
   */
  app.post('/api/files/:id/chunk', async (req: Request, res: Response) => {
    const prisma = getPrisma();
    try {
      const fileId = String(req.params.id);
      const user = (req as any).authUser;
      // Чужого личного файла для вошедшего нет: писать в него куски по номеру
      // значило подменить содержимое чужого документа
      if (!(await canWriteFile(prisma, user, fileId))) return res.status(404).json({ error: FILE_NOT_FOUND });
      if (await shareOf(prisma, fileId)) return res.status(409).json({ error: 'Общий файл сохраняется через редактор со сверкой версии' });
      const denied = await deps.mayWrite(req, fileId);
      if (denied) return res.status(403).json({ error: denied });

      const idx = Number(req.body?.idx);
      const data = String(req.body?.data || '');
      // Верхняя граница: большой номер оставлял бы в файле дыру, а за 2^31
      // Prisma отвечала бы ошибкой вместо понятного отказа
      const maxIdx = Math.ceil(MAX_FILE_BYTES / Math.max(1, await deps.chunkBytes()));
      if (!Number.isInteger(idx) || idx < 0 || idx >= maxIdx) return res.status(400).json({ error: 'Неверный номер куска' });
      if (!data) return res.status(400).json({ error: 'Пустой кусок' });
      if (data.length % 4 !== 0 || !BASE64.test(data)) return res.status(400).json({ error: 'Кусок передан в неверной кодировке' });
      const bytes = Buffer.from(data, 'base64');
      // Контрольная сумма куска (окна присылают её, прежние — нет): сверяем с тем,
      // что реально дошло, иначе порча при передаче обнаружилась бы при открытии книги
      const want = String(req.headers['x-chunk-sha256'] || '').trim().toLowerCase();
      if (want && want !== createHash('sha256').update(bytes).digest('hex')) {
        return res.status(422).json({ error: 'Кусок дошёл повреждённым: контрольная сумма не совпала, отправьте его ещё раз' });
      }
      // Выпущенный документ не принимает и черновик: человек узнаёт об отказе сразу, а не после всей загрузки
      if (await isIssuedOfficeFile(prisma, fileId)) throw immutableOfficeFileError();
      const file = await prisma.fileNode.findUnique({ where: { id: fileId }, select: { id: true, name: true, deletedAt: true } });
      if (!file || file.deletedAt) return res.status(404).json({ error: FILE_NOT_FOUND });
      const draftId = await ensureRewriteDraft(prisma, String(user?.id || ''), fileId, String(file.name || 'file'));
      await prisma.fileChunk.upsert({ where: { fileId_idx: { fileId: draftId, idx } }, create: { fileId: draftId, idx, data: bytes }, update: { data: bytes } });
      res.json({ ok: true, idx, bytes: bytes.length });
    } catch (err: any) { sendError(res, err); }
  });

  /**
   * Файл дописан: содержимое черновика становится содержимым файла одним
   * действием, прежнее — в версии. Размер проставляется и прежняя строка
   * содержимого убирается.
   *
   * Размер берём НЕ из тела запроса, а считаем по кускам: иначе в записи
   * оказался бы размер, который прислало окно, а в базе — то, что доехало.
   * Расхождение тихое и вылезает через месяц, при выгрузке.
   */
  app.post('/api/files/:id/done', async (req: Request, res: Response) => {
    const prisma = getPrisma();
    try {
      const fileId = String(req.params.id);
      const user = (req as any).authUser;
      const userId = String(user?.id || '');
      if (!(await canWriteFile(prisma, user, fileId))) return res.status(404).json({ error: FILE_NOT_FOUND });
      if (await shareOf(prisma, fileId)) return res.status(409).json({ error: 'Общий файл сохраняется через редактор со сверкой версии' });
      const denied = await deps.mayWrite(req, fileId);
      if (denied) return res.status(403).json({ error: denied });

      const count = Number(req.body?.count);
      const countGiven = Number.isInteger(count) && count >= 0;
      const draftId = rewriteDraftId(userId, fileId);
      const draft = await prisma.fileNode.findUnique({ where: { id: draftId }, select: { id: true, type: true, department: true, createdById: true } });
      const hasDraft = !!draft && draft.type === 'CHAT_FILE' && draft.department === REWRITE && draft.createdById === userId;
      // Ни одного куска не пришло и окно не назвало число: менять нечего (прежние окна так закрывали пустую запись)
      if (!hasDraft && !countGiven) {
        const current = await prisma.fileNode.findUnique({ where: { id: fileId } });
        if (!current) return res.status(404).json({ error: FILE_NOT_FOUND });
        return res.json({ file: current, size: Number(current.size) || 0, chunks: 0 });
      }
      if (!hasDraft && count > 0) {
        return res.status(409).json({ error: `Файл загружен не полностью: не хватает кусков (получено 0 из ${count}). Отправьте файл ещё раз` });
      }
      // Прежнее содержимое — в версии внутри транзакции: строка захвачена по updatedAt,
      // поэтому в версию ложится именно то, что заменяем
      const before = await prisma.fileNode.findUnique({ where: { id: fileId } });
      if (!before) return res.status(404).json({ error: FILE_NOT_FOUND });
      const why = await ensureVersionTable();
      const had = !why && Number(before.size) > 0;

      const result = await prisma.$transaction(async (tx: any) => {
        const claim = await tx.fileNode.updateMany({ where: { id: fileId, updatedAt: before.updatedAt, deletedAt: null }, data: { updatedAt: new Date(Math.max(Date.now(), new Date(before.updatedAt).getTime() + 1)) } });
        if (!claim.count) throw Object.assign(new Error('Файл изменился во время записи'), { status: 409 });
        // Выпуск захватывает эту же строку: содержимое не может попасть в замороженный файл
        if (await isIssuedOfficeFile(tx, fileId)) throw immutableOfficeFileError();
        let size = 0; let chunks = 0;
        if (hasDraft) {
          // Хвост от прежней, более длинной попытки — прочь: число кусков называет окно
          if (countGiven) await tx.fileChunk.deleteMany({ where: { fileId: draftId, idx: { gte: count } } });
          // Куски обязаны идти подряд 0..N-1 и, если окно назвало число, их ровно
          // столько. Иначе файл с дырой склеился бы «успешно» и не открылся
          const present = await tx.fileChunk.findMany({ where: { fileId: draftId }, select: { idx: true }, orderBy: { idx: 'asc' } });
          const expected = countGiven ? count : present.length;
          if (present.length !== expected || present.some((r: any, i: number) => r.idx !== i)) {
            throw Object.assign(new Error(`Файл загружен не полностью: не хватает кусков (получено ${present.length}${countGiven ? ` из ${expected}` : ''}). Отправьте файл ещё раз`), { status: 409 });
          }
          // Размер считаем по кускам, но пачками: все куски разом в памяти и в
          // одной транзакции на сотнях мегабайт её и закрывали
          for (let from = 0; from < present.length; from += PAGE) {
            const rows = await tx.fileChunk.findMany({ where: { fileId: draftId, idx: { gte: from, lt: from + PAGE } }, select: { data: true } });
            for (const r of rows) size += Buffer.from(r.data).length;
          }
          chunks = present.length;
        }
        if (had) await keepBefore(tx, { fileId, size: Number(before.size), userId: userId || null });
        await tx.fileChunk.deleteMany({ where: { fileId } });
        // Куски переезжают на файл строками, без копирования содержимого
        if (hasDraft) {
          await tx.fileChunk.updateMany({ where: { fileId: draftId }, data: { fileId } });
          await tx.fileNode.deleteMany({ where: { id: draftId, type: 'CHAT_FILE', department: REWRITE } });
        }
        const savedFile = await tx.fileNode.update({
          where: { id: fileId },
          data: { size, content: null, ...(userId ? { updatedById: userId } : {}) },
        });
        return { file: savedFile, size, chunks };
      }, { timeout: 120_000, maxWait: 10_000 });
      if (had) await trimVersions(prisma, fileId);
      res.json(result);
    } catch (err: any) { sendError(res, err); }
  });

  /**
   * Байты файла — потоком, а не в конверте JSON.
   *
   * Прежний путь отдавал содержимое строкой внутри объекта: сервер собирал
   * весь файл в памяти, окно его разбирало и декодировало. На сорока
   * мегабайтах это заметно, на четырёхстах — невозможно. Куски уходят по
   * одному, и память не растёт с размером файла.
   */
  app.get('/api/files/:id/raw', async (req: Request, res: Response) => {
    const prisma = getPrisma();
    try {
      const file = await prisma.fileNode.findUnique({ where: { id: String(req.params.id) } });
      // Вложение чата — только через /chat_files, участникам переписки. Чужое
      // личное и файл закрытого проекта — то же «не найден»: потоком отдавались
      // байты любого файла по номеру, минуя правило списка Проводника
      if (!file || file.type === 'CHAT_FILE' || !(await canReadFile(prisma, (req as any).authUser, file))) {
        return res.status(404).json({ error: FILE_NOT_FOUND });
      }

      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(file.name || 'file')}`);

      // Куски читаем пачками по номеру и пишем с учётом буфера сокета: память
      // не растёт с размером файла. Длину заранее не называем: размер в записи
      // мог устареть, пока файл дописывают, а неверная длина хуже её отсутствия
      await writeFileTo(res, file);
      res.end();
    } catch (err: any) { sendError(res, err); }
  });
}
