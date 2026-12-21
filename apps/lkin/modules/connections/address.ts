/**
 * Какие адреса программе открыты: проверка уже РАЗРЕШЁННОГО имени.
 *
 * Имя из объявления проверяется по тому, во что оно превратилось (DNS), а не
 * по написанному: имя `api.example.com`, которое хозяин домена направил на
 * 127.0.0.1 или на облачный адрес метаданных, не должно открыть то, что
 * человек не разрешал. Подключаться затем нужно именно к проверенному адресу
 * (см. electron/moduleNet.ts), иначе между проверкой и подключением имя
 * успеет получить другой адрес.
 */
import { BlockList, isIP } from 'node:net';
import { explicitInternal, parseOrigin, type NetConnection } from './model';

const list = (subnets: Array<[string, number, 'ipv4' | 'ipv6']>) => {
  const out = new BlockList();
  for (const [net, prefix, family] of subnets) out.addSubnet(net, prefix, family);
  return out;
};
/** Не открывается никогда: «этот компьютер» как адрес назначения, метаданные облака, широковещание, группы */
const BLOCKED = list([['0.0.0.0', 8, 'ipv4'], ['169.254.0.0', 16, 'ipv4'], ['224.0.0.0', 4, 'ipv4'], ['240.0.0.0', 4, 'ipv4'],
  ['::', 96, 'ipv6'], ['fe80::', 10, 'ipv6'], ['ff00::', 8, 'ipv6'],
  // Туннели, в которые упакован чужой IPv4-адрес (6to4 и Teredo): проверить, куда они выйдут, нельзя
  ['2002::', 16, 'ipv6'], ['2001::', 32, 'ipv6'],
  // NAT64 для своей сети (RFC 8215): где в нём IPv4 — решает сеть, проверить нельзя
  ['64:ff9b:1::', 48, 'ipv6']]);
const LOOPBACK = list([['127.0.0.0', 8, 'ipv4'], ['::1', 128, 'ipv6']]);
const PRIVATE = list([['10.0.0.0', 8, 'ipv4'], ['172.16.0.0', 12, 'ipv4'], ['192.168.0.0', 16, 'ipv4'], ['100.64.0.0', 10, 'ipv4'], ['192.0.0.0', 24, 'ipv4'], ['198.18.0.0', 15, 'ipv4'],
  ['fc00::', 7, 'ipv6'], ['fec0::', 10, 'ipv6']]);

export type AddressClass = 'public' | 'loopback' | 'private' | 'blocked';

/** `::ffff:10.0.0.1` и `::ffff:a00:1` — это IPv4-адрес в обёртке: проверяется он, а не обёртка */
export function unwrapMapped(ip: string): string {
  const lower = ip.toLowerCase();
  const dotted = lower.match(/^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (dotted) return dotted[1];
  const hex = lower.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (hex) {
    const hi = parseInt(hex[1], 16), lo = parseInt(hex[2], 16);
    return `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
  }
  return ip;
}

/** IPv6-адрес → 16 байт; null — не IPv6 */
function ipv6Bytes(ip: string): number[] | null {
  if (isIP(ip) !== 6) return null;
  let text = ip.toLowerCase().split('%')[0];
  // Хвост IPv4 (`::ffff:0:10.0.0.1`) — в две шестнадцатеричные группы
  const v4 = text.match(/(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4) text = text.slice(0, -v4[0].length) + `${((+v4[1] << 8) | +v4[2]).toString(16)}:${((+v4[3] << 8) | +v4[4]).toString(16)}`;
  const [head, tail] = text.includes('::') ? text.split('::') : [text, null];
  const h = head ? head.split(':') : [], t = tail ? tail.split(':') : [];
  const groups = tail === null ? h : [...h, ...Array(8 - h.length - t.length).fill('0'), ...t];
  if (groups.length !== 8) return null;
  return groups.flatMap((g) => { const n = parseInt(g || '0', 16); return [n >> 8, n & 255]; });
}

/**
 * IPv4, упакованный в IPv6 так, что шлюз сети выведет его наружу как есть: NAT64 `64:ff9b::/96` и SIIT
 * `::ffff:0:0:0/96`. Проверяется вложенный адрес: `64:ff9b::7f00:1` — это 127.0.0.1, а не «частный адрес» (M9).
 * Подключаться при этом надо к исходному адресу (в сети только с IPv6 голый IPv4 не дойдёт), поэтому это отдельно от `unwrapMapped`.
 */
export function embeddedIPv4(ip: string): string | null {
  const b = ipv6Bytes(ip);
  if (!b) return null;
  const nat64 = b[0] === 0 && b[1] === 0x64 && b[2] === 0xff && b[3] === 0x9b && b.slice(4, 12).every((x) => x === 0);
  const siit = b.slice(0, 8).every((x) => x === 0) && b[8] === 0xff && b[9] === 0xff && b[10] === 0 && b[11] === 0;
  return nat64 || siit ? b.slice(12).join('.') : null;
}

export function addressClass(raw: string): AddressClass {
  const ip = embeddedIPv4(raw) ?? unwrapMapped(raw);
  const family = isIP(ip);
  if (!family) return 'blocked';
  const kind = family === 4 ? 'ipv4' : 'ipv6';
  // Петля проверяется первой: ::1 лежит внутри ::/96, но это обычный loopback, а не «адрес-обёртка»
  if (LOOPBACK.check(ip, kind)) return 'loopback';
  if (BLOCKED.check(ip, kind)) return 'blocked';
  if (PRIVATE.check(ip, kind)) return 'private';
  return 'public';
}

/**
 * Можно ли подключаться к адресу, в который разрешилось имя из объявления.
 * Публичный — можно; loopback и внутренние — только если объявление само
 * сказало об этом (адрес-литерал, `localhost`, флаг `internal`).
 */
export function addressAllowed(decl: NetConnection, address: string): boolean {
  const cls = addressClass(address);
  if (cls === 'blocked') return false;
  if (cls === 'public') return true;
  const target = parseOrigin(decl.kind, decl.url);
  if (!target || !explicitInternal(decl)) return false;
  // `localhost` открывает только петлю, а не всю внутреннюю сеть
  if (target.host === 'localhost') return cls === 'loopback';
  // Литерал открывает ровно себя: проверка имени ниже не даст подменить его другим адресом
  if (isIP(target.host)) return unwrapMapped(target.host) === unwrapMapped(address);
  return true;
}

/** Результат разрешения имени: адреса, которые можно использовать, либо причина отказа */
export async function pickAddress(decl: NetConnection, lookup: (host: string) => Promise<string[]>): Promise<{ address: string; family: 4 | 6 } | null> {
  const target = parseOrigin(decl.kind, decl.url);
  if (!target) return null;
  const addresses = isIP(target.host) ? [target.host] : await lookup(target.host);
  // Все адреса имени обязаны быть допустимыми: иначе имя с одним внутренним адресом среди публичных обошло бы проверку при смене порядка
  if (!addresses.length || !addresses.every(a => addressAllowed(decl, a))) return null;
  const address = unwrapMapped(addresses[0]);
  return { address, family: isIP(address) === 6 ? 6 : 4 };
}
