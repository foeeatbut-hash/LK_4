/**
 * Редакторы Офиса над настоящими файлами компьютера: открыть, записать, создать.
 *
 * Адрес файла — { rootId, relativePath }, как в Проводнике, в строке запроса
 * (?root=…&path=…); сам путь диска окну не отдаётся. Отвечает только этому же
 * компьютеру: сервер LK-in живёт у каждого свой, и чужим его диск не виден.
 */
import express, { type Express, type Request, type Response } from 'express';
import { basename } from 'node:path';
import type { WindowsFileRef } from '../../filesystem/contracts';
import { blankBytes } from '../../src/lib/blankFiles.js';
import { DISK_DENIED, isLocalRequest } from '../disk/guard.js';
import { officeHub } from '../officeRooms.js';
import { DiskError, isKept, resolveDisk, type DiskPlace } from './resolve.js';
import {
  MAX_BYTES, busyText, createDisk, damageOf, diskFailure, dropRescue, kindOf, outsideLock, putRescue, readDisk,
  rescueBytes, rescueOf, roomKey, saveDisk, sha256, shaOf, versionBytes, versionsOf,
} from './store.js';

const posix = (p: string) => String(p || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
export const parentOf = (ref: WindowsFileRef): WindowsFileRef => ({ rootId: ref.rootId, relativePath: posix(ref.relativePath).split('/').slice(0, -1).join('/') });
export const childOf = (dir: WindowsFileRef, name: string): WindowsFileRef => ({ rootId: dir.rootId, relativePath: [posix(dir.relativePath), name].filter(Boolean).join('/') });
export const refOf = (req: Request): WindowsFileRef => ({ rootId: String(req.query.root || ''), relativePath: posix(String(req.query.path || '')) });

export interface MadeFile { ref: WindowsFileRef; name: string; sha256: string; size: number; note: string }

/**
 * Новый файл в папке. Папка пропала или закрыта от записи — файл ложится на
 * рабочий стол, и человеку об этом сказано: набранное не должно пропасть.
 */
export async function createInFolder(folder: WindowsFileRef, name: string, bytes: Buffer): Promise<MadeFile> {
  const put = async (dir: WindowsFileRef, note: string): Promise<MadeFile> => {
    const made = await createDisk((await resolveDisk(dir)).absolutePath, name, bytes);
    return { ref: childOf(dir, made.name), name: made.name, sha256: made.sha256, size: made.size, note };
  };
  const desktop: WindowsFileRef = { rootId: 'desktop', relativePath: '' };
  if (!folder.rootId) return put(desktop, '');
  // Рядом с шаблоном бланка папки нет: копия — обычный файл
  if (isKept(folder)) return put(desktop, 'Копия сохранена на рабочем столе обычным файлом');
  try { return await put(folder, ''); }
  catch (e) {
    const err = diskFailure(e);
    if (![403, 404, 503].includes(err.status) || (folder.rootId === 'desktop' && !folder.relativePath)) throw err;
    return put(desktop, `В открытую папку записать нельзя: ${err.message}. Файл создан на рабочем столе`);
  }
}

/** Содержимое для редактора. Пустой файл из меню Windows «Создать» открывается чистым листом */
export async function bytesForEditor(place: DiskPlace): Promise<{ bytes: Buffer; sha256: string }> {
  const bytes = await readDisk(place.absolutePath);
  const kind = kindOf(place.name);
  if (!bytes.length && (kind === 'docs' || kind === 'sheets')) return { bytes: Buffer.from(await blankBytes(kind === 'docs' ? 'doc' : 'sheet')), sha256: sha256(bytes) };
  const bad = damageOf(place.name, bytes);
  if (bad === 'encrypted') throw new DiskError(422, 'ENCRYPTED', 'Файл защищён паролем. Откройте его в Word или Excel, снимите пароль и сохраните');
  if (bad) throw new DiskError(422, 'DAMAGED', 'Файл повреждён или это не тот формат. LK-in его не меняет');
  return { bytes, sha256: sha256(bytes) };
}

/** Комната «кто правит»: у файла из базы она одна на все компьютеры */
export const roomOfPlace = async (place: DiskPlace): Promise<string> => place.keeper?.room ?? roomKey(place.absolutePath, !!place.network);

/** Записать правки; не вышло — уберечь их и сказать, что с ними */
export async function saveOrRescue(place: DiskPlace, bytes: Buffer, baseSha: string, o: { auto?: boolean; clientId?: string } = {}) {
  const path = place.absolutePath;
  try {
    if (!place.writable) throw new DiskError(403, 'DENIED', place.reason || 'Файл только для чтения');
    const room = await roomOfPlace(place).catch(() => '');
    const holder = room ? await officeHub.holderOf(room).catch(() => null) : null;
    if (holder && o.clientId && holder.clientId !== o.clientId) throw new DiskError(423, 'HELD', `Файл сейчас правит ${holder.name}`);
    if (place.keeper) {
      if (!bytes.length || damageOf(place.name, bytes)) throw new DiskError(400, 'BAD_RESULT', 'Редактор вернул неполный файл. Запись остановлена, прежнее содержимое на месте');
      await place.keeper.save(bytes, baseSha);
    }
    const r = await saveDisk(path, bytes, baseSha, { auto: o.auto, owner: o.clientId });
    if (room && !r.unchanged) await officeHub.announceSaved(room, r.sha256, null).catch(() => undefined);
    return r;
  } catch (e) {
    const err = diskFailure(e);
    if (err.code !== 'EMPTY' && err.code !== 'BAD_RESULT') {
      err.extra = { ...err.extra, rescued: await putRescue(path, bytes, err.message, o.clientId).then(() => true, () => false) };
    }
    throw err;
  }
}

export function sendDiskError(res: Response, e: unknown): void {
  const err = diskFailure(e);
  res.status(err.status).json({ error: err.message, code: err.code, ...err.extra });
}

export function registerDiskOfficeRoutes(app: Express): void {
  const at = '/api/office/disk';
  const raw = express.raw({ type: () => true, limit: MAX_BYTES });
  const route = (fn: (req: Request, res: Response) => Promise<unknown>) => async (req: Request, res: Response) => {
    try {
      if (!isLocalRequest(req)) throw new DiskError(403, 'NOT_LOCAL', DISK_DENIED);
      if (!(req as any).authUser) throw new DiskError(401, 'LOGIN', 'Требуется вход в систему');
      await fn(req, res);
    } catch (e) { if (!res.headersSent) sendDiskError(res, e); }
  };
  const placeOf = (req: Request) => resolveDisk(refOf(req), (req as any).authUser);
  const body = (req: Request): Buffer => (Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0));
  const sendBytes = (res: Response, name: string, bytes: Buffer, sha: string) => {
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-File-Name', encodeURIComponent(name));
    res.setHeader('X-File-Sha256', sha);
    res.end(bytes);
  };

  app.get(`${at}/open`, route(async (req, res) => {
    const place = await placeOf(req);
    const { bytes, sha256: sha } = await bytesForEditor(place);
    sendBytes(res, place.name, bytes, sha);
  }));

  app.get(`${at}/meta`, route(async (req, res) => {
    const place = await placeOf(req);
    const [now, lock, room, rescue] = await Promise.all([
      shaOf(place.absolutePath), outsideLock(place.absolutePath), roomOfPlace(place), rescueOf(place.absolutePath),
    ]);
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      name: place.name, kind: kindOf(place.name), ...now, writable: place.writable, reason: place.reason,
      lock: lock && { ...lock, text: busyText(lock) }, room,
      // Правки, что уже в файле или отложены этим же окном, предлагать незачем
      rescue: rescue && rescue.sha256 !== now.sha256 && (!rescue.owner || rescue.owner !== req.query.client)
        ? { at: rescue.at, size: rescue.size, why: rescue.why } : null,
    });
  }));

  app.put(`${at}/content`, raw, route(async (req, res) => {
    const place = await placeOf(req);
    res.json(await saveOrRescue(place, body(req), String(req.headers['x-base-sha256'] || ''), {
      auto: req.headers['x-autosave'] === '1', clientId: String(req.headers['x-client-id'] || ''),
    }));
  }));

  app.post(`${at}/new`, raw, route(async (req, res) => {
    const name = String(req.query.name || '');
    const bytes = body(req);
    if (bytes.length && damageOf(name, bytes)) throw new DiskError(400, 'BAD_RESULT', 'Файл собран не полностью и не записан');
    res.json(await createInFolder(refOf(req), name, bytes));
  }));

  // Копия рядом с файлом: «Сохранить как» и «Сохранить рядом»
  app.post(`${at}/copy`, raw, route(async (req, res) => {
    const ref = refOf(req);
    const bytes = body(req);
    const name = basename(String(req.query.name || '')) || basename(ref.relativePath);
    if (!bytes.length && kindOf(name) !== 'text') throw new DiskError(400, 'EMPTY', 'Сохранять нечего: редактор вернул пустой файл');
    if (damageOf(name, bytes)) throw new DiskError(400, 'BAD_RESULT', 'Редактор вернул неполный файл. Копия не записана');
    res.json(await createInFolder(parentOf(ref), name, bytes));
  }));

  app.put(`${at}/rescue`, raw, route(async (req, res) => {
    const place = await placeOf(req);
    const bytes = body(req);
    if (!bytes.length || damageOf(place.name, bytes)) throw new DiskError(400, 'BAD_RESULT', 'Правки пришли не полностью');
    await putRescue(place.absolutePath, bytes, 'Программа закрылась до сохранения', String(req.headers['x-client-id'] || ''));
    res.json({ ok: true });
  }));
  app.delete(`${at}/rescue`, route(async (req, res) => {
    await dropRescue((await placeOf(req)).absolutePath);
    res.json({ ok: true });
  }));

  app.get(`${at}/versions`, route(async (req, res) => { res.json({ versions: await versionsOf((await placeOf(req)).absolutePath) }); }));

  /**
   * Вернуть содержимое: прежнюю версию (?version=…) или уберечённые правки
   * (?version=rescue). Нынешнее при этом само становится прежней версией;
   * ?as=copy — отдельным файлом рядом
   */
  app.post(`${at}/restore`, route(async (req, res) => {
    const ref = refOf(req);
    const place = await resolveDisk(ref, (req as any).authUser);
    const path = place.absolutePath;
    const id = String(req.query.version || '');
    const bytes = id === 'rescue' ? await rescueBytes(path) : await versionBytes(path, id);
    if (req.query.as === 'copy') {
      const made = await createInFolder(parentOf(ref), String(req.query.name || place.name), bytes);
      if (id === 'rescue') await dropRescue(path);
      res.json(made);
      return;
    }
    if (!place.writable) throw new DiskError(403, 'DENIED', place.reason || 'Файл только для чтения');
    const r = place.keeper ? await saveOrRescue(place, bytes, (await shaOf(path)).sha256) : await saveDisk(path, bytes, (await shaOf(path)).sha256);
    if (id === 'rescue') await dropRescue(path);
    res.json(r);
  }));
}
