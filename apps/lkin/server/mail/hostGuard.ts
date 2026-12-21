import dns from 'node:dns';
import net from 'node:net';
import { isForbiddenProbeAddress } from './discover.js';

/**
 * Адрес почтового сервера: только внешняя сеть.
 *
 * Раньше имя сервера проверялось один раз — при сохранении ящика и по кнопке
 * «Проверить». Синхронизация, наблюдение за входящими и отправка потом
 * разрешали имя заново сами (imapflow, nodemailer), уже без проверки. Сменив
 * DNS-запись после сохранения, соединение можно было направить на внутренний
 * адрес (C11). Теперь имя разрешаем мы, проверяем каждый адрес и подключаемся
 * по проверенному IP; имя сервера уходит в TLS как servername, поэтому
 * сертификат сверяется с ним, а не с IP.
 *
 * Исключения — список LKIN_MAIL_ALLOW_HOSTS (свой почтовый сервер в локальной
 * сети): такие имена передаются как есть.
 */

export type MailHostKind = 'IMAP' | 'SMTP';

export function allowlistedMailHosts(): Set<string> {
  return new Set(
    String(process.env.LKIN_MAIL_ALLOW_HOSTS || '')
      .split(',')
      .map((s) => s.trim().toLowerCase().replace(/^\[|\]$/g, ''))
      .filter(Boolean),
  );
}

export function isPrivateOrBlockedMailIp(address: string): boolean {
  if (isForbiddenProbeAddress(address)) return true;
  const a = address.toLowerCase().trim();
  if (/^f[cd][0-9a-f]{2}:/.test(a)) return true; // IPv6 ULA fc00::/7
  const v4 = a.startsWith('::ffff:') ? a.slice(7) : a;
  if (/^10\./.test(v4)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(v4)) return true;
  if (/^192\.168\./.test(v4)) return true;
  if (/^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(v4)) return true;
  return false;
}

const forbidden = (kind: MailHostKind) => `Адрес сервера ${kind} указывает на внутреннюю или запрещённую сеть`;

/** Чем разрешать имя — подменяется в проверках. */
export type Lookup = (host: string) => Promise<Array<{ address: string }>>;
const systemLookup: Lookup = (host) => dns.promises.lookup(host, { all: true });

/**
 * Проверенный адрес для соединения: `host` — IP (или имя из списка
 * исключений), `servername` — имя для TLS. Отказ — `error` с текстом для
 * человека.
 */
export interface PinnedHost { host: string; servername?: string; error?: string }

export async function pinMailHost(rawHost: string, kind: MailHostKind, lookup: Lookup = systemLookup): Promise<PinnedHost> {
  const host = String(rawHost || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return { host: '', error: `Укажите адрес сервера ${kind}` };
  if (allowlistedMailHosts().has(host)) return { host };
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    return { host, error: forbidden(kind) };
  }
  if (net.isIP(host)) return isPrivateOrBlockedMailIp(host) ? { host, error: forbidden(kind) } : { host };
  let dnsTimer: ReturnType<typeof setTimeout> | undefined;
  try {
    const records = await Promise.race([
      lookup(host),
      new Promise<never>((_, reject) => { dnsTimer = setTimeout(() => reject(new Error('DNS_TIMEOUT')), 5000); }),
    ]);
    if (!records.length) return { host, error: `Адрес сервера ${kind} не найден` };
    // Хоть один внутренний адрес — отказ: иначе выбор адреса решал бы случай
    if (records.some((r) => isPrivateOrBlockedMailIp(r.address))) return { host, error: forbidden(kind) };
    return { host: records[0].address, servername: host };
  } catch {
    return { host, error: `Не удалось определить адрес сервера ${kind}` };
  } finally {
    if (dnsTimer) clearTimeout(dnsTimer);
  }
}

/** Только проверка (для сохранения ящика): текст отказа или null. */
export async function validateMailHost(rawHost: string, kind: MailHostKind, lookup?: Lookup): Promise<string | null> {
  const pinned = await pinMailHost(rawHost, kind, lookup);
  return pinned.error || null;
}

/** Ошибка соединения с понятным текстом: её разбирают explainError/explainSmtp. */
export class MailHostRefused extends Error {
  constructor(message: string) { super(message); this.name = 'MailHostRefused'; }
}

/** То же, что pinMailHost, но отказ — исключение (для мест, где ждут connect()). */
export async function pinOrThrow(rawHost: string, kind: MailHostKind): Promise<{ host: string; servername?: string }> {
  const pinned = await pinMailHost(rawHost, kind);
  if (pinned.error) throw new MailHostRefused(pinned.error);
  return { host: pinned.host, ...(pinned.servername ? { servername: pinned.servername } : {}) };
}
