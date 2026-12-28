/** Запуск записи на сервере: сохранение в базу, весть администратору, уборка старого */
import { COMMON_SECTIONS, EXTRA_TITLES } from '../../shared/errorLog/sections';
import { KIND_TITLES, type LogEntry } from '../../shared/errorLog/model';
import { broadcast, getPrisma, notifyUser, onDatabaseReady } from '../context.js';
import { withDbLock } from '../dbLock.js';
import { applySettings, errorLog, startErrorLog } from './index';
import { captureConsole } from './lines';
import { clip, plainConsole } from './recorder';
import { watchServerFreeze } from './request';
import { cleanOld, loadSettings, saveEntries, type Fresh } from './store';

/** Чаще этого уведомления не приходят: волна сбоев сводится в одно */
const TELL_MS = 5 * 60_000;
const CLEAN_MS = 6 * 3600_000;
/** Срок хранения и «писать всё» мог поменять администратор за другим компьютером */
const SETTINGS_MS = 5 * 60_000;

export function runErrorLog(dataDir: string, version: string): void {
  captureConsole();
  let waiting: Fresh[] = [];
  let toldAt = 0;
  let ready = false;

  const tell = async (): Promise<void> => {
    if (!waiting.length || Date.now() - toldAt < TELL_MS) return;
    const news = waiting; waiting = []; toldAt = Date.now();
    const admins = await getPrisma().user.findMany({ where: { isActive: true, role: { in: ['OWNER', 'ADMIN'] } }, select: { id: true } });
    const one = news[0];
    const place = COMMON_SECTIONS[one.section] || EXTRA_TITLES[one.section] || '';
    const title = news.length === 1 ? `${KIND_TITLES[one.kind]}${one.back ? ' повторилась после исправления' : ''}` : `Новых ошибок: ${news.length}`;
    for (const admin of admins) await notifyUser(admin.id, 'ОШИБКИ', title, clip([place, one.title].filter(Boolean).join(': '), 300), news.length === 1 ? `/errors?id=${one.id}` : '/errors');
  };

  const save = (entries: LogEntry[]): Promise<void> | null => {
    const prisma = getPrisma();
    if (!prisma || !ready) return null;
    return saveEntries(prisma, entries).then((fresh) => {
      waiting.push(...fresh);
      if (entries.some((e) => e.fingerprint)) broadcast('errors:changed', {});
      void tell().catch((e) => plainConsole.warn('[Ошибки] администратор не оповещён:', e?.message || e));
    });
  };
  startErrorLog({ dataDir, version, save });
  watchServerFreeze();

  const settings = () => { const prisma = getPrisma(); if (prisma && ready) void loadSettings(prisma).then(applySettings).catch(() => { /* останутся прежние */ }); };
  const clean = () => {
    const prisma = getPrisma();
    if (!prisma || !ready) return;
    // Убирает один компьютер за раз; остальные просто проходят мимо
    void loadSettings(prisma).then((s) => withDbLock('errors-clean', () => cleanOld(prisma, s), 0)).catch(() => { /* занято соседом или нет связи */ });
  };
  // Пока структура базы не дополнена, таблиц может не быть: записи ждут на диске
  onDatabaseReady(() => { ready = true; settings(); setTimeout(clean, 60_000).unref(); void errorLog()?.send(); });
  setInterval(settings, SETTINGS_MS).unref();
  setInterval(clean, CLEAN_MS).unref();
  setInterval(() => { void tell().catch(() => { /* повторим */ }); }, 60_000).unref();
}
