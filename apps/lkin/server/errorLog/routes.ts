/**
 * Адреса программы «Ошибки». Присылает записи любое вошедшее окно, читает только
 * владелец и администратор: в записях действия всех сотрудников.
 */
import type { Express, Request, Response } from 'express';
import { ERROR_STATUSES, LOG_KINDS, type LogDetails, type LogKind, type LogStep } from '../../shared/errorLog/model';
import { scrubText, scrubValue } from '../../shared/errorLog/scrub';
import { isPrivilegedUser } from '../accessPolicy.js';
import { broadcast, getPrisma, sendError } from '../context.js';
import { applySettings, errorLog, recordLog } from './index';
import { loadSettings, saveSettings } from './store';

const PAGE = 100;
const MAX_REPORT = 200;
const SOLVED = ['done', 'ignored'];

const text = (value: unknown, max: number) => scrubText(typeof value === 'string' ? value : '', max);
const number = (value: unknown) => (Number.isFinite(value) ? Math.max(0, Math.round(value as number)) : 0);
const STEP_KINDS = new Set(['click', 'open', 'request', 'db', 'log', 'message', 'error']);

function cleanSteps(raw: unknown): LogStep[] {
  return Array.isArray(raw) ? raw.slice(-80).filter((s) => s && STEP_KINDS.has(s.what)).map((s) => ({
    t: Number.isFinite(s.t) ? Math.round(s.t) : 0, what: s.what, text: text(s.text, 500), ...(s.ms ? { ms: number(s.ms) } : {}), ...(s.failed ? { failed: true } : {}),
  })) : [];
}

/** Запись из окна: поля известны поимённо, остальное не берётся */
export function readReport(raw: any, user: any): Parameters<typeof recordLog>[0] | null {
  if (!raw || typeof raw !== 'object' || !LOG_KINDS.includes(raw.kind) || !['error', 'warn', 'info'].includes(raw.level) || !/^[0-9a-f-]{36}$/i.test(String(raw.id))) return null;
  const d = raw.details || {};
  const mine = !raw.userId || raw.userId === user.id;
  const details: LogDetails = {
    ...(d.message ? { message: text(d.message, 6000) } : {}), ...(d.stack ? { stack: text(d.stack, 8000) } : {}),
    ...(d.from ? { from: { section: text(d.from.section, 60), window: text(d.from.window, 120), action: text(d.from.action, 120) } } : {}),
    steps: cleanSteps(d.steps),
    ...(Array.isArray(d.slow) ? { slow: d.slow.slice(0, 10).map((s: any) => ({ name: text(s?.name, 200), ms: number(s?.ms) })) } : {}),
    ...(d.state && typeof d.state === 'object' ? { state: scrubValue(d.state) as Record<string, string> } : {}),
    // Окно хранит записи, пока их не примут: войти за это время мог уже другой человек
    ...(mine ? (d.note ? { note: text(d.note, 500) } : {}) : { note: 'Записано, когда в программе работал другой сотрудник, отправлено после входа этого.' }),
  };
  return {
    id: String(raw.id), at: String(raw.at || ''), kind: raw.kind, level: raw.level, source: 'window',
    section: /^[a-z][a-z0-9-]{0,40}$/.test(String(raw.section)) ? raw.section : 'interface',
    title: text(raw.title, 400) || 'Без текста', route: text(raw.route, 300), status: number(raw.status), code: text(raw.code, 60),
    durationMs: number(raw.durationMs), repeats: number(raw.repeats) || 1, trace: /^[0-9a-f-]{8,64}$/i.test(String(raw.trace)) ? raw.trace : '',
    userId: mine ? String(user.id) : '', userName: mine ? String(user.name || user.symbol || '') : '', details,
  };
}

const list = (value: unknown): string[] => String(value || '').split(',').map((v) => v.trim()).filter(Boolean).slice(0, 20);
const kindsOf = (value: unknown): LogKind[] => list(value).filter((k): k is LogKind => (LOG_KINDS as readonly string[]).includes(k));
const dateOf = (value: unknown): Date | null => { const at = Date.parse(String(value || '')); return Number.isFinite(at) ? new Date(at) : null; };

const parse = (row: any) => { let details = {}; try { details = JSON.parse(row.details || '{}'); } catch { /* запись другой версии */ } return { ...row, details }; };
/** В списке подробности не нужны: с ними сотня строк весила бы мегабайты */
const BRIEF = { id: true, at: true, level: true, kind: true, section: true, source: true, title: true, route: true, status: true, code: true, durationMs: true, repeats: true, userName: true, computer: true, version: true, trace: true, errorId: true };

export function registerErrorRoutes(app: Express): void {
  const admin = (work: (req: Request, res: Response, prisma: any, user: any) => Promise<unknown>) => async (req: Request, res: Response) => {
    const user = (req as any).authUser;
    if (!isPrivilegedUser(user)) return res.status(403).json({ error: 'Программа «Ошибки» доступна администратору.' });
    try { await work(req, res, getPrisma(), user); } catch (error) { sendError(res, error); }
  };

  app.post('/api/errors/report', (req, res) => {
    const user = (req as any).authUser;
    if (!user) return res.status(401).json({ error: 'Требуется вход в систему' });
    const entries = Array.isArray(req.body?.entries) ? req.body.entries.slice(0, MAX_REPORT) : [];
    let taken = 0;
    for (const raw of entries) { const entry = readReport(raw, user); if (entry) { recordLog(entry); taken++; } }
    // Ответ «принято» значит «уже на диске»: окно после него забывает свои записи
    errorLog()?.flush();
    if (entries.some((e: any) => e?.kind === 'report')) void errorLog()?.send();
    res.json({ taken });
  });

  /** Сколько чего по разделам: левый столбец и счётчики видов */
  app.get('/api/errors/summary', admin(async (_req, res, prisma) => {
    const rows = await prisma.programError.groupBy({ by: ['section', 'kind'], where: { status: { notIn: SOLVED } }, _count: { _all: true } });
    const logged = await prisma.programLog.groupBy({ by: ['section'], _count: { _all: true } });
    res.json({
      open: rows.map((r: any) => ({ section: r.section, kind: r.kind, count: r._count._all })),
      sections: logged.map((r: any) => ({ section: r.section, count: r._count._all })),
      here: errorLog()?.status() || { waitingBytes: 0, lost: 0 },
    });
  }));

  app.get('/api/errors/groups', admin(async (req, res, prisma) => {
    const q = String(req.query.q || '').trim().slice(0, 100);
    const kinds = kindsOf(req.query.kind);
    const rows = await prisma.programError.findMany({
      where: {
        ...(req.query.section ? { section: String(req.query.section) } : {}), ...(kinds.length ? { kind: { in: kinds } } : {}),
        status: req.query.solved === '1' ? { in: SOLVED } : { notIn: SOLVED },
        ...(q ? { OR: [{ title: { contains: q } }, { lastUser: { contains: q } }, { lastComputer: { contains: q } }] } : {}),
      },
      orderBy: [{ lastAt: 'desc' }, { id: 'asc' }], take: PAGE + 1, skip: Math.min(10_000, number(Number(req.query.skip))),
    });
    res.json({ groups: rows.slice(0, PAGE), more: rows.length > PAGE });
  }));

  app.get('/api/errors/groups/:id', admin(async (req, res, prisma) => {
    const group = await prisma.programError.findUnique({ where: { id: req.params.id } });
    if (!group) return res.status(404).json({ error: 'Этой ошибки уже нет: она стёрта по сроку хранения.' });
    const where = { errorId: group.id };
    const [cases, people, computers, versions] = await Promise.all([
      prisma.programLog.findMany({ where, select: BRIEF, orderBy: { at: 'desc' }, take: 50 }),
      ...['userName', 'computer', 'version'].map((by) => prisma.programLog.groupBy({ by: [by], where, _sum: { repeats: true } })),
    ]);
    const tally = (rows: any[], by: string) => rows.map((r) => ({ name: String(r[by] || ''), count: Number(r._sum.repeats || 0) })).sort((a, b) => b.count - a.count).slice(0, 20);
    res.json({ group, cases, people: tally(people, 'userName'), computers: tally(computers, 'computer'), versions: tally(versions, 'version') });
  }));

  app.post('/api/errors/groups/:id', admin(async (req, res, prisma, user) => {
    const status = req.body?.status;
    if (status !== undefined && !ERROR_STATUSES.includes(status)) return res.status(400).json({ error: 'Неизвестное состояние' });
    const data = {
      ...(status !== undefined ? { status, resolvedVersion: status === 'done' ? String(errorLog()?.version || '') : '' } : {}),
      ...(typeof req.body?.comment === 'string' ? { comment: req.body.comment.trim().slice(0, 4000) } : {}),
      changedBy: String(user.name || user.symbol || ''), changedAt: new Date(),
    };
    const done = await prisma.programError.updateMany({ where: { id: req.params.id }, data });
    if (!done.count) return res.status(404).json({ error: 'Этой ошибки уже нет: она стёрта по сроку хранения.' });
    broadcast('errors:changed', {});
    res.json({ group: await prisma.programError.findUnique({ where: { id: req.params.id } }) });
  }));

  /** Журнал: всё подряд, новое сверху. `before` — продолжение списка */
  app.get('/api/errors/logs', admin(async (req, res, prisma) => {
    const q = String(req.query.q || '').trim().slice(0, 100);
    const kinds = kindsOf(req.query.kind);
    const from = dateOf(req.query.from), to = dateOf(req.query.to), before = dateOf(req.query.before);
    const and: any[] = [];
    if (from) and.push({ at: { gte: from } });
    if (to) and.push({ at: { lt: to } });
    if (before) and.push({ OR: [{ at: { lt: before } }, { at: before, id: { lt: String(req.query.beforeId || '') } }] });
    if (q) and.push({ OR: [{ title: { contains: q } }, { route: { contains: q } }, { userName: { contains: q } }, { computer: { contains: q } }] });
    const rows = await prisma.programLog.findMany({
      where: { ...(req.query.section ? { section: String(req.query.section) } : {}), ...(kinds.length ? { kind: { in: kinds } } : {}), ...(and.length ? { AND: and } : {}) },
      select: BRIEF, orderBy: [{ at: 'desc' }, { id: 'desc' }], take: PAGE + 1,
    });
    res.json({ logs: rows.slice(0, PAGE), more: rows.length > PAGE });
  }));

  /** Одна запись целиком и всё, что записано с той же меткой: окно, сервер, повтор */
  app.get('/api/errors/logs/:id', admin(async (req, res, prisma) => {
    const row = await prisma.programLog.findUnique({ where: { id: req.params.id } });
    if (!row) return res.status(404).json({ error: 'Этой записи уже нет: она стёрта по сроку хранения.' });
    const linked = row.trace ? await prisma.programLog.findMany({ where: { trace: row.trace, id: { not: row.id } }, orderBy: { at: 'asc' }, take: 10 }) : [];
    res.json({ log: parse(row), linked: linked.map(parse) });
  }));

  app.get('/api/errors/settings', admin(async (_req, res, prisma) => res.json({ settings: await loadSettings(prisma) })));
  app.put('/api/errors/settings', admin(async (req, res, prisma) => {
    const settings = await saveSettings(prisma, req.body?.settings);
    applySettings(settings);
    res.json({ settings });
  }));
}
