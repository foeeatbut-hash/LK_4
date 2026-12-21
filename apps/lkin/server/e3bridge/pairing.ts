import crypto from 'node:crypto';
import { getPrisma, onDatabaseSwapped } from '../context.js';
import { ensureTables, getDialect, type Col, type Dialect, type TableSpec } from '../ddl.js';
import { clientDialect } from '../schemaRuntime.js';

export const PAIR_CODE_TTL_MS = 10 * 60_000;
const CODE_LEN = 8;
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export interface BridgeTokenRecord { id: string; userId: string; machine: string; createdAt: string; lastSeenAt: string; revokedAt: string | null }
export interface BridgeTokenSummary { id: string; machine: string; createdAt: string; lastSeenAt: string }

const txt = (name: string, extra: Partial<Col> = {}): Col => ({ name, kind: 'text', ...extra });
const time = (name: string, notNull = true): Col => ({ name, kind: 'time', notNull, ...(notNull ? { def: 'now' as const } : {}) });

export const E3_BRIDGE_TOKEN_TABLE: TableSpec = {
  table: 'E3BridgeToken',
  cols: [
    txt('id', { pk: true, indexed: true }), txt('userId', { notNull: true, indexed: true }),
    txt('machine', { notNull: true, def: '' }), txt('tokenHash', { notNull: true, indexed: true }),
    time('createdAt', true), time('lastSeenAt', true), time('revokedAt', false),
  ],
  indexes: [
    { name: 'E3BridgeToken_tokenHash_key', cols: ['tokenHash'], unique: true },
    { name: 'E3BridgeToken_userId_idx', cols: ['userId'] },
  ],
};

const pendingCodes = new Map<string, { userId: string; expiresAt: number }>();
const memTokens = new Map<string, BridgeTokenRecord & { tokenHash: string }>();
let ready = false;
onDatabaseSwapped(() => { ready = false; });

const q = (d: Dialect, id: string) => (d === 'mysql' ? `\`${id}\`` : `"${id}"`);
const ph = (d: Dialect, i: number) => (d === 'postgresql' ? `$${i}` : '?');
const sha256 = (s: string) => crypto.createHash('sha256').update(s, 'utf8').digest('hex');
const iso = (v: unknown) => (!v ? '' : v instanceof Date ? v.toISOString() : String(v));

async function ensure(prisma: any): Promise<Dialect> {
  const d = clientDialect(prisma, getDialect());
  if (!ready) {
    const err = await ensureTables(prisma, [E3_BRIDGE_TOKEN_TABLE]);
    if (err) throw new Error(`Ошибка таблицы E3BridgeToken: ${err}`);
    ready = true;
  }
  return d;
}

function pruneCodes(now = Date.now()): void {
  for (const [k, v] of pendingCodes) if (v.expiresAt <= now) pendingCodes.delete(k);
}

function genCode(): string {
  const b = crypto.randomBytes(CODE_LEN);
  let out = '';
  for (let i = 0; i < CODE_LEN; i++) out += ALPHABET[b[i] % ALPHABET.length];
  return out;
}

export function issuePairCode(userId: string, ttlMs = PAIR_CODE_TTL_MS): { code: string; expiresAt: string } {
  pruneCodes();
  let code = genCode();
  while (pendingCodes.has(code)) code = genCode();
  const expiresAt = Date.now() + ttlMs;
  pendingCodes.set(code, { userId, expiresAt });
  return { code, expiresAt: new Date(expiresAt).toISOString() };
}

export type ExchangeResult =
  | { ok: true; token: string; tokenId: string; userId: string; machine: string }
  | { ok: false; code: string; message: string };

export async function exchangePairCode(rawCode: unknown, rawMachine: unknown): Promise<ExchangeResult> {
  pruneCodes();
  const code = typeof rawCode === 'string' ? rawCode.replace(/[\s-]+/g, '').toUpperCase() : '';
  const machine = typeof rawMachine === 'string' ? rawMachine.trim() : '';
  if (code.length !== CODE_LEN) return { ok: false, code: 'INVALID_CODE', message: 'Код привязки должен состоять из 8 знаков' };
  if (!machine || machine.length > 128) return { ok: false, code: 'INVALID_MACHINE', message: 'Укажите имя компьютера (до 128 знаков)' };

  const item = pendingCodes.get(code);
  if (!item || item.expiresAt <= Date.now()) {
    pendingCodes.delete(code);
    return { ok: false, code: 'CODE_EXPIRED', message: 'Код привязки недействителен или просрочен' };
  }
  pendingCodes.delete(code);

  const token = crypto.randomBytes(32).toString('hex');
  const tokenHash = sha256(token);
  const id = crypto.randomUUID();
  const now = new Date().toISOString();

  const prisma = getPrisma();
  if (prisma?.$executeRawUnsafe) {
    const d = await ensure(prisma);
    await prisma.$executeRawUnsafe(
      `INSERT INTO ${q(d, 'E3BridgeToken')} (${['id', 'userId', 'machine', 'tokenHash', 'createdAt', 'lastSeenAt', 'revokedAt'].map((c) => q(d, c)).join(', ')}) VALUES (${ph(d, 1)}, ${ph(d, 2)}, ${ph(d, 3)}, ${ph(d, 4)}, ${ph(d, 5)}, ${ph(d, 6)}, NULL)`,
      id, item.userId, machine, tokenHash, now, now,
    );
  } else {
    memTokens.set(id, { id, userId: item.userId, machine, tokenHash, createdAt: now, lastSeenAt: now, revokedAt: null });
  }
  return { ok: true, token, tokenId: id, userId: item.userId, machine };
}

export async function verifyBridgeToken(rawToken: string): Promise<BridgeTokenRecord | null> {
  const token = String(rawToken || '').trim();
  if (token.length < 32 || token.length > 256) return null;
  const tokenHash = sha256(token);
  const prisma = getPrisma();
  if (prisma?.$queryRawUnsafe) {
    const d = await ensure(prisma);
    const rows: any[] = await prisma.$queryRawUnsafe(
      `SELECT ${['id', 'userId', 'machine', 'createdAt', 'lastSeenAt', 'revokedAt'].map((c) => q(d, c)).join(', ')} FROM ${q(d, 'E3BridgeToken')} WHERE ${q(d, 'tokenHash')} = ${ph(d, 1)} AND ${q(d, 'revokedAt')} IS NULL`,
      tokenHash,
    );
    const r = rows[0];
    return r ? { id: String(r.id), userId: String(r.userId), machine: String(r.machine), createdAt: iso(r.createdAt), lastSeenAt: iso(r.lastSeenAt), revokedAt: null } : null;
  }
  for (const t of memTokens.values()) if (t.tokenHash === tokenHash && !t.revokedAt) return { id: t.id, userId: t.userId, machine: t.machine, createdAt: t.createdAt, lastSeenAt: t.lastSeenAt, revokedAt: null };
  return null;
}

export async function touchBridgeToken(tokenId: string): Promise<void> {
  const now = new Date().toISOString();
  const prisma = getPrisma();
  if (prisma?.$executeRawUnsafe) {
    const d = await ensure(prisma);
    await prisma.$executeRawUnsafe(`UPDATE ${q(d, 'E3BridgeToken')} SET ${q(d, 'lastSeenAt')} = ${ph(d, 1)} WHERE ${q(d, 'id')} = ${ph(d, 2)}`, now, tokenId);
    return;
  }
  const t = memTokens.get(tokenId);
  if (t) t.lastSeenAt = now;
}

export async function listUserBridges(userId: string): Promise<BridgeTokenSummary[]> {
  const prisma = getPrisma();
  if (prisma?.$queryRawUnsafe) {
    const d = await ensure(prisma);
    const rows: any[] = await prisma.$queryRawUnsafe(
      `SELECT ${['id', 'machine', 'createdAt', 'lastSeenAt'].map((c) => q(d, c)).join(', ')} FROM ${q(d, 'E3BridgeToken')} WHERE ${q(d, 'userId')} = ${ph(d, 1)} AND ${q(d, 'revokedAt')} IS NULL ORDER BY ${q(d, 'lastSeenAt')} DESC`,
      userId,
    );
    return rows.map((r) => ({ id: String(r.id), machine: String(r.machine), createdAt: iso(r.createdAt), lastSeenAt: iso(r.lastSeenAt) }));
  }
  return [...memTokens.values()].filter((t) => t.userId === userId && !t.revokedAt).map(({ id, machine, createdAt, lastSeenAt }) => ({ id, machine, createdAt, lastSeenAt }));
}

export async function revokeBridgeToken(userId: string, tokenId: string): Promise<{ revoked: boolean; machine?: string }> {
  const now = new Date().toISOString();
  const prisma = getPrisma();
  if (prisma?.$queryRawUnsafe && prisma?.$executeRawUnsafe) {
    const d = await ensure(prisma);
    const rows: any[] = await prisma.$queryRawUnsafe(
      `SELECT ${q(d, 'id')}, ${q(d, 'machine')} FROM ${q(d, 'E3BridgeToken')} WHERE ${q(d, 'id')} = ${ph(d, 1)} AND ${q(d, 'userId')} = ${ph(d, 2)} AND ${q(d, 'revokedAt')} IS NULL`,
      tokenId, userId,
    );
    if (!rows[0]) return { revoked: false };
    await prisma.$executeRawUnsafe(
      `UPDATE ${q(d, 'E3BridgeToken')} SET ${q(d, 'revokedAt')} = ${ph(d, 1)} WHERE ${q(d, 'id')} = ${ph(d, 2)} AND ${q(d, 'userId')} = ${ph(d, 3)}`,
      now, tokenId, userId,
    );
    return { revoked: true, machine: String(rows[0].machine) };
  }
  const t = memTokens.get(tokenId);
  if (!t || t.userId !== userId || t.revokedAt) return { revoked: false };
  t.revokedAt = now;
  return { revoked: true, machine: t.machine };
}
