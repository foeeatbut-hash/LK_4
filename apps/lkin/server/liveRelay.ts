/**
 * Живое обновление между компьютерами.
 *
 * У каждого сотрудника свой сервер, а событие сокета живёт только внутри него:
 * коллега за соседним столом узнавал об изменении лишь при следующем открытии
 * экрана. Здесь событие ложится строкой в общую базу, остальные серверы раз в
 * секунду-полторы забирают новое и отдают своим окнам как собственное.
 *
 * Перехватывается сама рассылка (адаптер socket.io), поэтому разделам ничего
 * делать не надо: они шлют broadcast(…) или в комнату `user:<номер>` как прежде.
 * Через базу идут только имена из списка ниже — короткие «что изменилось», а не
 * поток правок редактора: у него своя шина (server/officeBus.ts).
 */
import { randomUUID } from 'node:crypto';
import type { Server as SocketIOServer } from 'socket.io';
import { getPrisma, onDatabaseSwapped } from './context.js';

/** Новое событие впишите сюда, иначе его увидят только окна того же компьютера */
export const RELAYED_EVENTS: ReadonlySet<string> = new Set([
  'blanks:changed', 'builder:list', 'capabilities:changed', 'catalog:changed', 'departments:changed', 'e3:changed',
  'entity:changed', 'entity:ids:migrated', 'equipment:changed', 'explorer:changed', 'feedback:changed', 'feedback:unread',
  'file-sharing:changed', 'notify:new', 'project:changed', 'shell:changed', 'tags:changed', 'vdr:changed',
]);
/** Разделы, у которых через базу идут все события */
const RELAYED_PREFIXES = ['chat:'];
/** Набор текста и тому подобное: важно только сейчас, в базе не нужно */
const LOCAL_ONLY = new Set(['chat:typing']);

export const isRelayed = (event: string): boolean => !LOCAL_ONLY.has(event)
  && (RELAYED_EVENTS.has(event) || RELAYED_PREFIXES.some((prefix) => event.startsWith(prefix)));

const POLL_MS = 1200;
/** Окон на этом компьютере нет — спешить некуда */
const IDLE_MS = 10_000;
const FLUSH_MS = 60;
/**
 * Номер строки выдаётся раньше, чем строка становится видна: строка 105 может
 * появиться после 106. Поэтому каждый раз перечитываем и хвост уже пройденного.
 */
const OVERLAP = 200;
const BATCH = 500;
const KEEP_MS = 10 * 60_000;
const MAX_PAYLOAD = 256 * 1024;

export interface LiveRelayDeps {
  io: SocketIOServer;
  log: (message: string) => void;
  /** Событие, которое сервер обрабатывает сам, прежде чем отдать окнам: сброс кэша прав, проверка доступа */
  before?: Record<string, (payload: any, userId: string | null) => void | Promise<void>>;
  /** Эти события окнам рассылает обработчик, а не общая рассылка */
  custom?: Record<string, (payload: any) => Promise<void>>;
}

interface Pending { origin: string; userId: string | null; event: string; payload: string }

export function createLiveRelay(deps: LiveRelayDeps) {
  const origin = randomUUID();
  let queue: Pending[] = [];
  let flushTimer: ReturnType<typeof setTimeout> | null = null;
  let pollTimer: ReturnType<typeof setTimeout> | null = null;
  let running = false;
  let cursor = -1;
  let seen = new Set<number>();
  let lastRead = 0;
  let lastClean = 0;
  let polling = false;
  let generation = 0;

  const publish = (event: string, payload: unknown, userId: string | null = null): void => {
    if (!running) return;
    let text = '';
    try { text = JSON.stringify(payload === undefined ? null : payload); } catch { return; }
    // Слишком большое тело не везём: соседнее окно узнает новое обычным запросом
    if (text.length > MAX_PAYLOAD) return;
    if (queue.some((q) => q.event === event && q.userId === userId && q.payload === text)) return;
    queue.push({ origin, userId, event, payload: text });
    if (!flushTimer) flushTimer = setTimeout(() => { flushTimer = null; void flush(); }, FLUSH_MS);
  };

  const flush = async (): Promise<void> => {
    const batch = queue; queue = [];
    const prisma = getPrisma();
    if (!batch.length || !prisma) return;
    try { await prisma.liveEvent.createMany({ data: batch }); }
    catch (error: any) { deps.log(`[Живые события] не отправлено: ${batch.length} (${error?.code || error?.message || error})`); }
  };

  const deliver = async (row: any): Promise<void> => {
    let payload: any;
    try { payload = JSON.parse(row.payload); } catch { return; }
    if (deps.custom?.[row.event]) { await deps.custom[row.event](payload); return; }
    await deps.before?.[row.event]?.(payload, row.userId);
    // local: своим окнам и только им — в базу событие второй раз не попадёт
    (row.userId ? deps.io.local.to(`user:${row.userId}`) : deps.io.local).emit(row.event, payload);
  };

  const poll = async (): Promise<void> => {
    const prisma = getPrisma();
    if (!prisma || polling) return;
    polling = true;
    const mine = generation;
    try {
      if (cursor < 0) {
        const last = await prisma.liveEvent.findFirst({ orderBy: { seq: 'desc' }, select: { seq: true } });
        if (mine !== generation) return;
        cursor = last?.seq ?? 0; lastRead = Date.now();
        // Хвост до нас уже показан: запоминаем его номера, чтобы не повторить
        const tail = await prisma.liveEvent.findMany({ where: { seq: { gt: cursor - OVERLAP } }, select: { seq: true } });
        seen = new Set(tail.map((r: any) => r.seq));
      } else if (Date.now() - lastRead > KEEP_MS) {
        // Компьютер спал или долго не было связи: часть событий уже стёрта. Переподключение
        // сокетов заставляет открытые экраны перечитать всё
        cursor = -1;
        deps.log('[Живые события] был долгий перерыв, окна перечитывают данные');
        deps.io.local.disconnectSockets(true);
        return;
      }
      for (;;) {
        const rows = await prisma.liveEvent.findMany({ where: { seq: { gt: cursor - OVERLAP, notIn: seen.size ? [...seen] : undefined } }, orderBy: { seq: 'asc' }, take: BATCH });
        if (mine !== generation) return;
        lastRead = Date.now();
        for (const row of rows) {
          seen.add(row.seq); cursor = Math.max(cursor, row.seq);
          if (row.origin !== origin) await deliver(row).catch((e) => deps.log(`[Живые события] ${row.event}: ${e?.message || e}`));
        }
        for (const seq of seen) if (seq <= cursor - OVERLAP) seen.delete(seq);
        if (rows.length < BATCH) break;
      }
      if (Date.now() - lastClean > KEEP_MS / 2) {
        lastClean = Date.now();
        // Возраст считается по самой свежей строке, а не по часам этого компьютера: они бывают сбиты
        const newest = await prisma.liveEvent.findFirst({ orderBy: { seq: 'desc' }, select: { at: true } });
        if (newest) await prisma.liveEvent.deleteMany({ where: { seq: { lte: cursor - OVERLAP }, at: { lt: new Date(newest.at.getTime() - 2 * KEEP_MS) } } });
      }
    } catch { /* связь ведёт server/dbRuntime.ts; номер последней строки помним и продолжим с него */ }
    finally { polling = false; }
  };

  const schedule = (): void => {
    if (!running) return;
    pollTimer = setTimeout(() => { pollTimer = null; void poll().finally(schedule); }, deps.io.of('/').sockets.size ? POLL_MS : IDLE_MS);
    pollTimer.unref?.();
  };
  // Открылось первое окно после затишья: не досиживать десять секунд, оно уже ждёт новостей
  deps.io.on('connection', () => {
    if (!running || !pollTimer || deps.io.of('/').sockets.size > 1) return;
    clearTimeout(pollTimer); pollTimer = null;
    void poll().finally(schedule);
  });

  onDatabaseSwapped(() => { generation++; cursor = -1; seen = new Set(); queue = []; });

  /** Перехват рассылки: всем или в личные комнаты */
  const adapter: any = deps.io.of('/').adapter;
  const broadcast = adapter.broadcast.bind(adapter);
  adapter.broadcast = (packet: any, opts: any) => {
    try {
      const event = String(packet?.data?.[0] || '');
      if (running && !opts?.flags?.local && isRelayed(event)) {
        const rooms: string[] = [...(opts?.rooms || [])].map(String);
        if (!rooms.length) publish(event, packet.data[1]);
        else for (const room of rooms) if (room.startsWith('user:')) publish(event, packet.data[1], room.slice(5));
      }
    } catch { /* соседям событие не ушло — свои окна получат его всё равно */ }
    return broadcast(packet, opts);
  };

  return {
    /** Послать соседям событие, которое само не рассылается всем подряд */
    publish,
    start(): void { if (running) return; running = true; void poll().finally(schedule); },
    stop(): void { running = false; if (pollTimer) clearTimeout(pollTimer); if (flushTimer) clearTimeout(flushTimer); },
    /** Для проверок */
    poll, flush,
  };
}
