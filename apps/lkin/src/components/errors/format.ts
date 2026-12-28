import { KIND_TITLES, type LogKind, type LogStep } from '../../../shared/errorLog/model';
import { explain } from '../../../shared/errorLog/explain';
import { COMMON_SECTIONS, sectionOfPath, sectionTitle } from '../../../shared/errorLog/sections';
import { SECTIONS } from '../../workspace/sections';
import type { LogFull, LogRow } from './api';

export const TONES: Record<LogKind, 'rose' | 'amber' | 'sky' | 'slate'> = { bug: 'rose', freeze: 'rose', lag: 'amber', refusal: 'slate', report: 'sky', action: 'slate', service: 'slate' };

/** Имена программ по адресу раздела: те же, что в «Пуске» */
const programs = (): Record<string, string> => Object.fromEntries(SECTIONS.filter((s) => !s.fileOnly).map((s) => [sectionOfPath(s.path), s.title]));
export const titleOf = (section: string): string => sectionTitle(section, programs());

/** Все разделы: сначала общие, потом каждая программа; незнакомые из базы — в конце */
export function allSections(found: string[]): string[] {
  const known = [...Object.keys(COMMON_SECTIONS), ...SECTIONS.filter((s) => !s.fileOnly).map((s) => sectionOfPath(s.path))];
  return [...new Set([...known, ...found])];
}

const two = (n: number) => String(n).padStart(2, '0');
export function when(iso: string, exact = false): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const time = `${two(d.getHours())}:${two(d.getMinutes())}${exact ? `:${two(d.getSeconds())}` : ''}`;
  return new Date().toDateString() === d.toDateString() ? (exact ? time : `сегодня, ${time}`) : `${two(d.getDate())}.${two(d.getMonth() + 1)}${exact || d.getFullYear() !== new Date().getFullYear() ? `.${d.getFullYear()}` : ''}, ${time}`;
}
export const lasted = (ms: number): string => (ms < 1000 ? `${ms} мс` : `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0).replace('.', ',')} с`);

export const STEP_WORDS: Record<LogStep['what'], string> = { click: 'Человек', open: 'Окно', request: 'Запрос', db: 'База', log: 'Сервер', message: 'Ответ', error: 'Ошибка' };

export const explainLog = (log: LogFull) => explain({ kind: log.kind, code: log.code, status: log.status, message: log.details.message || log.title, route: log.route, durationMs: log.durationMs, section: log.section });

/** Откуда и куда: где нажали, куда ушёл запрос, где сломалось */
export function pathOf(log: LogRow & Partial<Pick<LogFull, 'details'>>): string[] {
  const from = log.details?.from;
  return [
    from?.window ? `${from.window}${from.action ? `: ${from.action}` : ''}` : titleOf(log.section),
    ...(log.route ? [log.route] : []),
    ...(log.source === 'server' && log.code && /^P\d{4}$|^DB_/.test(log.code) ? ['База данных'] : []),
  ];
}

const stepLine = (s: LogStep) => `${s.t >= 0 ? '+' : '−'}${lasted(Math.abs(s.t))}  ${STEP_WORDS[s.what]}: ${s.text}${s.ms ? ` (${lasted(s.ms)})` : ''}${s.failed ? '  ✗' : ''}`;

/** Запись целиком одним текстом: вставить в письмо или в задачу разработчику */
export function asText(log: LogFull, linked: LogFull[] = []): string {
  const one = (l: LogFull): string => {
    const d = l.details; const why = explainLog(l);
    return [
      `${KIND_TITLES[l.kind]}: ${l.title}`,
      `Раздел: ${titleOf(l.section)} · записал ${l.source === 'server' ? 'сервер' : 'окно'} · версия ${l.version}`,
      `Когда: ${when(l.at, true)} · ${l.userName || 'без входа'} · компьютер ${l.computer}${l.repeats > 1 ? ` · повторов ${l.repeats}` : ''}`,
      `Путь: ${pathOf(l).join(' → ')}${l.status ? ` · ответ ${l.status}` : ''}${l.code ? ` · код ${l.code}` : ''}${l.durationMs ? ` · ${lasted(l.durationMs)}` : ''}`,
      `Что произошло: ${why.what}`, `Что проверить: ${why.check}`,
      d.message && `\nТекст ошибки:\n${d.message}`,
      d.slow?.length && `\nЧто заняло время:\n${d.slow.map((s) => `${lasted(s.ms)}  ${s.name}`).join('\n')}`,
      d.steps?.length && `\nШаги:\n${d.steps.map(stepLine).join('\n')}`,
      d.request && `\nЗапрос:\n${JSON.stringify(d.request, null, 1)}`,
      d.stack && `\nСтек:\n${d.stack}`,
      d.state && `\nСостояние: ${Object.entries(d.state).map(([k, v]) => `${k}: ${v}`).join('; ')}`,
      d.note && `\n${d.note}`,
    ].filter(Boolean).join('\n');
  };
  return [log, ...linked].map(one).join('\n\n────────\n\n');
}
