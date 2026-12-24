/**
 * Готовые администраторы при первом запуске.
 *
 * В папку LK-in можно положить program/first-admins.json (scripts/first-admins.ts): логины,
 * имена и хеши паролей. Самих паролей нет ни в файле, ни в коде, их знает только тот, кто
 * готовил папку. В каждую базу такой список вносится один раз: если профиль потом отключили
 * или удалили, следующий запуск его не вернёт. Людей, которые в базе уже есть, не меняет.
 */
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { ADMIN_FEATURES } from '../src/lib/permissions.js';

export const FIRST_ADMINS_FILE = 'first-admins.json';
export interface FirstAdmins { id: string; people: { symbol: string; name: string; password: string }[] }

export function readFirstAdmins(dir: string | undefined): FirstAdmins | null {
  if (!dir) return null;
  const file = path.join(dir, FIRST_ADMINS_FILE);
  if (!fs.existsSync(file)) return null;
  const list = JSON.parse(fs.readFileSync(file, 'utf8')) as FirstAdmins;
  const good = /^[0-9a-f-]{36}$/.test(list?.id) && Array.isArray(list.people) && list.people.length <= 20
    && list.people.every((p) => /^[\p{L}\p{N}._-]{3,64}$/u.test(p?.symbol) && typeof p.name === 'string' && !!p.name && /^scrypt\$[0-9a-f]{32}\$[0-9a-f]{64}\$n\d\dr\dp\d$/.test(p.password));
  if (!good) throw new Error(`${FIRST_ADMINS_FILE} записан с ошибкой`);
  return list;
}

/** Возвращает логины, которые появились в базе сейчас. */
export async function seedFirstAdmins(client: any, list: FirstAdmins): Promise<string[]> {
  const mark = `lk.first.admins.${list.id}`;
  if (await client.appSetting.findUnique({ where: { id: mark } })) return [];
  const taken = new Set((await client.user.findMany({ select: { symbol: true } })).map((u: any) => String(u.symbol).toLowerCase()));
  const people = list.people.filter((p) => !taken.has(p.symbol.toLowerCase()));
  const permissions = JSON.stringify(Object.fromEntries(ADMIN_FEATURES.map((f) => [f.id, { enabled: true, until: null }])));
  try {
    // Отметка и профили — вместе: второй компьютер, запущенный в ту же минуту, упрётся в отметку
    await client.$transaction([
      client.appSetting.create({ data: { id: mark, key: mark, value: new Date().toISOString() } }),
      ...people.map((p) => client.user.create({ data: { id: randomUUID(), symbol: p.symbol, name: p.name, password: p.password, role: 'ADMIN', permissions, isActive: true } })),
    ]);
  } catch (e: any) {
    if (e?.code === 'P2002') return [];
    throw e;
  }
  return people.map((p) => p.symbol);
}
