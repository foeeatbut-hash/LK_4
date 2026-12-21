import { randomBytes, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  decodeActor,
  IDEMPOTENCY_MAX_ENTRIES,
  IDEMPOTENCY_TTL_MS,
  type ActorRef,
  type ServiceDirection,
} from '@veza/core';

export interface KeySlot {
  current: string;
  previous?: string;
  previousUntil?: string;
}

export interface ServiceKeysData {
  lkoutToLkin: KeySlot;
  lkinToLkout: KeySlot;
}

export interface ServiceKeyStore {
  getOutgoingKey(direction: ServiceDirection): string;
  verifyIncomingKey(direction: ServiceDirection, candidate: string | undefined, nowMs?: number): boolean;
  reload(): void;
}

function generateKey(): string {
  return randomBytes(32).toString('base64url');
}

// Сравнение ключей за постоянное время защищает от подбора по задержке ответа.
export function safeKeyEqual(a: string, b: string): boolean {
  if (!a || !b) return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

function slotFor(data: ServiceKeysData, direction: ServiceDirection): KeySlot {
  return direction === 'lkout_to_lkin' ? data.lkoutToLkin : data.lkinToLkout;
}

function envNameFor(direction: ServiceDirection): string {
  return direction === 'lkout_to_lkin' ? 'LKOUT_TO_LKIN_KEY' : 'LKIN_TO_LKOUT_KEY';
}

export function createServiceKeyStore(dataDir: string, keysFilePath?: string): ServiceKeyStore {
  const filePath = path.resolve(keysFilePath || process.env.SERVICE_KEYS_FILE || path.join(dataDir, 'service-keys.json'));
  let cached: ServiceKeysData | null = null;

  function load(): ServiceKeysData {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    let fileData: ServiceKeysData;
    if (fs.existsSync(filePath)) {
      fileData = JSON.parse(fs.readFileSync(filePath, 'utf8')) as ServiceKeysData;
    } else {
      fileData = {
        lkoutToLkin: { current: generateKey() },
        lkinToLkout: { current: generateKey() },
      };
      const tmp = `${filePath}.tmp.${process.pid}`;
      fs.writeFileSync(tmp, JSON.stringify(fileData, null, 2), { encoding: 'utf8', mode: 0o600 });
      fs.renameSync(tmp, filePath);
    }
    const mergeEnv = (dir: ServiceDirection, slot: KeySlot): KeySlot => {
      const envKey = process.env[envNameFor(dir)]?.trim();
      const envPrev = process.env[`${envNameFor(dir)}_PREVIOUS`]?.trim();
      const envUntil = process.env[`${envNameFor(dir)}_PREVIOUS_UNTIL`]?.trim();
      return {
        current: envKey || slot.current,
        previous: envPrev || slot.previous,
        previousUntil: envUntil || slot.previousUntil,
      };
    };
    cached = {
      lkoutToLkin: mergeEnv('lkout_to_lkin', fileData.lkoutToLkin),
      lkinToLkout: mergeEnv('lkin_to_lkout', fileData.lkinToLkout),
    };
    return cached;
  }

  function ensureLoaded(): ServiceKeysData {
    return cached ?? load();
  }

  return {
    reload() {
      load();
    },
    getOutgoingKey(direction: ServiceDirection): string {
      return slotFor(ensureLoaded(), direction).current;
    },
    verifyIncomingKey(direction: ServiceDirection, candidate: string | undefined, nowMs = Date.now()): boolean {
      if (!candidate) return false;
      const slot = slotFor(ensureLoaded(), direction);
      if (safeKeyEqual(candidate, slot.current)) return true;
      if (slot.previous) {
        const untilMs = slot.previousUntil ? Date.parse(slot.previousUntil) : Number.POSITIVE_INFINITY;
        if (!Number.isNaN(untilMs) && nowMs <= untilMs && safeKeyEqual(candidate, slot.previous)) {
          return true;
        }
      }
      return false;
    },
  };
}

function normalizeIp(raw: string | undefined): string {
  const ip = (raw ?? '').trim();
  if (ip.startsWith('::ffff:')) return ip.slice(7);
  return ip;
}

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let num = 0;
  for (const part of parts) {
    if (!/^\d+$/.test(part)) return null;
    const n = Number(part);
    if (n < 0 || n > 255) return null;
    num = (num << 8) | n;
  }
  return num >>> 0;
}

function matchesPeerRule(remoteIp: string, rule: string): boolean {
  const cleanRule = normalizeIp(rule);
  if (!cleanRule) return false;
  if (!cleanRule.includes('/')) {
    return remoteIp === cleanRule;
  }
  const [subnet, prefixStr] = cleanRule.split('/');
  const prefix = Number(prefixStr);
  const ipInt = ipv4ToInt(remoteIp);
  const subInt = ipv4ToInt(subnet);
  if (ipInt === null || subInt === null || !Number.isInteger(prefix) || prefix < 0 || prefix > 32) {
    return false;
  }
  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  return (ipInt & mask) === (subInt & mask);
}

// По умолчанию принимаем межсерверные вызовы только с локального компьютера,
// чтобы без явного SERVICE_PEERS внутренний API не был доступен извне.
export function isAllowedPeer(rawRemoteAddress: string | undefined, peersEnv = process.env.SERVICE_PEERS): boolean {
  const remoteIp = normalizeIp(rawRemoteAddress);
  if (!remoteIp) return false;
  const list = (peersEnv ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (list.length === 0) {
    return remoteIp === '127.0.0.1' || remoteIp === '::1';
  }
  return list.some((rule) => matchesPeerRule(remoteIp, rule));
}

export interface CachedResponse {
  status: number;
  body: unknown;
  storedAt: number;
}

export class IdempotencyCache {
  private readonly entries = new Map<string, CachedResponse>();
  private readonly ttlMs: number;
  private readonly maxEntries: number;

  constructor(ttlMs = IDEMPOTENCY_TTL_MS, maxEntries = IDEMPOTENCY_MAX_ENTRIES) {
    this.ttlMs = ttlMs;
    this.maxEntries = maxEntries;
  }

  get(key: string, nowMs = Date.now()): CachedResponse | null {
    const entry = this.entries.get(key);
    if (!entry) return null;
    if (nowMs - entry.storedAt > this.ttlMs) {
      this.entries.delete(key);
      return null;
    }
    return entry;
  }

  set(key: string, status: number, body: unknown, nowMs = Date.now()): void {
    this.prune(nowMs);
    this.entries.delete(key);
    this.entries.set(key, { status, body, storedAt: nowMs });
    while (this.entries.size > this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey === undefined) break;
      this.entries.delete(oldestKey);
    }
  }

  private prune(nowMs: number): void {
    for (const [k, v] of this.entries) {
      if (nowMs - v.storedAt > this.ttlMs) {
        this.entries.delete(k);
      } else {
        break;
      }
    }
  }
}

export interface VerifiedServiceRequest {
  actor: ActorRef;
  requestId: string;
}

function headerStr(req: IncomingMessage, name: string): string {
  const v = req.headers[name];
  return Array.isArray(v) ? (v[0] ?? '') : (v ?? '');
}

function writeServiceJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(body));
}

export function requireService(
  direction: ServiceDirection,
  store: ServiceKeyStore,
  req: IncomingMessage,
  res: ServerResponse,
  options?: { peersEnv?: string; nowMs?: number },
): VerifiedServiceRequest | null {
  if (!isAllowedPeer(req.socket.remoteAddress, options?.peersEnv)) {
    writeServiceJson(res, 403, {
      ok: false,
      code: 'SERVICE_PEER',
      message: 'Адрес вызывающего сервера не разрешён.',
    });
    return null;
  }
  const key = headerStr(req, 'x-service-key');
  if (!store.verifyIncomingKey(direction, key, options?.nowMs)) {
    writeServiceJson(res, 401, {
      ok: false,
      code: 'SERVICE_KEY',
      message: 'Неверный или отсутствующий ключ службы.',
    });
    return null;
  }
  const actor = decodeActor(headerStr(req, 'x-act-as'));
  if (!actor) {
    writeServiceJson(res, 400, {
      ok: false,
      code: 'ACTOR',
      message: 'Отсутствует или повреждён заголовок x-act-as.',
    });
    return null;
  }
  const requestId = headerStr(req, 'x-request-id').trim();
  return { actor, requestId };
}
