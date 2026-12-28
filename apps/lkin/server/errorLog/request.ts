/**
 * Каждый запрос к серверу — одна запись: кто, из какого окна и после какого нажатия,
 * куда, какие таблицы затронуты, сколько длилось, чем кончилось.
 *
 * Фоновые опросы (окно само перечитывает список раз в несколько секунд) не пишутся,
 * пока они отвечают быстро и без отказа: их тысячи, и ни один ничего не объясняет.
 */
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { newTraceId } from '../../diagnostics/event';
import { SLOW_REQUEST_MS, FREEZE_MS, type LogDetails, type LogKind, type LogLevel } from '../../shared/errorLog/model';
import { scrubText, scrubValue, shapeOf } from '../../shared/errorLog/scrub';
import { sectionOfPath, sectionOfRoute } from '../../shared/errorLog/sections';
import { describeAction, isNoise } from '../actionWords';
import { errorLog, recordLog } from './index';
import { plainConsole } from './recorder';
import { addStep, databaseReason, PRIVATE_ROUTE, runTrail, running, type Trail } from './trail';

const UUID = /^[0-9a-f-]{8,64}$/i;
/** Нажатие было так давно, что запрос — уже не его следствие */
const RECENT_MS = 10_000;
/** Эти запросы долгие по своей сути: файлы, перевод, копии. Для них лаг начинается позже */
const LONG = /\/(upload|uploads|import|export|download|archive|archives|backup|translate|convert|chunks?|publish|seed|pdf|raw|files)(\/|$)/i;
/** Свои же адреса записывать нельзя: чтение журнала порождало бы журнал */
const OWN = /^\/api\/errors(\/|$)/;

interface From { section: string; window: string; action: string; ago: number }

/** Заголовок ставит окно (src/errorLog/crumbs.ts): где человек работал и что нажал */
export function readFrom(raw: unknown): From | null {
  try {
    const value = JSON.parse(decodeURIComponent(String(raw || '')));
    const text = (v: unknown) => scrubText(v, 120).replace(/\s+/g, ' ');
    return { section: sectionOfPath(`/${String(value.s || '')}`), window: text(value.w ?? ''), action: text(value.a ?? ''), ago: Number.isFinite(value.t) ? value.t : Infinity };
  } catch { return null; }
}

const patternOf = (req: Request): string => {
  const pattern = (req as any).route?.path;
  return typeof pattern === 'string' && pattern.startsWith('/api') ? `${req.baseUrl || ''}${pattern}` : String(req.originalUrl || req.url || '').split('?')[0];
};

export const errorLogRequest: RequestHandler = (req: Request, res: Response, next: NextFunction) => {
  if (!errorLog() || !req.path.startsWith('/api/') || OWN.test(req.path)) return next();
  const header = String(req.get('X-Flux-Trace') || '');
  const trail: Trail = { trace: UUID.test(header) ? header : newTraceId(), startedAt: performance.now(), route: `${req.method} ${String(req.originalUrl || '').split('?')[0]}`, steps: [], skipped: 0 };
  const from = readFrom(req.get('X-LK-From'));
  running.add(trail);

  let answer: any;
  const sendJson = res.json.bind(res);
  res.json = ((body?: any) => { if (res.statusCode >= 400 || body?.ok === false) answer = body; return sendJson(body); }) as typeof res.json;

  let ended = false;
  const finish = (aborted: boolean) => {
    if (ended) return;
    ended = true;
    running.delete(trail);
    try { conclude(req, res, trail, from, answer, aborted); } catch (error: any) { plainConsole.warn('[Ошибки] запрос не записан:', error?.message || error); }
  };
  res.once('finish', () => finish(false));
  res.once('close', () => finish(!res.writableFinished));
  runTrail(trail, next);
};

function conclude(req: Request, res: Response, trail: Trail, from: From | null, answer: any, aborted: boolean): void {
  const ms = Math.round(performance.now() - trail.startedAt);
  const status = res.statusCode;
  const recent = !!from && from.ago < RECENT_MS;
  const reading = req.method === 'GET' || req.method === 'HEAD';
  const slow = ms >= SLOW_REQUEST_MS * (LONG.test(req.path) ? 10 : 1);
  const failed = !aborted && status >= 500;
  const refused = !aborted && status >= 400 && status < 500;
  const user = (req as any).authUser;

  const words = reading ? null : describeAction(req.method, req.path, req.body);

  // Значок версии спрашивает об обновлении каждые 5 секунд; вне сборки из исходников ответ всегда отказ
  if (!failed && req.path === '/api/local/update' && req.body?.action === 'status') return;

  let kind: LogKind = 'action'; let level: LogLevel = 'info';
  if (failed) { kind = 'bug'; level = 'error'; }
  // Не вошедшее окно спрашивает «кто я» при каждом запуске — это не отказ
  else if (refused && !(status === 401 && !user && reading)) { kind = 'refusal'; level = 'warn'; }
  else if (trail.complaint && !aborted) { kind = 'bug'; level = 'warn'; }
  else if (slow) { kind = 'lag'; level = 'warn'; }
  else if (aborted || ((reading || !words) && !recent) || isNoise(req.path)) return;

  const said = scrubText(answer?.error || answer?.message || '', 1000);
  const doing = words ? `${words.what}${words.target ? ` (${words.target})` : ''}` : `${reading ? 'Чтение' : 'Запрос'} ${req.path}`;
  const title = failed || refused ? said && said !== 'Forbidden' ? said : `Ответ ${status}: ${doing}` : kind === 'bug' ? `Запрос выполнен, но внутри был сбой: ${trail.complaint}` : kind === 'lag' ? `Медленный ответ: ${doing}` : doing;

  const error = trail.error;
  if (trail.skipped) addStep(trail, { what: 'log', text: `Ещё шагов пропущено: ${trail.skipped}` });
  // Личные файлы видит только хозяин: их имён нет и здесь
  const secret = PRIVATE_ROUTE.test(req.path) || JSON.stringify(req.body ?? '').includes('srv-personal');
  const hide = (value: unknown) => (secret ? shapeOf(value) : scrubValue(value));
  const problem = kind !== 'action';
  const details: LogDetails = {
    ...(from ? { from: { section: from.section, window: from.window, action: recent ? from.action : '' } } : {}),
    steps: [...trail.steps, { t: ms, what: 'message', text: aborted ? 'Окно не дождалось ответа' : `Ответ ${status}${said ? `: ${said}` : ''}`, failed: failed || refused }],
    ...(problem ? {
      ...(error || trail.complaint ? { message: error ? databaseReason(error) : trail.complaint } : said ? { message: said } : {}),
      ...(error?.stack && failed ? { stack: scrubText(error.stack, 8000) } : {}),
      request: { ...(Object.keys(req.query || {}).length ? { query: hide(req.query) } : {}), ...(reading ? {} : { body: hide(req.body) }), bytes: Number(req.get('content-length')) || 0 },
      response: { error: said, code: String(answer?.code || '') },
    } : {}),
  };
  recordLog({
    kind, level, section: recent ? from!.section : sectionOfRoute(req.path) === 'server' && from ? from.section : sectionOfRoute(req.path),
    title, route: `${req.method} ${patternOf(req)}`, status: aborted ? 499 : status, code: String(error?.code || answer?.code || (failed ? error?.name : '') || ''),
    durationMs: ms, trace: trail.trace, userId: String(user?.id || ''), userName: String(user?.name || user?.symbol || ''), details,
  });
}

/**
 * Сервер, занятый долгим счётом или ожиданием диска, не отвечает никому. Таймер
 * опаздывает ровно на это время. Больше двух минут — компьютер спал, а не завис.
 */
export function watchServerFreeze(everyMs = 500): () => void {
  let before = performance.now();
  let cpu = process.cpuUsage();
  const timer = setInterval(() => {
    const now = performance.now();
    const late = now - before - everyMs;
    const used = process.cpuUsage(cpu);
    if (late >= FREEZE_MS && late < 120_000) {
      const busy = Math.round((used.user + used.system) / 1000 / (late + everyMs) * 100);
      recordLog({
        kind: 'freeze', level: 'error', section: 'server', title: 'Сервер программы не отвечал', durationMs: late,
        details: {
          slow: [...running].map((t) => ({ name: t.route, ms: Math.round(now - t.startedAt) })).sort((a, b) => b.ms - a.ms).slice(0, 10),
          state: { 'Загрузка процессора программой, %': busy, 'Память, МБ': Math.round(process.memoryUsage().rss / 1048576) },
          note: busy < 30 ? 'Процессор был почти свободен: сервер ждал диск или сетевую папку.' : 'Процессор был занят: шёл долгий счёт.',
        },
      });
    }
    before = performance.now(); cpu = process.cpuUsage();
  }, everyMs);
  timer.unref();
  return () => clearInterval(timer);
}
