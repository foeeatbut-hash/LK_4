/**
 * Загрузка файлов в Проводник частями с докачкой.
 *
 * Основа — та же, что у вложений чата (server/routes/chatUploads.ts) и файлов
 * Проводника (fileChunks.ts): кусок = строка FileChunk, проверка контрольной
 * суммы куска, сверка числа кусков и суммы байт на `done`. Своего здесь —
 * только то, чего у них нет: назначение (папка Проводника по пути, с правами
 * Проводника), ключ докачки и решение при совпадении имени.
 *
 * Порядок: start → chunk × N → done. До `done` загрузка — скрытая запись
 * FileNode (type=CHAT_FILE, department=EXPLORER_UPLOAD: этот тип нигде не
 * показывается и не читается как файл; недогруженное стирает та же уборка
 * сирот, что у чата, через сутки). Докачка: `start` с теми же путём, именем,
 * размером и временем изменения возвращает прежнюю загрузку и список уже
 * принятых кусков — после обрыва связи и после перезагрузки страницы
 * клиент отправляет только недостающее.
 *
 * Конфликт имён решает человек: «заменить» кладёт прежнее содержимое в версии
 * (FileVersion), «оставить оба» подбирает свободное имя «имя (2).ext»,
 * «пропустить» ничего не создаёт.
 */
import type { Express, Request, Response } from 'express';
import { createHash } from 'node:crypto';
import { getPrisma } from '../context.js';
import { canWriteFile } from '../fileAccess.js';
import { fileBytes } from './fileChunks.js';
import { ensureOfficeRevisionTable, immutableOfficeFileError, isIssuedOfficeFile } from '../officeRevisions.js';
import { ensureVersionTable, MAX_VERSION_BYTES, saveVersionBefore, trimVersions } from '../fileVersions.js';
import { getUploadLimit } from '../projectFolders.js';
import {
  Refusal, announceChanges, asContainer, buildCtx, changed, childFiles, cleanName, freeName, join, mayWriteNode, nameTaken, resolve,
  type Ctx, type ExplorerRpcDeps,
} from './explorerRpc.js';

const UPLOADING = 'EXPLORER_UPLOAD';
const PAGE = 4;
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;
/** Открытых загрузок у одного человека: перетащили папку на тысячу файлов — идут по очереди, а не все сразу */
const OPEN_MAX = 200;
/** Брошенная загрузка старше этого срока стирается при следующем начале */
const STALE_MS = 24 * 60 * 60 * 1000;

interface Meta { key: string; rootId: string; path: string; name: string; mode: 'new' | 'replace'; replaceId?: string; piece: number; lastModified: number }

const STATUS: Record<string, number> = { ENOENT: 404, EACCES: 403, EEXIST: 409, EINVAL: 400, E2BIG: 413, CONFLICT: 409, EOUTSIDE: 400 };
const metaOf = (node: any): Meta | null => { try { return JSON.parse(node.origin); } catch { return null; } };

function fail(res: Response, err: any) {
  if (err instanceof Refusal) return res.status(STATUS[err.code] || 400).json({ error: err.message, code: err.code });
  console.warn('[explorer/upload]', err?.message);
  return res.status(500).json({ error: 'Не удалось выполнить загрузку на сервере. Повторите позже.', code: 'EIO' });
}

export function registerExplorerUploadRoutes(app: Express, deps: ExplorerRpcDeps): void {
  const me = (req: Request): any => (req as any).authUser;

  /** Своя незавершённая загрузка; чужие номера не подтверждаем */
  async function own(req: Request, id: string): Promise<{ node: any; meta: Meta }> {
    const prisma = getPrisma();
    const node = await prisma.fileNode.findUnique({ where: { id } });
    const meta = node ? metaOf(node) : null;
    if (!node || node.type !== 'CHAT_FILE' || node.department !== UPLOADING || node.createdById !== String(me(req)?.id) || !meta) {
      throw new Refusal('ENOENT', 'Загрузка не найдена или уже завершена: начните заново');
    }
    return { node, meta };
  }

  async function haveOf(fileId: string): Promise<number[]> {
    const rows = await getPrisma().fileChunk.findMany({ where: { fileId }, select: { idx: true }, orderBy: { idx: 'asc' } });
    return rows.map((r: any) => r.idx);
  }

  async function drop(id: string) {
    const prisma = getPrisma();
    await prisma.fileChunk.deleteMany({ where: { fileId: id } });
    await prisma.fileNode.deleteMany({ where: { id, type: 'CHAT_FILE', department: UPLOADING } });
  }

  app.post('/api/explorer/upload/start', async (req: Request, res: Response) => {
    const user = me(req);
    if (!user?.id) return res.status(401).json({ error: 'Требуется вход в систему' });
    try {
      const prisma = getPrisma();
      const b = req.body || {};
      const size = Number(b.size);
      const lastModified = Number(b.lastModified) || 0;
      const conflict = ['ask', 'replace', 'keep', 'skip'].includes(b.conflict) ? b.conflict : 'ask';
      if (!Number.isInteger(size) || size < 0) throw new Refusal('EINVAL', 'Размер файла не указан');
      const name = cleanName(b.name);
      const rootId = String(b.rootId || ''); const path = String(b.path || '');
      const limit = await getUploadLimit(prisma);
      if (size > limit) throw new Refusal('E2BIG', `Файл «${name}» больше предела загрузки (${Math.round(limit / 1048576)} МБ). Предел задаёт администратор в настройках Проводника.`);
      const c = await buildCtx(user, deps);
      const parent = await resolve(c, { rootId, relativePath: path });
      const target = asContainer(parent, true);
      await mayWriteNode(c, parent);

      const uid = String(user.id);
      const key = createHash('sha1').update([uid, rootId, path, name, size, lastModified].join('|')).digest('hex');
      const mine = await prisma.fileNode.findMany({ where: { type: 'CHAT_FILE', department: UPLOADING, createdById: uid } });
      // Брошенное давно — прочь, чтобы не копить; та же загрузка — докачка
      for (const old of mine) if (Date.now() - new Date(old.createdAt).getTime() > STALE_MS) await drop(old.id);
      const live = mine.filter((n: any) => Date.now() - new Date(n.createdAt).getTime() <= STALE_MS);
      const again = live.find((n: any) => metaOf(n)?.key === key);
      if (again) return res.json({ id: again.id, name: metaOf(again)!.name, chunkBytes: metaOf(again)!.piece, have: await haveOf(again.id), resumed: true });
      if (live.length >= OPEN_MAX) throw new Refusal('EACCES', 'Слишком много незавершённых загрузок. Дождитесь окончания или отмените часть.');

      // Решение при совпадении имени
      let finalName = name; let mode: Meta['mode'] = 'new'; let replaceId: string | undefined;
      const files: any[] = target.folder ? await childFiles(c, target.folder.id) : [];
      const sameFile = files.find((f) => f.name.localeCompare(name, 'ru', { sensitivity: 'base' }) === 0);
      if (sameFile) {
        if (conflict === 'ask') {
          return res.status(409).json({ conflict: true, name: sameFile.name, existing: { size: Number(sameFile.size) || 0, modifiedAt: sameFile.updatedAt }, error: `«${sameFile.name}» уже есть в этой папке.` });
        }
        if (conflict === 'skip') return res.json({ skipped: true, name: sameFile.name });
        if (conflict === 'replace') { mode = 'replace'; replaceId = sameFile.id; finalName = sameFile.name; }
        else finalName = await freeName(c, target, name);
      } else if (await nameTaken(c, target, name)) {
        // Имя занято папкой: заменять нечего, «оставить оба» — обычный подбор имени
        if (conflict === 'skip') return res.json({ skipped: true, name });
        finalName = await freeName(c, target, name);
      }
      if (mode === 'replace') {
        const victim = sameFile;
        if (!(await canWriteFile(prisma, user, victim))) throw new Refusal('ENOENT', 'Файл не найден');
        await ensureOfficeRevisionTable();
        if (await isIssuedOfficeFile(prisma, victim.id)) throw new Refusal('EACCES', immutableOfficeFileError().message);
      }

      const piece = Math.max(64 * 1024, await deps.chunkBytes());
      const meta: Meta = { key, rootId, path, name: finalName, mode, ...(replaceId ? { replaceId } : {}), piece, lastModified };
      const node = await prisma.fileNode.create({
        data: { name: finalName, type: 'CHAT_FILE', department: UPLOADING, filePath: `/explorer-upload/${uid}/${key}`, size, createdById: uid, content: null, origin: JSON.stringify(meta) },
      });
      res.json({ id: node.id, name: finalName, chunkBytes: piece, have: [], resumed: false, replace: mode === 'replace' });
    } catch (err) { fail(res, err); }
  });

  /** Мои незавершённые загрузки: после перезагрузки страницы окно по ним предлагает докачать */
  app.get('/api/explorer/uploads', async (req: Request, res: Response) => {
    const user = me(req);
    if (!user?.id) return res.status(401).json({ error: 'Требуется вход в систему' });
    try {
      const rows = await getPrisma().fileNode.findMany({ where: { type: 'CHAT_FILE', department: UPLOADING, createdById: String(user.id) }, orderBy: { createdAt: 'desc' }, take: 200 });
      const uploads = [];
      for (const n of rows) {
        const meta = metaOf(n);
        if (!meta || Date.now() - new Date(n.createdAt).getTime() > STALE_MS) continue;
        uploads.push({ id: n.id, name: meta.name, size: Number(n.size) || 0, rootId: meta.rootId, path: meta.path, lastModified: meta.lastModified, chunkBytes: meta.piece, have: await haveOf(n.id) });
      }
      res.json({ uploads });
    } catch (err) { fail(res, err); }
  });

  app.get('/api/explorer/upload/:id', async (req: Request, res: Response) => {
    try {
      const { node, meta } = await own(req, String(req.params.id));
      res.json({ id: node.id, name: meta.name, size: Number(node.size) || 0, chunkBytes: meta.piece, have: await haveOf(node.id) });
    } catch (err) { fail(res, err); }
  });

  const chunk = async (req: Request, res: Response) => {
    try {
      const prisma = getPrisma();
      const { node, meta } = await own(req, String(req.params.id));
      const total = Math.ceil(Number(node.size) / meta.piece);
      const idx = Number(req.body?.idx);
      const data = String(req.body?.data || '');
      if (!Number.isInteger(idx) || idx < 0 || idx >= total) return res.status(400).json({ error: 'Неверный номер куска' });
      if (!data) return res.status(400).json({ error: 'Пустой кусок' });
      if (data.length % 4 !== 0 || !BASE64.test(data)) return res.status(400).json({ error: 'Кусок передан в неверной кодировке' });
      const bytes = Buffer.from(data, 'base64');
      if (bytes.length > meta.piece) return res.status(413).json({ error: 'Кусок больше допустимого: обновите страницу' });
      // Последний кусок ровно по остатку: иначе сумма на done разошлась бы с названным размером
      const expected = idx === total - 1 ? Number(node.size) - idx * meta.piece : meta.piece;
      if (bytes.length !== expected) return res.status(400).json({ error: 'Размер куска не совпал с ожидаемым' });
      const want = String(req.headers['x-chunk-sha256'] || '').trim().toLowerCase();
      if (want && want !== createHash('sha256').update(bytes).digest('hex')) {
        return res.status(422).json({ error: 'Кусок дошёл повреждённым: контрольная сумма не совпала, отправьте его ещё раз' });
      }
      // Перезапись, а не добавление: повтор после обрыва не плодит дубли
      await prisma.fileChunk.upsert({ where: { fileId_idx: { fileId: node.id, idx } }, create: { fileId: node.id, idx, data: bytes }, update: { data: bytes } });
      res.json({ ok: true, idx, bytes: bytes.length });
    } catch (err) { fail(res, err); }
  };
  app.post('/api/explorer/upload/:id/chunk', chunk);
  app.put('/api/explorer/upload/:id/chunk', chunk);

  /** Отмена: куски стираются сразу */
  app.delete('/api/explorer/upload/:id', async (req: Request, res: Response) => {
    try {
      const { node } = await own(req, String(req.params.id));
      await drop(node.id);
      res.json({ success: true });
    } catch (err) { fail(res, err); }
  });

  app.post('/api/explorer/upload/:id/done', async (req: Request, res: Response) => {
    const user = me(req);
    if (!user?.id) return res.status(401).json({ error: 'Требуется вход в систему' });
    try {
      const prisma = getPrisma();
      // Повтор после потерянного ответа: загрузка уже стала файлом — тот же успех
      const done = await prisma.fileNode.findUnique({ where: { id: String(req.params.id) }, select: { id: true, type: true, createdById: true, name: true, size: true } });
      if (done && done.type === 'FILE' && done.createdById === String(user.id)) return res.json({ ok: true, already: true, name: done.name, size: Number(done.size) || 0 });
      const { node, meta } = await own(req, String(req.params.id));
      const total = Math.ceil(Number(node.size) / meta.piece);
      const have = await haveOf(node.id);
      if (have.length !== total || have.some((v, i) => v !== i)) {
        throw new Refusal('CONFLICT', `Файл загружен не полностью: получено ${have.length} из ${total} кусков. Отправьте недостающие.`);
      }
      let sum = 0;
      for (let from = 0; from < total; from += PAGE) {
        const rows = await prisma.fileChunk.findMany({ where: { fileId: node.id, idx: { gte: from, lt: from + PAGE } }, select: { data: true } });
        for (const r of rows) sum += Buffer.from(r.data).length;
      }
      if (sum !== Number(node.size)) throw new Refusal('CONFLICT', `Размер не совпал с названным (${sum} из ${node.size} байт). Отправьте файл ещё раз.`);

      // Права и папка проверяются заново: за время загрузки проект могли заархивировать или закрыть
      const c = await buildCtx(user, deps);
      const parent = await resolve(c, { rootId: meta.rootId, relativePath: meta.path });
      const target = asContainer(parent, true);
      await mayWriteNode(c, parent);
      let finalName = meta.name;
      let savedName = meta.name;
      if (meta.mode === 'replace' && meta.replaceId) {
        const victim = await prisma.fileNode.findUnique({ where: { id: meta.replaceId } });
        if (!victim || victim.deletedAt || victim.folderId !== target.folder?.id || !(await canWriteFile(prisma, user, victim))) {
          throw new Refusal('ENOENT', 'Заменяемый файл исчез или изменился. Загрузите файл заново.');
        }
        await ensureOfficeRevisionTable();
        if (await isIssuedOfficeFile(prisma, victim.id)) throw new Refusal('EACCES', immutableOfficeFileError().message);
        const why = await ensureVersionTable();
        if (why) throw new Refusal('EIO', `Не удалось подготовить хранилище версий: ${why}`);
        const before = Number(victim.size) <= MAX_VERSION_BYTES ? await fileBytes(victim) : null;
        await prisma.$transaction(async (tx: any) => {
          // Сверка и «выпущен ли» — внутри транзакции (S17), как в fileChunks.ts: между
          // проверкой выше и заменой файл могли выпустить или сохранить из Офиса. Строка
          // захватывается по updatedAt, который мы прочли: изменили — замена отказывает,
          // а не затирает чужое сохранение, и версия «до» не расходится с тем, что заменили
          const claim = await tx.fileNode.updateMany({ where: { id: victim.id, updatedAt: victim.updatedAt, deletedAt: null }, data: { updatedAt: new Date(Math.max(Date.now(), new Date(victim.updatedAt).getTime() + 1)) } });
          if (!claim.count) throw new Refusal('CONFLICT', `«${victim.name}» изменили, пока шла загрузка. Загрузите файл ещё раз, чтобы не затереть чужие правки.`);
          if (await isIssuedOfficeFile(tx, victim.id)) throw new Refusal('EACCES', immutableOfficeFileError().message);
          if (before) {
            await saveVersionBefore(tx, { fileId: victim.id, before, beforeSha: createHash('sha256').update(before).digest('hex'), userId: String(user.id) });
          }
          await tx.fileChunk.deleteMany({ where: { fileId: victim.id } });
          // Куски переезжают на файл строками, без копирования содержимого
          await tx.fileChunk.updateMany({ where: { fileId: node.id }, data: { fileId: victim.id } });
          await tx.fileNode.update({ where: { id: victim.id }, data: { size: sum, content: null, updatedById: String(user.id) } });
          await tx.fileNode.delete({ where: { id: node.id } });
        }, { timeout: 120_000, maxWait: 10_000 });
        await trimVersions(prisma, victim.id);
        savedName = victim.name;
      } else {
        // Пока шла загрузка, имя могли занять: «оставить оба» и тут
        if (await nameTaken(c, target, finalName)) finalName = await freeName(c, target, finalName);
        const folder = target.folder!;
        await prisma.fileNode.update({
          where: { id: node.id },
          data: {
            name: finalName, type: 'FILE', department: 'Unassigned', filePath: `/explorer/${finalName}`, origin: '', folderId: folder.id,
            scope: folder.scope === 'PERSONAL' ? 'PERSONAL' : 'SHARED', ownerId: folder.scope === 'PERSONAL' ? folder.ownerId : null,
            updatedById: String(user.id), content: null,
          },
        });
        savedName = finalName;
      }
      changed(c, parent.rootId, join(parent.path, savedName));
      announceChanges(c);
      res.json({ ok: true, name: savedName, size: sum, replaced: meta.mode === 'replace', changes: c.changes });
    } catch (err) { fail(res, err); }
  });
}
