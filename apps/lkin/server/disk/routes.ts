/**
 * Загрузка в папку компьютера и показ её файлов в окне.
 *
 * Загрузка говорит теми же словами, что и загрузка в базу (explorerUpload.ts):
 * start → куски → done, поэтому окно не знает разницы. Куски сразу ложатся в
 * скрытый файл рядом с местом назначения; своё имя он получает целиком готовым.
 */
import { createHash, randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { Express, NextFunction, Request, Response } from 'express';
import { writeZip } from '../zipStream.js';
import { diskBin } from './bin.js';
import { placeDisk, type PlaceMode } from './change.js';
import { DiskError, asDiskError } from './errors.js';
import { DISK_DENIED, localOnly, mayUseDisk } from './guard.js';
import { diskEntry, identityOf } from './list.js';
import { checkName } from './names.js';
import { isDiskRoot, locateRef } from './resolve.js';
import { diskZipItems } from './rpc.js';

const PIECE = 4 * 1024 * 1024, OPEN_MAX = 200, STALE_MS = 24 * 60 * 60 * 1000;
interface Upload { id: string; key: string; userId: string; rootId: string; path: string; name: string; size: number; lastModified: number; mode: PlaceMode; targetId?: string; temp: string; have: Set<number>; at: number; result?: { name: string; replaced: boolean } }
const uploads = new Map<string, Upload>();

const STATUS: Record<string, number> = { ENOENT: 404, EACCES: 403, EPERM: 403, ELOCAL: 403, EBUSY: 423, EEXIST: 409, CONFLICT: 409, EINVAL: 400, ENOSPC: 507 };
function fail(res: Response, cause: unknown) {
  if (res.headersSent) { res.destroy(); return; }
  const error = asDiskError(cause);
  res.status(STATUS[error.code] || 400).json({ error: error.message, code: error.code });
}
const userOf = (req: Request): string => String((req as any).authUser?.id || '');
const drop = async (item: Upload) => { uploads.delete(item.id); await fs.rm(item.temp, { force: true }).catch(() => undefined); };

const TYPES: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', pdf: 'application/pdf', mp4: 'video/mp4', webm: 'video/webm', mp3: 'audio/mpeg', wav: 'audio/wav',
  txt: 'text/plain; charset=utf-8', md: 'text/plain; charset=utf-8', csv: 'text/plain; charset=utf-8', json: 'text/plain; charset=utf-8', xml: 'text/plain; charset=utf-8', log: 'text/plain; charset=utf-8',
};
const disposition = (kind: 'inline' | 'attachment', name: string) =>
  `${kind}; filename="${name.replace(/[^\x20-\x7e]|["\\]/gu, '_')}"; filename*=UTF-8''${encodeURIComponent(name).replace(/['()]/gu, (x) => `%${x.charCodeAt(0).toString(16)}`)}`;

export function registerDiskRoutes(app: Express): void {
  /** Наш ли это запрос: место на компьютере, вошедший человек, та же машина */
  const mine = (req: Request, res: Response): boolean => {
    if (!userOf(req)) { res.status(401).json({ error: 'Требуется вход в систему' }); return false; }
    if (!mayUseDisk(req)) { res.locals.refused = true; res.status(403).json({ error: DISK_DENIED, code: 'ELOCAL' }); return false; }
    return true;
  };
  const own = (req: Request): Upload => {
    const item = uploads.get(String(req.params.id));
    if (!item || item.userId !== userOf(req)) throw new DiskError('ENOENT', 'Загрузка не найдена или уже завершена: начните заново.');
    return item;
  };

  app.post('/api/explorer/upload/start', async (req: Request, res: Response, next: NextFunction) => {
    if (!isDiskRoot(req.body?.rootId)) { next(); return; }
    if (!mine(req, res)) return;
    try {
      const b = req.body, size = Number(b.size), lastModified = Number(b.lastModified) || 0, name = checkName(b.name), userId = userOf(req);
      if (!Number.isSafeInteger(size) || size < 0) throw new DiskError('EINVAL', 'Размер файла не указан.');
      const folder = await locateRef({ rootId: b.rootId, relativePath: String(b.path || '') });
      if (!(await fs.stat(folder.path)).isDirectory()) throw new DiskError('ENOTDIR', 'Выберите папку, а не файл.');
      for (const old of [...uploads.values()]) if (Date.now() - old.at > STALE_MS) await drop(old);

      const key = JSON.stringify([userId, folder.path, name, size, lastModified]);
      const same = [...uploads.values()].find((x) => x.key === key && !x.result);
      if (same && await fs.stat(same.temp).then(() => true, () => false)) { same.at = Date.now(); return res.json({ id: same.id, name, chunkBytes: PIECE, have: [...same.have], resumed: true, replace: same.mode === 'replace' }); }
      if ([...uploads.values()].filter((x) => x.userId === userId && !x.result).length >= OPEN_MAX) throw new DiskError('EBUSY', 'Слишком много незавершённых загрузок. Дождитесь их или отмените.');

      const target = path.join(folder.path, name);
      const taken = await fs.lstat(target, { bigint: true }).catch((cause) => { if (cause?.code === 'ENOENT') return null; throw cause; });
      let mode: PlaceMode = 'refuse', targetId: string | undefined;
      if (taken) {
        if (b.conflict === 'skip') return res.json({ skipped: true, name });
        if (b.conflict === 'keep' || !taken.isFile() && b.conflict !== 'ask') mode = 'free';
        else if (b.conflict === 'replace') { mode = 'replace'; targetId = identityOf(taken, target); }
        else return res.status(409).json({ conflict: true, name, existing: { size: Number(taken.size), modifiedAt: taken.mtime.toISOString() }, error: `«${name}» уже есть в этой папке.` });
      }
      const disk = await fs.statfs(folder.path, { bigint: true }).catch(() => null);
      if (disk && disk.bavail > 0n && disk.bavail * disk.bsize < BigInt(size)) throw Object.assign(new Error('space'), { code: 'ENOSPC' });
      const temp = path.join(folder.path, `.lkin-${randomUUID()}.part`);
      await (await fs.open(temp, 'wx')).close();
      const item: Upload = { id: `disk-${randomUUID()}`, key, userId, rootId: folder.root.id, path: folder.relativePath, name, size, lastModified, mode, targetId, temp, have: new Set(), at: Date.now() };
      uploads.set(item.id, item);
      res.json({ id: item.id, name, chunkBytes: PIECE, have: [], resumed: false, replace: mode === 'replace' });
    } catch (cause) { fail(res, cause); }
  });

  const chunk = async (req: Request, res: Response, next: NextFunction) => {
    if (!String(req.params.id).startsWith('disk-')) { next(); return; }
    if (!mine(req, res)) return;
    try {
      const item = own(req), total = Math.ceil(item.size / PIECE), idx = Number(req.body?.idx), data = String(req.body?.data || '');
      if (!Number.isInteger(idx) || idx < 0 || idx >= total) return res.status(400).json({ error: 'Неверный номер куска' });
      if (!data || data.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/u.test(data)) return res.status(400).json({ error: 'Кусок передан в неверной кодировке' });
      const bytes = Buffer.from(data, 'base64');
      if (bytes.length !== (idx === total - 1 ? item.size - idx * PIECE : PIECE)) return res.status(400).json({ error: 'Размер куска не совпал с ожидаемым' });
      const want = String(req.headers['x-chunk-sha256'] || '').trim().toLowerCase();
      if (want && want !== createHash('sha256').update(bytes).digest('hex')) return res.status(422).json({ error: 'Кусок дошёл повреждённым, отправьте его ещё раз' });
      const file = await fs.open(item.temp, 'r+');
      try {
        for (let sent = 0; sent < bytes.length;) sent += (await file.write(bytes, sent, bytes.length - sent, idx * PIECE + sent)).bytesWritten;
      } finally { await file.close(); }
      item.have.add(idx); item.at = Date.now();
      res.json({ ok: true, idx, bytes: bytes.length });
    } catch (cause) { fail(res, cause); }
  };
  app.post('/api/explorer/upload/:id/chunk', chunk);
  app.put('/api/explorer/upload/:id/chunk', chunk);

  app.delete('/api/explorer/upload/:id', async (req: Request, res: Response, next: NextFunction) => {
    if (!String(req.params.id).startsWith('disk-')) { next(); return; }
    if (!mine(req, res)) return;
    try { await drop(own(req)); res.json({ success: true }); } catch (cause) { fail(res, cause); }
  });

  app.post('/api/explorer/upload/:id/done', async (req: Request, res: Response, next: NextFunction) => {
    if (!String(req.params.id).startsWith('disk-')) { next(); return; }
    if (!mine(req, res)) return;
    try {
      const item = own(req), total = Math.ceil(item.size / PIECE);
      // Ответ потерялся, и окно спросило ещё раз: файл уже на месте
      if (item.result) return res.json({ ok: true, already: true, ...item.result, size: item.size });
      if (item.have.size !== total) throw new DiskError('CONFLICT', `Файл загружен не полностью: получено ${item.have.size} из ${total} кусков. Отправьте недостающие.`);
      const { ref } = await placeDisk({ rootId: item.rootId, relativePath: item.path }, item.name, item.mode, diskBin, async (temp) => {
        const file = await fs.open(item.temp, 'r+');
        try { await file.sync().catch(() => undefined); if ((await file.stat()).size !== item.size) throw new DiskError('CONFLICT', 'Размер не совпал с названным. Отправьте файл ещё раз.'); } finally { await file.close(); }
        // Дата исходного файла сохраняется, как при копировании в Windows
        if (item.lastModified) await fs.utimes(item.temp, new Date(), new Date(item.lastModified)).catch(() => undefined);
        await fs.rename(item.temp, temp);
        return false;
      }, item.targetId);
      const name = ref.relativePath.split('/').pop()!;
      item.result = { name, replaced: item.mode === 'replace' }; item.at = Date.now();
      res.json({ ok: true, ...item.result, size: item.size, changes: [ref] });
    } catch (cause) { fail(res, cause); }
  });

  /** Файл потоком: показ в окне, перемотка, большие PDF. Опасное для показа (HTML, SVG) всегда уходит вложением. */
  app.get('/api/explorer/disk/raw', localOnly, async (req: Request, res: Response) => {
    try {
      const ref = { rootId: String(req.query.root || ''), relativePath: String(req.query.path || '') };
      const at = await locateRef(ref);
      if ((await diskEntry(ref, at)).kind !== 'file') throw new DiskError('EISDIR', 'Это папка, а не файл.');
      const type = TYPES[path.extname(at.path).slice(1).toLowerCase()], inline = !!type && req.query.download !== '1';
      res.set({ 'Content-Type': inline ? type : 'application/octet-stream', 'Content-Disposition': disposition(inline ? 'inline' : 'attachment', at.name), 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-cache', ...(type === 'application/pdf' ? {} : { 'Content-Security-Policy': "default-src 'none'; sandbox" }) });
      res.sendFile(at.path, { dotfiles: 'allow', cacheControl: false }, (cause) => { if (cause && !res.headersSent) fail(res, cause); });
    } catch (cause) { fail(res, cause); }
  });

  /** Папка или выделение одним архивом, без промежуточного файла */
  app.get('/api/explorer/disk/zip', localOnly, async (req: Request, res: Response) => {
    const gone = new AbortController();
    res.on('close', () => { if (!res.writableFinished) gone.abort(); });
    try {
      const paths = ([] as unknown[]).concat(req.query.path as never).map(String).slice(0, 500), rootId = String(req.query.root || '');
      const items = await diskZipItems(paths.map((relativePath) => ({ rootId, relativePath })), gone.signal);
      const name = paths.length === 1 ? (await locateRef({ rootId, relativePath: paths[0] })).name : 'Файлы';
      res.set({ 'Content-Type': 'application/zip', 'Content-Disposition': disposition('attachment', `${name.replace(/[\\/:*?"<>|]/gu, '_')}.zip`), 'X-Content-Type-Options': 'nosniff' });
      await writeZip(items, (piece) => new Promise((resolve) => { if (res.write(piece) || res.destroyed) resolve(); else { res.once('drain', resolve); res.once('close', resolve); } }), () => !gone.signal.aborted);
      res.end();
    } catch (cause) { fail(res, cause); }
  });
}
