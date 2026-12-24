/**
 * Пароли: хеш, проверка и правила нового пароля — в одном месте.
 *
 * Хранится только хеш scrypt со своей солью:
 *   scrypt$<соль>$<хеш>                 — записи прежних версий (N=2^14, r=8, p=1);
 *   scrypt$<соль>$<хеш>$n15r8p3         — новые: параметры записаны рядом.
 * Прежние записи продолжают входить; новый формат человек получает при смене
 * пароля. Сами по себе хеши при входе не переписываются: рядом на той же базе
 * может работать прежняя версия, а она нового формата не понимает.
 *
 * Строка короче 191 знака намеренно: столько вмещает колонка MySQL.
 */
import crypto from 'node:crypto';

const PREFIX = 'scrypt$';
const LEGACY = { n: 14, r: 8, p: 1 };
/** N=2^15, r=8, p=3 — один из равнозначных наборов OWASP (Password Storage Cheat Sheet) */
const CURRENT = { n: 15, r: 8, p: 3 };
type Cost = typeof CURRENT;

// scrypt асинхронный: синхронный занимал бы единственный поток сервера на всё
// время счёта, и пока один человек входит, не отвечали бы остальные
const scrypt = (plain: string, salt: Buffer, length: number, cost: Cost) =>
  new Promise<Buffer>((resolve, reject) => crypto.scrypt(plain, salt, length,
    { N: 2 ** cost.n, r: cost.r, p: cost.p, maxmem: 256 * 2 ** cost.n * cost.r },
    (error, key) => (error ? reject(error) : resolve(key))));

export async function hashPassword(plain: string): Promise<string> {
  const salt = crypto.randomBytes(16);
  const hash = await scrypt(String(plain), salt, 32, CURRENT);
  return `${PREFIX}${salt.toString('hex')}$${hash.toString('hex')}$n${CURRENT.n}r${CURRENT.r}p${CURRENT.p}`;
}

/** Открытый пароль прежних версий: при входе не принимается (server/security.ts) */
export function isLegacyPassword(stored: string | null | undefined): boolean {
  return !!stored && !stored.startsWith(PREFIX);
}

function costOf(raw: string | undefined): Cost | null {
  if (raw === undefined) return LEGACY;
  const m = /^n(\d{2})r(\d{1,2})p(\d{1,2})$/.exec(raw);
  if (!m) return null;
  const cost = { n: Number(m[1]), r: Number(m[2]), p: Number(m[3]) };
  // Параметры пришли из базы: чужая запись не должна заставить сервер считать часами
  return cost.n >= 14 && cost.n <= 17 && cost.r >= 1 && cost.r <= 16 && cost.p >= 1 && cost.p <= 16 ? cost : null;
}

export async function verifyPassword(plain: string, stored: string | null | undefined): Promise<boolean> {
  // Открытый текст не принимается: его мог вписать любой, у кого есть база
  if (!stored || !stored.startsWith(PREFIX)) return false;
  const [, saltHex, hashHex, costRaw] = stored.split('$');
  const cost = costOf(costRaw);
  if (!cost || !/^[0-9a-f]{32,}$/i.test(saltHex || '') || !/^[0-9a-f]{64,128}$/i.test(hashHex || '')) return false;
  const expected = Buffer.from(hashHex, 'hex');
  const actual = await scrypt(String(plain), Buffer.from(saltHex, 'hex'), expected.length, cost);
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

export const MIN_PASSWORD_LENGTH = 8;
/** Владелец один и может всё: его пароль длиннее */
export const MIN_OWNER_PASSWORD_LENGTH = 10;
export const MAX_PASSWORD_LENGTH = 128;
const TRIVIAL = new Set(['12345678', '123456789', '1234567890', '87654321', '11223344', 'password', 'password1', 'qwertyui', 'qwerty123', 'qwertyuiop', '1q2w3e4r', 'йцукенгш', 'йцукен123', 'пароль123']);

/** Правила нового пароля. Текст отказа для человека или null, если пароль годится. */
export function checkNewPassword(password: unknown, symbol?: unknown, min = MIN_PASSWORD_LENGTH): string | null {
  if (typeof password !== 'string' || password.length < min) return `Пароль не короче ${min} символов.`;
  if (password.length > MAX_PASSWORD_LENGTH) return `Пароль не длиннее ${MAX_PASSWORD_LENGTH} символов.`;
  const low = password.trim().toLowerCase();
  if (!low) return 'Пароль не может состоять из одних пробелов.';
  if (symbol && low === String(symbol).trim().toLowerCase()) return 'Пароль не должен совпадать с логином.';
  if (/^(.)\1+$/u.test(low) || TRIVIAL.has(low)) return 'Слишком простой пароль. Придумайте другой.';
  return null;
}
