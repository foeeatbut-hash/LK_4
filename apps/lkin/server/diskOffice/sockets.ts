/**
 * Живая часть редакторов над файлами компьютера: кто правит файл и главные
 * процессы Таблицы и PDF.
 *
 * Главный процесс редактора работает не с самим файлом, а с рабочей копией в
 * папке данных LK-in. Сохранение переносит её в файл человека общим правилом
 * (store.ts: сверка, журнал, прежние версии). Не вышло — правки остаются в
 * редакторе и дополнительно лежат в папке данных.
 *
 * «Кто правит» — те же комнаты, что у общих файлов (officeRooms.ts), через
 * общую базу: файл в сетевой папке, открытый на двух компьютерах, — одна комната.
 */
import type { Server, Socket } from 'socket.io';
import { randomUUID } from 'node:crypto';
import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import type { WindowsFileRef } from '../../filesystem/contracts';
import { DISK_DENIED, isLocalRequest } from '../disk/guard.js';
import { host, onHostSend, safeName } from '../officeHostApps.js';
import { OFFICE_HOST_ALLOWED, isGenOfficeAIChannel, type HostApp } from '../officeHostPolicy.js';
import { roomOf } from '../officeIo.js';
import { officeHub } from '../officeRooms.js';
import { presenceColor } from '../presenceColor.js';
import { DiskError, resolveDisk } from './resolve.js';
import { bytesForEditor, createInFolder, parentOf, roomOfPlace, saveOrRescue, type MadeFile } from './routes.js';
import { diskFailure, inTurn, kindOf, putRescue, workDir } from './store.js';

interface Session {
  app: HostApp; ref: WindowsFileRef; name: string; clientId: string; userId: string; socketId: string;
  /** Связь с окном пропала (компьютер спал): сеанс ждёт его возвращения */
  waiting?: ReturnType<typeof setTimeout>;
  dir: string; path: string; baseline: string; sha: string;
  copy?: { path: string; name: string; made?: MadeFile };
}
const sessions = new Map<number, Session>();
/** После сна компьютера окно возвращается само. Без ожидания его правки некуда было бы записать */
const WAIT_MS = 30 * 60_000;
let io: Server | null = null;
let listening = false;

const failure = (e: unknown) => {
  const err = diskFailure(e);
  return { error: err.message, code: err.code, ...err.extra };
};
/** Ошибку самого редактора показываем его словами: «Не удалось выполнить» ничего не объясняет */
const editorFailure = (e: any) => (e instanceof DiskError || e?.code ? failure(e) : { error: String(e?.message || e) });

async function closeSession(id: number): Promise<void> {
  const s = sessions.get(id);
  if (!s) return;
  sessions.delete(id);
  clearTimeout(s.waiting);
  // Начатая запись дописывается: закрытие окна не должно её оборвать
  await inTurn(`session:${id}`, async () => undefined).catch(() => undefined);
  try { host(s.app).close(id); } catch { /* редактор уже закрыт */ }
  await rm(s.dir, { recursive: true, force: true }).catch(() => undefined);
}

export interface DiskSocketDeps { getAuthUser: (id: string) => Promise<any> }

export function setupDiskOffice(server: Server, socket: Socket, deps: DiskSocketDeps): { gone: (reason: string) => void } {
  io = server;
  if (!listening) {
    listening = true;
    onHostSend((id, channel, args) => {
      const s = sessions.get(id);
      if (s) io?.to(s.socketId).emit('disk-office:event', { session: id, channel, args });
    });
  }
  const mine = new Set<number>();
  const rooms = new Set<string>();
  const userId = () => String((socket as any).userId || '');
  const allowed = () => {
    if (!userId()) throw new DiskError(401, 'LOGIN', 'Требуется вход в систему');
    if (!isLocalRequest(socket.request)) throw new DiskError(403, 'NOT_LOCAL', DISK_DENIED);
  };
  /** Обработчик с ответом: отказ — тоже ответ */
  const on = (event: string, fn: (p: any) => Promise<object>) => socket.on(event, async (p: any, ack?: (r: any) => void) => {
    const reply = typeof ack === 'function' ? ack : () => {};
    try { allowed(); reply(await fn(p || {})); } catch (e) { reply(editorFailure(e)); }
  });
  const sessionOf = (id: unknown): Session => {
    const s = sessions.get(Number(id));
    if (!s || s.socketId !== socket.id) throw new DiskError(410, 'CLOSED', 'Окно редактора на сервере закрыто');
    return s;
  };

  on('disk-office:join', async ({ ref, clientId, app }) => {
    const user = await deps.getAuthUser(userId());
    const place = await resolveDisk(ref, user);
    const room = await roomOfPlace(place);
    socket.join(roomOf(room));
    rooms.add(room);
    const roster = await officeHub.join(room, {
      socketId: socket.id, clientId: String(clientId || '').slice(0, 64), userId: userId(), name: user?.name || 'Сотрудник',
      color: presenceColor(userId()), mayWrite: place.writable, app: String(app || 'docs'),
    }, false);
    if (!socket.connected) void officeHub.depart(socket.id, 'lost');
    return { room, roster };
  });
  on('disk-office:leave', async ({ room }) => {
    if (rooms.delete(String(room))) { socket.leave(roomOf(String(room))); await officeHub.depart(socket.id, 'leave', String(room)); }
    return {};
  });
  on('disk-office:take', async ({ room }) => (rooms.has(String(room)) ? { error: await officeHub.take(String(room), socket.id) } : { error: 'Файл не открыт в этом окне' }));

  on('disk-office:open', async ({ ref, clientId }) => {
    const place = await resolveDisk(ref, await deps.getAuthUser(userId()));
    const app = kindOf(place.name);
    if (app !== 'pdf' && app !== 'sheets') throw new DiskError(400, 'BAD_KIND', 'Этот файл открывает другая программа');
    const { bytes, sha256 } = await bytesForEditor(place);
    const dir = join(workDir(), `${process.pid}-${randomUUID()}`);
    await mkdir(dir, { recursive: true });
    try {
      const path = join(dir, safeName(place.name));
      await writeFile(path, bytes);
      // Своя папка редактора одна на все окна: он запоминает первую и работает в ней до конца
      const data = join(workDir(), `${process.pid}-data`);
      await mkdir(data, { recursive: true });
      const id = host(app).open(path, data);
      // Отдельная папка: копия лежит под тем же именем, и пути не пересекаются
      const baseline = join(dir, 'before.bin');
      await writeFile(baseline, bytes);
      sessions.set(id, { app, ref, name: place.name, clientId: String(clientId || ''), userId: userId(), socketId: socket.id, dir, path, baseline, sha: sha256 });
      mine.add(id);
      return { session: id, name: place.name, path, sha256 };
    } catch (e) { await rm(dir, { recursive: true, force: true }).catch(() => undefined); throw e; }
  });

  on('disk-office:resume', async ({ session, clientId }) => {
    const id = Number(session);
    const s = sessions.get(id);
    if (!s || !clientId || s.clientId !== clientId || s.userId !== userId()) throw new DiskError(410, 'CLOSED', 'LK-in перезапускался. Откройте файл заново');
    clearTimeout(s.waiting);
    s.waiting = undefined;
    s.socketId = socket.id;
    mine.add(id);
    return { session: id };
  });

  on('disk-office:ipc', async ({ session, channel, args, auto, copyName, baseSha }) => {
    const id = Number(session);
    const s = sessionOf(id);
    const ch = String(channel || '');
    if (!OFFICE_HOST_ALLOWED[s.app](ch)) return { error: 'В Офисе это отключено' };
    const list: unknown[] = Array.isArray(args) ? args : [];
    const run = (a: unknown[], target?: string, commit?: () => Promise<void>, via = ch) => host(s.app).invoke(id, via, a, target, commit);

    // Запасная копия книги, которую Таблица делает при неудачной записи
    if (s.app === 'sheets' && ch === 'workbook:write-recovery') {
      return inTurn(`session:${id}`, async () => {
        const target = join(s.dir, `recovery${extname(s.path)}`);
        await run([{ ...(list[0] as object), mode: 'save-as', targetPath: undefined }], target, undefined, 'workbook:save');
        await putRescue((await resolveDisk(s.ref, await deps.getAuthUser(s.userId))).absolutePath, await readFile(target), 'Программа закрылась до сохранения', s.clientId);
        await rm(target, { force: true });
        return { result: { ok: true } };
      });
    }
    const saves = ch === 'workbook:save' || ch === 'pdf:save';
    if (!saves) return { result: await run(list) };

    return inTurn(`session:${id}`, async () => {
      const asCopy = s.app === 'sheets' ? (list[0] as any)?.mode === 'save-as' : !!s.copy;
      if (asCopy) {
        if (s.app === 'sheets' && !copyName) return { result: { canceled: true } };
        const target = s.copy?.path || join(s.dir, `copy-${randomUUID()}${extname(s.path)}`);
        const a = s.app === 'pdf' ? [{ ...(list[0] as object), targetPath: target }, ...list.slice(1)] : list;
        const result = await run(a, target);
        const failed = !result || result.ok === false || (result.canceled && !result.fluxCopySaved);
        if (failed) return { result };
        const made = await createInFolder(parentOf(s.ref), String(copyName || s.copy?.name || s.name), await readFile(target));
        if (s.copy) { s.copy.made = made; return { result }; }
        await rm(target, { force: true });
        // Для редактора это «отменено»: его правки исходного файла никуда не делись
        return { result: { canceled: true }, copy: made };
      }
      // Человек решил заменить изменённый файл своим: он видел, с чем сверяется
      if (typeof baseSha === 'string' && baseSha) s.sha = baseSha;
      let wrote = '';
      const persist = async () => {
        const bytes = await readFile(s.path);
        const r = await saveOrRescue(await resolveDisk(s.ref, await deps.getAuthUser(s.userId)), bytes, s.sha, { auto: auto === true, clientId: s.clientId });
        s.sha = r.sha256;
        wrote = r.sha256;
        await copyFile(s.path, s.baseline);
      };
      try {
        // PDF пишет только в свою рабочую копию, что бы ни прислало окно
        const a = s.app === 'pdf' ? [{ ...(list[0] as object), targetPath: s.path }, ...list.slice(1)] : list;
        const result = await run(a, undefined, s.app === 'sheets' ? persist : undefined);
        if (result && result.ok !== false && !result.canceled && !wrote) await persist();
        return { result, ...(wrote ? { sha256: wrote } : {}) };
      } catch (e) {
        // Редактор остаётся с прежней рабочей копией и несохранёнными правками
        await copyFile(s.baseline, s.path).catch(() => undefined);
        throw e;
      }
    });
  });

  on('disk-office:copy', async ({ session, name }) => {
    const id = Number(session);
    const s = sessionOf(id);
    if (s.app !== 'pdf' || s.copy) return { error: s.copy ? 'Копия уже сохраняется' : 'Окно PDF не открыто' };
    s.copy = { path: join(s.dir, `copy-${randomUUID()}.pdf`), name: String(name || s.name) };
    try {
      const ok = await host('pdf').requestCopy?.(id, s.copy.path);
      return ok && s.copy.made ? { copy: s.copy.made } : { error: 'Копия PDF не сохранена. Правки остаются в исходном окне' };
    } finally { const p = s.copy.path; s.copy = undefined; await rm(p, { force: true }).catch(() => undefined); }
  });

  socket.on('disk-office:send', ({ session, channel, args }: any = {}) => {
    const s = sessions.get(Number(session));
    const ch = String(channel || '');
    if (!s || s.socketId !== socket.id || isGenOfficeAIChannel(ch) || !OFFICE_HOST_ALLOWED[s.app](ch)) return;
    try { host(s.app).send(Number(session), ch, Array.isArray(args) ? args : []); } catch { /* окно редактора уже закрыто */ }
  });
  socket.on('disk-office:close', ({ session }: any = {}) => {
    const id = Number(session);
    if (sessions.get(id)?.socketId !== socket.id) return;
    mine.delete(id);
    void closeSession(id);
  });

  return {
    gone: (reason: string) => {
      for (const id of mine) {
        const s = sessions.get(id);
        if (!s || s.socketId !== socket.id) continue;
        // Окно закрыли — ждать некого
        if (reason === 'client namespace disconnect') { void closeSession(id); continue; }
        s.waiting = setTimeout(() => { void closeSession(id); }, WAIT_MS);
        s.waiting.unref();
      }
      mine.clear();
    },
  };
}
