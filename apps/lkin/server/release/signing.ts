/**
 * Подпись версий программы (Ed25519).
 *
 * Пароль общей базы есть на каждом рабочем месте, поэтому положить в базу файл может любой,
 * кто до него доберётся. Хеш от подмены не защищает: подменят и его. Защищает подпись: её
 * ставит закрытый ключ, который лежит только у администратора и зашифрован паролем.
 * Рабочее место помнит открытую половину и чужому не верит.
 *
 * Подписывается сама строка, как она лежит в базе, а не разобранный объект: иначе двум
 * версиям программы пришлось бы одинаково собирать JSON.
 */
import crypto from 'node:crypto';

export type SignedKind = 'manifest' | 'head';
const prefix = (kind: SignedKind) => `LKIN-${kind.toUpperCase()}-1\n`;

export interface SigningKey { publicKey: string; privateKey: crypto.KeyObject }

export function createSigningKey(): SigningKey {
  const pair = crypto.generateKeyPairSync('ed25519');
  return { publicKey: publicText(pair.publicKey), privateKey: pair.privateKey };
}

const publicText = (key: crypto.KeyObject) => key.export({ type: 'spki', format: 'der' }).toString('base64');

export function sign(kind: SignedKind, payload: string, key: crypto.KeyObject): string {
  return crypto.sign(null, Buffer.from(prefix(kind) + payload, 'utf8'), key).toString('base64');
}

export function verify(kind: SignedKind, payload: string, signature: string, trusted: readonly string[]): boolean {
  const data = Buffer.from(prefix(kind) + payload, 'utf8');
  let mark: Buffer;
  try { mark = Buffer.from(signature, 'base64'); } catch { return false; }
  if (mark.length !== 64) return false;
  return trusted.some((text) => {
    try {
      const key = crypto.createPublicKey({ key: Buffer.from(text, 'base64'), type: 'spki', format: 'der' });
      return key.asymmetricKeyType === 'ed25519' && crypto.verify(null, data, key, mark);
    } catch { return false; }
  });
}

/** Без 0/O и 1/I: код диктуют по телефону */
const LETTERS = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const CODE_LENGTH = 16;

/** Код ключа: 80 бит отпечатка, четыре группы по четыре знака. Подобрать ключ с тем же кодом нельзя. */
export function keyCode(publicKey: string): string {
  const hash = crypto.createHash('sha256').update('LKIN-KEY-1\n').update(Buffer.from(publicKey, 'base64')).digest();
  let bits = 0, value = 0, out = '';
  for (const byte of hash) {
    value = (value << 8) | byte; bits += 8;
    while (bits >= 5 && out.length < CODE_LENGTH) { out += LETTERS[(value >>> (bits - 5)) & 31]; bits -= 5; }
    value &= (1 << bits) - 1;
    if (out.length >= CODE_LENGTH) break;
  }
  return out.match(/.{4}/g)!.join('-');
}

export const sameCode = (typed: string, publicKey: string): boolean =>
  typed.toUpperCase().replace(/[^0-9A-Z]/g, '') === keyCode(publicKey).replace(/-/g, '');

/** Зашифрованный ключ: файл на компьютере администратора и его же копия на флешке */
export interface LockedKey { v: 1; type: 'lkin-release-key'; publicKey: string; salt: string; iv: string; tag: string; data: string }

export const MIN_KEY_PASSWORD = 10;
const COST = { N: 1 << 16, r: 8, p: 1, maxmem: 128 * 1024 * 1024 };
const derive = (password: string, salt: Buffer) => new Promise<Buffer>((resolve, reject) =>
  crypto.scrypt(password.normalize('NFKC'), salt, 32, COST, (error, key) => (error ? reject(error) : resolve(key))));

export async function lockKey(key: SigningKey, password: string): Promise<LockedKey> {
  if (password.length < MIN_KEY_PASSWORD) throw new Error(`Пароль ключа — не короче ${MIN_KEY_PASSWORD} знаков.`);
  const salt = crypto.randomBytes(16), iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', await derive(password, salt), iv);
  cipher.setAAD(Buffer.from(key.publicKey));
  const data = Buffer.concat([cipher.update(key.privateKey.export({ type: 'pkcs8', format: 'der' })), cipher.final()]);
  return { v: 1, type: 'lkin-release-key', publicKey: key.publicKey, salt: salt.toString('base64'), iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: data.toString('base64') };
}

export function readLockedKey(raw: unknown): LockedKey {
  const k = raw as LockedKey;
  if (!k || k.v !== 1 || k.type !== 'lkin-release-key' || ![k.publicKey, k.salt, k.iv, k.tag, k.data].every((x) => typeof x === 'string' && x.length < 4096))
    throw new Error('Это не файл ключа обновлений LK-in.');
  return { v: 1, type: k.type, publicKey: k.publicKey, salt: k.salt, iv: k.iv, tag: k.tag, data: k.data };
}

export async function unlockKey(locked: LockedKey, password: string): Promise<SigningKey> {
  const secret = await derive(password, Buffer.from(locked.salt, 'base64'));
  try {
    const plain = crypto.createDecipheriv('aes-256-gcm', secret, Buffer.from(locked.iv, 'base64'));
    plain.setAAD(Buffer.from(locked.publicKey));
    plain.setAuthTag(Buffer.from(locked.tag, 'base64'));
    const der = Buffer.concat([plain.update(Buffer.from(locked.data, 'base64')), plain.final()]);
    const privateKey = crypto.createPrivateKey({ key: der, type: 'pkcs8', format: 'der' });
    if (publicText(crypto.createPublicKey(privateKey)) !== locked.publicKey) throw new Error();
    return { publicKey: locked.publicKey, privateKey };
  } catch { throw new Error('Пароль ключа не подошёл.'); }
}
