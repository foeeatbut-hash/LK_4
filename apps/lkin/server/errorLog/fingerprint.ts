/**
 * Отпечаток сбоя: одинаковые сбои с разных компьютеров и версий складываются в одну строку.
 *
 * Всё, что меняется от раза к разу, — числа, имена в кавычках, номера записей, строка
 * в файле — из отпечатка убрано; остаётся вид, раздел, код, суть текста и место в коде.
 */
import { createHash } from 'node:crypto';
import type { LogEntry } from '../../shared/errorLog/model';

export const plainText = (text: string): string => text
  .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '#')
  .replace(/«[^»]*»|"[^"]*"|'[^']*'|`[^`]*`/g, '…')
  .replace(/https?:\/\/\S+|[a-z]:\\[^\s]+|\/[^\s:]+\/[^\s:]+/gi, '…')
  .replace(/\S*\d\S*/g, '#').replace(/\s+/g, ' ').trim().slice(0, 200);

/** Верхний кадр нашего кода; имена собранных файлов меняются с каждой версией, поэтому остаётся функция */
export function topFrame(stack = ''): string {
  for (const line of stack.split('\n')) {
    const at = line.trim();
    if (!/^at /.test(at) && !/@.*:\d+:\d+$/.test(at)) continue;
    if (/node_modules|node:|<anonymous>$/.test(at)) continue;
    return at.replace(/^at (async )?/, '').split(/ \(|@/)[0].replace(/https?:\/\/\S+|\S*[\\/]/g, '').replace(/[-.][\w-]{8}\.js.*$|:\d+(:\d+)?/g, '').slice(0, 80);
  }
  return '';
}

/** Адрес без номеров записей */
export const routeShape = (route: string): string => route.replace(/\/(?=[^/]*\d)[^/?]{6,}/g, '/:id').replace(/\?.*$/, '');

export function fingerprintOf(e: Omit<LogEntry, 'fingerprint' | 'id' | 'at'>): string {
  const slow = e.kind === 'lag' || e.kind === 'freeze';
  const about = slow
    // У одного и того же тормоза время разное, поэтому главное — где и что его вызвало
    ? [e.source, routeShape(e.route), e.route ? '' : e.details.slow?.[0]?.name || plainText(e.title)]
    : [e.code, e.status && e.status !== 500 ? e.status : '', plainText(e.details.message || e.title), routeShape(e.route), topFrame(e.details.stack)];
  // Слова сотрудника — всегда отдельная строка
  if (e.kind === 'report') about.push(e.trace, e.title, e.userId);
  return createHash('sha1').update(JSON.stringify([e.kind, e.section, ...about])).digest('hex');
}
