/**
 * Записи в базе: строки ProgramLog и одинаковые сбои в ProgramError.
 *
 * Пишут сразу все компьютеры отдела. Повторная отправка той же пачки ничего не
 * удваивает: уже лежащие номера пропускаются в той же транзакции, где растёт счёт.
 */
import { isProblem, NOTIFY_KINDS, readSettings, type ErrorSettings, type LogEntry, type LogKind } from '../../shared/errorLog/model';

const SETTINGS_ID = 'global:errors.settings';
const PROBLEM_LIMIT = 300;

export interface Fresh { id: string; kind: LogKind; title: string; section: string; back: boolean }

/** Версии вида 2.10.1: старая программа не «возвращает» сбой, исправленный в новой */
export function olderVersion(a: string, b: string): boolean {
  const parts = (v: string) => v.split(/[^\d]+/).filter(Boolean).map(Number);
  const x = parts(a), y = parts(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) < (y[i] || 0);
  return false;
}

export async function saveEntries(prisma: any, entries: LogEntry[]): Promise<Fresh[]> {
  // Два сервера могут одновременно не найти одну и ту же группу и начать её создание.
  // После отката читаем заново и группу, и уже принятые id, чтобы не удвоить повторы.
  for (let attempt = 0; ; attempt++) {
    try {
      return await saveBatch(prisma, entries);
    } catch (error: any) {
      if (attempt >= 3 || !['P2002', 'P2034'].includes(error?.code)) throw error;
    }
  }
}

async function saveBatch(prisma: any, entries: LogEntry[]): Promise<Fresh[]> {
  return prisma.$transaction(async (tx: any) => {
    const known = new Set((await tx.programLog.findMany({ where: { id: { in: entries.map((e) => e.id) } }, select: { id: true } })).map((r: any) => r.id));
    const seen = new Set<string>();
    const rows = entries.filter((e) => !known.has(e.id) && !seen.has(e.id) && !!seen.add(e.id));
    const groups = new Map<string, LogEntry[]>();
    for (const e of rows) if (e.fingerprint && isProblem(e.kind)) groups.set(e.fingerprint, [...(groups.get(e.fingerprint) || []), e]);

    const ids = new Map<string, string>();
    const fresh: Fresh[] = [];
    // Один порядок у всех компьютеров: иначе два встречных обновления заперли бы друг друга
    for (const fingerprint of [...groups.keys()].sort()) {
      const { id, news } = await saveGroup(tx, fingerprint, groups.get(fingerprint)!);
      ids.set(fingerprint, id);
      if (news) fresh.push(news);
    }
    if (rows.length) {
      await tx.programLog.createMany({
        data: rows.map(({ fingerprint, details, at, ...e }) => ({ ...e, at: new Date(at), errorId: ids.get(fingerprint) || '', details: JSON.stringify(details) })),
      });
    }
    return fresh;
  }, { timeout: 20_000, maxWait: 10_000 });
}

async function saveGroup(tx: any, fingerprint: string, list: LogEntry[]): Promise<{ id: string; news: Fresh | null }> {
  const byTime = [...list].sort((a, b) => a.at.localeCompare(b.at));
  const first = byTime[0], last = byTime[byTime.length - 1];
  const count = list.reduce((sum, e) => sum + e.repeats, 0);
  const maxMs = Math.max(...list.map((e) => e.durationMs));
  const tell = NOTIFY_KINDS.includes(last.kind) && (last.level === 'error' || last.kind === 'report');
  const latest = { lastAt: new Date(last.at), lastUser: last.userName, lastComputer: last.computer, lastVersion: last.version };

  const old = await tx.programError.findUnique({ where: { fingerprint } });
  if (!old) {
    const made = await tx.programError.create({
      data: { fingerprint, kind: last.kind, level: last.level, section: last.section, title: last.title.slice(0, PROBLEM_LIMIT), count, maxMs, firstAt: new Date(first.at), ...latest },
    });
    return { id: made.id, news: tell ? { id: made.id, kind: last.kind, title: last.title, section: last.section, back: false } : null };
  }
  // Исправленный сбой повторился в этой же или новой версии — он снова новый
  const back = old.status === 'done' && (!old.changedAt || new Date(last.at) > old.changedAt) && !olderVersion(last.version, old.resolvedVersion);
  await tx.programError.updateMany({
    where: { id: old.id },
    data: {
      count: { increment: count }, maxMs: Math.max(old.maxMs, maxMs),
      ...(new Date(first.at) < old.firstAt ? { firstAt: new Date(first.at) } : {}),
      ...(new Date(last.at) >= old.lastAt ? latest : {}),
      ...(last.level === 'error' && old.level !== 'error' ? { level: 'error' } : {}),
      ...(back ? { status: 'new' } : {}),
    },
  });
  return { id: old.id, news: back && tell ? { id: old.id, kind: last.kind, title: last.title, section: last.section, back: true } : null };
}

export async function loadSettings(prisma: any): Promise<ErrorSettings> {
  const row = await prisma.appSetting.findUnique({ where: { id: SETTINGS_ID } });
  return readSettings(row?.value);
}
export async function saveSettings(prisma: any, raw: unknown): Promise<ErrorSettings> {
  const settings = readSettings(raw);
  const value = JSON.stringify(settings);
  await prisma.appSetting.upsert({ where: { id: SETTINGS_ID }, create: { id: SETTINGS_ID, key: 'errors.settings', userId: null, value }, update: { value } });
  return settings;
}

const DAY = 86_400_000;
const PORTION = 1000;
/** Стереть старое по срокам. Порциями: удаление сотен тысяч строк разом заперло бы таблицу */
export async function cleanOld(prisma: any, settings: ErrorSettings, now = Date.now(), portions = 200): Promise<number> {
  const terms: Array<[string[], number]> = [
    [['action', 'service'], settings.keep.actions], [['lag', 'refusal'], settings.keep.slow], [['bug', 'freeze', 'report'], settings.keep.problems],
  ];
  let removed = 0;
  for (const [kinds, days] of terms) {
    const before = new Date(now - days * DAY);
    for (; portions > 0; portions--) {
      const old = await prisma.programLog.findMany({ where: { kind: { in: kinds }, at: { lt: before } }, select: { id: true }, take: PORTION });
      if (!old.length) break;
      removed += (await prisma.programLog.deleteMany({ where: { id: { in: old.map((r: any) => r.id) } } })).count;
      if (old.length < PORTION) break;
    }
    // Одинаковые без единой записи ничего не показывают; отметку «не ошибка» бережём
    await prisma.programError.deleteMany({ where: { kind: { in: kinds }, lastAt: { lt: before }, status: { not: 'ignored' } } });
  }
  return removed;
}
