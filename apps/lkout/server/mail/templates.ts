import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { stripInternal } from '@veza/core';

export const MANDATORY_MAIL_KINDS = ['code', 'invite', 'reset', 'access'] as const;
export const OPTIONAL_MAIL_KINDS = ['request', 'position', 'message'] as const;

export type MandatoryMailKind = (typeof MANDATORY_MAIL_KINDS)[number];
export type OptionalMailKind = (typeof OPTIONAL_MAIL_KINDS)[number];
export type MailKind = MandatoryMailKind | OptionalMailKind;

const OPTIONAL_SET = new Set<string>(OPTIONAL_MAIL_KINDS);

export function isOptionalMailKind(kind: string): kind is OptionalMailKind {
  return OPTIONAL_SET.has(kind);
}

export function loadMailSigningSecret(dataDir: string): string {
  const envSecret = process.env.MAIL_SIGNING_SECRET?.trim();
  if (envSecret) return envSecret;
  fs.mkdirSync(dataDir, { recursive: true });
  const keyFile = path.join(dataDir, 'mail-secret.key');
  if (fs.existsSync(keyFile)) {
    return fs.readFileSync(keyFile, 'utf8').trim();
  }
  const secret = randomBytes(32).toString('base64url');
  fs.writeFileSync(keyFile, secret, { encoding: 'utf8', mode: 0o600 });
  return secret;
}

// Бессрочный подписанный токен отписки: работает одним нажатием без входа в кабинет.
export function signUnsubscribeToken(userId: string, kind: OptionalMailKind, secret: string): string {
  const payload = Buffer.from(JSON.stringify({ u: userId, k: kind }), 'utf8').toString('base64url');
  const sig = createHmac('sha256', secret).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

export function verifyUnsubscribeToken(
  token: string,
  secret: string,
): { userId: string; kind: OptionalMailKind } | null {
  if (!token || !token.includes('.')) return null;
  const [payload, sig] = token.split('.');
  if (!payload || !sig) return null;
  const expected = createHmac('sha256', secret).update(payload).digest('base64url');
  const bufA = Buffer.from(sig, 'utf8');
  const bufB = Buffer.from(expected, 'utf8');
  if (bufA.length !== bufB.length || !timingSafeEqual(bufA, bufB)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { u?: unknown; k?: unknown };
    if (typeof parsed.u !== 'string' || !parsed.u.trim()) return null;
    if (typeof parsed.k !== 'string' || !isOptionalMailKind(parsed.k)) return null;
    return { userId: parsed.u, kind: parsed.k };
  } catch {
    return null;
  }
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export interface RenderedMail {
  subject: string;
  text: string;
  html: string;
}

export function renderMailTemplate(params: {
  kind: MailKind;
  subject: string;
  heading: string;
  lines: string[];
  details?: Record<string, unknown>;
  actionUrl?: string;
  actionLabel?: string;
  unsubscribeUrl?: string;
}): RenderedMail {
  // Перед подстановкой любые данные очищаются через stripInternal, чтобы внутреннее ВЕЗА не попало в письмо.
  const safeDetails = params.details ? stripInternal(params.details) : undefined;
  const detailLines: string[] = [];
  if (safeDetails && typeof safeDetails === 'object') {
    for (const [k, v] of Object.entries(safeDetails)) {
      if (v === undefined || v === null || v === '') continue;
      detailLines.push(`${k}: ${typeof v === 'object' ? JSON.stringify(v) : String(v)}`);
    }
  }

  const allLines = [...params.lines, ...detailLines];
  const textParts = [params.heading, '', ...allLines];
  if (params.actionUrl) {
    textParts.push('', `${params.actionLabel ?? 'Открыть в кабинете'}: ${params.actionUrl}`);
  }
  if (params.unsubscribeUrl && isOptionalMailKind(params.kind)) {
    textParts.push('', `Не присылать такие письма: ${params.unsubscribeUrl}`);
  }

  const htmlLines = allLines.map((l) => `<p style="margin:0 0 8px 0;">${escapeHtml(l)}</p>`).join('');
  const actionHtml = params.actionUrl
    ? `<p style="margin:16px 0;"><a href="${escapeHtml(params.actionUrl)}" style="display:inline-block;padding:8px 14px;background:#1e40af;color:#fff;text-decoration:none;border-radius:6px;">${escapeHtml(params.actionLabel ?? 'Открыть в кабинете')}</a></p>`
    : '';
  const unsubHtml =
    params.unsubscribeUrl && isOptionalMailKind(params.kind)
      ? `<p style="margin-top:20px;font-size:12px;color:#666;"><a href="${escapeHtml(params.unsubscribeUrl)}">Не присылать такие письма</a></p>`
      : '';

  const html = `<!doctype html><html lang="ru"><body style="font-family:sans-serif;font-size:14px;color:#111;line-height:1.5;max-width:600px;margin:0 auto;padding:16px;"><h2 style="margin:0 0 12px 0;font-size:18px;">${escapeHtml(params.heading)}</h2>${htmlLines}${actionHtml}${unsubHtml}</body></html>`;

  return {
    subject: params.subject,
    text: textParts.join('\n'),
    html,
  };
}
