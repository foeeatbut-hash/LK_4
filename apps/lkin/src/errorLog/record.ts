/** Запись сбоя в окне: раздел, путь к сбою, склейка одинаковых */
import { sectionOfPath, sectionOfRoute } from '../../shared/errorLog/sections';
import type { LogDetails, LogKind, LogLevel } from '../../shared/errorLog/model';
import { scrubText } from '../../shared/errorLog/scrub';
import { getAuthSessionKey } from '../config/env';
import { useStore } from '../store/store';
import { Outbox, type WindowEntry } from './outbox';
import { here, step, stepsBefore, type Place } from './trail';

const SAME_MS = 60_000;
const id = () => crypto.randomUUID?.() || '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, (c) => (Number(c) ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (Number(c) / 4)))).toString(16));

const userId = () => String(useStore.getState().user?.id || '');
export const outbox = new Outbox({
  storage: localStorage, id: id(), ready: () => !!userId() && !!getAuthSessionKey(),
  send: async (entries) => (await fetch('/api/errors/report', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ entries }) })).ok,
});

export interface Happened {
  kind: LogKind; level?: LogLevel; title: string; details?: LogDetails; place?: Place; section?: string;
  route?: string; code?: string; durationMs?: number; trace?: string;
}
const seen = new Map<string, { at: number; entry: WindowEntry }>();

function windowState(): Record<string, string> {
  const memory = (performance as any).memory;
  return {
    'Размер окна': `${innerWidth}×${innerHeight}, масштаб ${Math.round(devicePixelRatio * 100)}%`,
    ...(memory ? { 'Память окна': `${Math.round(memory.usedJSHeapSize / 1048576)} из ${Math.round(memory.jsHeapSizeLimit / 1048576)} МБ` } : {}),
    'Работает': `${Math.round(performance.now() / 60_000)} мин`, 'Сеть': navigator.onLine ? 'есть' : 'нет', 'Браузер': navigator.userAgent.match(/(?:Edg|Chrome|Firefox|Version)\/[\d.]+/g)?.pop() || '',
    'Проект': String((useStore.getState().activeProject as any)?.name || 'не выбран'),
  };
}

export function happened(h: Happened): void {
  try {
    const place = h.place || here();
    const key = `${h.kind}|${place.section}|${h.title}|${h.route || ''}`;
    const now = Date.now();
    const before = seen.get(key);
    // Сбой при каждой перерисовке: одна запись с числом повторов, а не тысяча
    if (before && now - before.at < SAME_MS && h.kind !== 'report' && outbox.has(before.entry.id)) {
      before.entry.repeats = (before.entry.repeats || 1) + 1;
      return;
    }
    if (seen.size > 200) seen.clear();
    const { message, stack, ...rest } = h.details || {};
    const entry: WindowEntry = {
      id: id(), at: new Date(now).toISOString(), kind: h.kind, level: h.level || (h.kind === 'lag' ? 'warn' : 'error'),
      section: h.section || (place.section === '/login' ? 'login' : sectionOfPath(place.section)), title: scrubText(h.title, 400), userId: userId(),
      ...(h.route ? { route: h.route } : {}), ...(h.code ? { code: h.code } : {}), ...(h.durationMs ? { durationMs: Math.round(h.durationMs) } : {}), ...(h.trace ? { trace: h.trace } : {}),
      details: {
        ...rest, ...(message ? { message: scrubText(message, 6000) } : {}), ...(stack ? { stack: scrubText(stack, 8000) } : {}),
        from: place, ...(h.kind === 'action' ? {} : { steps: stepsBefore(now), state: windowState() }),
      },
    };
    seen.set(key, { at: now, entry });
    outbox.add(entry);
    if (h.kind === 'bug') step('error', h.title, { failed: true });
  } catch { /* запись о сбое не должна сама становиться сбоем */ }
}

/** Последний отказ сервера: экран обычно печатает его же в консоль, вторая запись не нужна */
let refused: { at: number; said: string; status: number } | null = null;
/** Строки, которые уже записаны в другом месте или говорят о том же второй раз */
const TWICE = new Set(['JS_ERROR', 'PROMISE', 'Network Stack', 'UI_CLICK', 'UI_FOCUS', 'System', 'Запрос']);

/** Единый вход журнала окна (store/logStore): ошибки консоли, экранов и запросов */
export function fromWindowLog(type: 'INFO' | 'WARN' | 'ERROR', context: string, message: string, stack?: string): void {
  if (TWICE.has(context)) return;
  if (context === 'UI_INPUT') { step('click', message); return; }
  if (context === 'Ответ') {
    if (type !== 'ERROR') return;
    // Сам отказ записал сервер, со всеми подробностями
    const [, status, , said] = message.match(/^(\d{3}) (.*?)(?: — ([\s\S]*))?$/) || [];
    refused = { at: Date.now(), said: said || (refused && Date.now() - refused.at < 500 ? refused.said : ''), status: Number(status) || 0 };
    if (said) step('message', `Сервер ответил ${status}: ${said}`, { failed: true });
    return;
  }
  if (type === 'INFO') return;
  if (context === 'Сбой запроса') {
    if (/abort/i.test(message) || leaving) return;
    const [, route, why] = message.match(/^(\S+ \S+?): ([\s\S]*)$/) || ['', '', message];
    happened({ kind: 'bug', title: `Нет ответа на запрос: ${why}`, route: route.split('?')[0], code: 'ERR_NETWORK', details: { message: why }, ...(here().action ? {} : { section: sectionOfRoute(route) }) });
    return;
  }
  if (refused && Date.now() - refused.at < 2000 && ((refused.said && message.includes(refused.said.slice(0, 60))) || message.includes(String(refused.status)))) return;
  const [head, ...rest] = message.split('\n');
  const trace = stack || rest.join('\n');
  // Предупреждение ничего не сломало: видно в журнале, в ошибки не попадает
  happened({
    kind: type === 'WARN' ? 'service' : 'bug', level: type === 'WARN' ? 'warn' : 'error', title: head.replace(/^(Критическая ошибка|Unhandled Rejection|Сбой интерфейса): /, ''),
    code: trace.match(/^(?:Uncaught )?([A-Z]\w*(?:Error|Exception))\b/)?.[1] || '', details: { message, stack: trace },
  });
}

/** Страницу закрывают: оборванные запросы — не сбой */
let leaving = false;
addEventListener('pagehide', () => { leaving = true; outbox.keep(); });
addEventListener('beforeunload', () => { leaving = true; setTimeout(() => { leaving = false; }, 2000); });
addEventListener('pageshow', () => { leaving = false; });
