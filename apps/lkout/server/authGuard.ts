// Защита входа от подбора пароля и одноразовые 32-байтовые токены сброса пароля (R04).
import { randomBytes } from 'node:crypto';

export interface LoginLimitOptions {
  pairWindowMs?: number;
  pairMaxFails?: number;
  pairPauseMs?: number;
  emailWindowMs?: number;
  emailMaxFails?: number;
  emailPauseMs?: number;
}

export class LoginRateLimiter {
  private readonly pairWindowMs: number;
  private readonly pairMaxFails: number;
  private readonly pairPauseMs: number;
  private readonly emailWindowMs: number;
  private readonly emailMaxFails: number;
  private readonly emailPauseMs: number;

  private pairFails = new Map<string, number[]>();
  private pairBlockedUntil = new Map<string, number>();
  private emailFails = new Map<string, number[]>();
  private emailBlockedUntil = new Map<string, number>();
  private lastPruneMs = 0;

  constructor(options?: LoginLimitOptions) {
    this.pairWindowMs = options?.pairWindowMs ?? Number(process.env.LKOUT_LOGIN_PAIR_WINDOW_MS ?? 15 * 60_000);
    this.pairMaxFails = options?.pairMaxFails ?? 5;
    this.pairPauseMs = options?.pairPauseMs ?? Number(process.env.LKOUT_LOGIN_PAIR_PAUSE_MS ?? 15 * 60_000);
    this.emailWindowMs = options?.emailWindowMs ?? Number(process.env.LKOUT_LOGIN_EMAIL_WINDOW_MS ?? 60 * 60_000);
    this.emailMaxFails = options?.emailMaxFails ?? 20;
    this.emailPauseMs = options?.emailPauseMs ?? Number(process.env.LKOUT_LOGIN_EMAIL_PAUSE_MS ?? 60 * 60_000);
  }

  prune(nowMs = Date.now()): void {
    this.lastPruneMs = nowMs;
    for (const [k, until] of this.pairBlockedUntil) {
      if (until <= nowMs) this.pairBlockedUntil.delete(k);
    }
    for (const [k, until] of this.emailBlockedUntil) {
      if (until <= nowMs) this.emailBlockedUntil.delete(k);
    }
    for (const [k, list] of this.pairFails) {
      const fresh = list.filter((t) => nowMs - t <= this.pairWindowMs);
      if (fresh.length === 0) this.pairFails.delete(k);
      else if (fresh.length !== list.length) this.pairFails.set(k, fresh);
    }
    for (const [k, list] of this.emailFails) {
      const fresh = list.filter((t) => nowMs - t <= this.emailWindowMs);
      if (fresh.length === 0) this.emailFails.delete(k);
      else if (fresh.length !== list.length) this.emailFails.set(k, fresh);
    }
  }

  private maybePrune(nowMs: number): void {
    if (nowMs - this.lastPruneMs >= 60_000 || this.pairFails.size > 1000 || this.emailFails.size > 1000) {
      this.prune(nowMs);
    }
  }

  check(emailRaw: string, ipRaw: string, nowMs = Date.now()): { blocked: false } | { blocked: true; retryAfterSec: number } {
    this.maybePrune(nowMs);
    const email = emailRaw.trim().toLowerCase();
    const pairKey = `${email}::${ipRaw}`;
    const pairUntil = this.pairBlockedUntil.get(pairKey) ?? 0;
    const emailUntil = this.emailBlockedUntil.get(email) ?? 0;
    const until = Math.max(pairUntil, emailUntil);
    if (until > nowMs) {
      return { blocked: true, retryAfterSec: Math.max(1, Math.ceil((until - nowMs) / 1000)) };
    }
    if (pairUntil && pairUntil <= nowMs) this.pairBlockedUntil.delete(pairKey);
    if (emailUntil && emailUntil <= nowMs) this.emailBlockedUntil.delete(email);
    return { blocked: false };
  }

  recordFailure(emailRaw: string, ipRaw: string, nowMs = Date.now()): void {
    this.maybePrune(nowMs);
    const email = emailRaw.trim().toLowerCase();
    const pairKey = `${email}::${ipRaw}`;

    const pList = (this.pairFails.get(pairKey) ?? []).filter((t) => nowMs - t <= this.pairWindowMs);
    pList.push(nowMs);
    this.pairFails.set(pairKey, pList);
    if (pList.length >= this.pairMaxFails) {
      this.pairBlockedUntil.set(pairKey, nowMs + this.pairPauseMs);
      this.pairFails.delete(pairKey);
    }

    const eList = (this.emailFails.get(email) ?? []).filter((t) => nowMs - t <= this.emailWindowMs);
    eList.push(nowMs);
    this.emailFails.set(email, eList);
    if (eList.length >= this.emailMaxFails) {
      this.emailBlockedUntil.set(email, nowMs + this.emailPauseMs);
      this.emailFails.delete(email);
    }
  }

  recordSuccess(emailRaw: string, ipRaw: string): void {
    const email = emailRaw.trim().toLowerCase();
    const pairKey = `${email}::${ipRaw}`;
    this.pairFails.delete(pairKey);
    this.pairBlockedUntil.delete(pairKey);
  }
}

export interface PasswordResetTokenRecord {
  token: string;
  email: string;
  userId: string;
  createdAt: number;
  expiresAt: number;
  used: boolean;
}

export class PasswordResetTokenStore {
  private tokens = new Map<string, PasswordResetTokenRecord>();
  private readonly ttlMs: number;

  constructor(ttlMs = Number(process.env.LKOUT_RESET_TTL_MS ?? 60 * 60_000)) {
    this.ttlMs = ttlMs;
  }

  prune(nowMs = Date.now()): void {
    for (const [k, v] of this.tokens) {
      if (v.used || nowMs > v.expiresAt) this.tokens.delete(k);
    }
  }

  issue(userId: string, email: string, nowMs = Date.now()): PasswordResetTokenRecord {
    this.prune(nowMs);
    const cleanEmail = email.trim().toLowerCase();
    // Гасим прежние неиспользованные токены этого пользователя.
    for (const [k, v] of this.tokens) {
      if (v.email === cleanEmail) this.tokens.delete(k);
    }
    const token = randomBytes(32).toString('base64url');
    const rec: PasswordResetTokenRecord = {
      token,
      email: cleanEmail,
      userId,
      createdAt: nowMs,
      expiresAt: nowMs + this.ttlMs,
      used: false,
    };
    this.tokens.set(token, rec);
    return rec;
  }

  consume(token: string, nowMs = Date.now()): PasswordResetTokenRecord | null {
    this.prune(nowMs);
    const rec = this.tokens.get(token.trim());
    if (!rec || rec.used || nowMs > rec.expiresAt) {
      return null;
    }
    rec.used = true;
    this.tokens.delete(rec.token);
    return rec;
  }
}

export interface EmailCodeRecord {
  code: string;
  issuedAt: number;
  expiresAt: number;
  attempts: number;
}

export class EmailCodeGuard {
  private codes = new Map<string, EmailCodeRecord>();
  private readonly ttlMs: number;
  private readonly cooldownMs: number;
  private readonly maxAttempts: number;

  constructor(options?: { ttlMs?: number; cooldownMs?: number; maxAttempts?: number }) {
    this.ttlMs = options?.ttlMs ?? 10 * 60_000;
    this.cooldownMs = options?.cooldownMs ?? Number(process.env.LKOUT_CODE_COOLDOWN_MS ?? 60_000);
    this.maxAttempts = options?.maxAttempts ?? 5;
  }

  prune(nowMs = Date.now()): void {
    for (const [k, v] of this.codes) {
      if (nowMs > v.expiresAt) this.codes.delete(k);
    }
  }

  canIssue(key: string, nowMs = Date.now()): { ok: true } | { ok: false; retryAfterSec: number } {
    this.prune(nowMs);
    const prev = this.codes.get(key);
    if (prev && nowMs - prev.issuedAt < this.cooldownMs) {
      return { ok: false, retryAfterSec: Math.max(1, Math.ceil((this.cooldownMs - (nowMs - prev.issuedAt)) / 1000)) };
    }
    return { ok: true };
  }

  issue(key: string, code: string, nowMs = Date.now()): EmailCodeRecord {
    this.prune(nowMs);
    const rec: EmailCodeRecord = {
      code,
      issuedAt: nowMs,
      expiresAt: nowMs + this.ttlMs,
      attempts: 0,
    };
    this.codes.set(key, rec);
    return rec;
  }

  verify(key: string, candidate: string, nowMs = Date.now()): { ok: true } | { ok: false; reason: string } {
    this.prune(nowMs);
    const rec = this.codes.get(key);
    if (!rec) return { ok: false, reason: 'Код не запрашивался или уже использован.' };
    if (nowMs > rec.expiresAt) {
      this.codes.delete(key);
      return { ok: false, reason: 'Срок действия кода истёк (10 минут). Запросите новый код.' };
    }
    if (rec.attempts >= this.maxAttempts) {
      this.codes.delete(key);
      return { ok: false, reason: 'Превышено число попыток ввода кода (5). Запросите новый код.' };
    }
    rec.attempts += 1;
    if (candidate.trim() !== rec.code) {
      return { ok: false, reason: 'Неверный код подтверждения.' };
    }
    this.codes.delete(key);
    return { ok: true };
  }
}
