import fs from 'node:fs';
import path from 'node:path';
import nodemailer, { type Transporter } from 'nodemailer';

export interface OutgoingMail {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

export interface MailTransport {
  readonly mode: 'file' | 'smtp';
  send(mail: OutgoingMail): Promise<void>;
  close(): void;
}

export interface SmtpConfig {
  host?: string;
  port?: number;
  user?: string;
  pass?: string;
  from?: string;
  secure?: boolean;
}

export function readSmtpConfigFromEnv(env = process.env): SmtpConfig {
  const host = env.SMTP_HOST?.trim() || '';
  const port = Number(env.SMTP_PORT ?? 587);
  const secureRaw = (env.SMTP_SECURE ?? '').trim().toLowerCase();
  const secure = secureRaw === 'true' || secureRaw === '1' || port === 465;
  return {
    host,
    port: Number.isFinite(port) && port > 0 ? port : 587,
    user: env.SMTP_USER?.trim() || undefined,
    pass: env.SMTP_PASS || undefined,
    from: env.SMTP_FROM?.trim() || 'Кабинет ВЕЗА <no-reply@veza.ru>',
    secure,
  };
}

export function createMailTransport(dataDir: string, config = readSmtpConfigFromEnv()): MailTransport {
  if (!config.host) {
    const outboxFile = path.join(dataDir, 'почта.txt');
    return {
      mode: 'file',
      async send(mail: OutgoingMail): Promise<void> {
        fs.mkdirSync(dataDir, { recursive: true });
        const line = `[${new Date().toLocaleString('ru-RU')}] Кому: ${mail.to}\nТема: ${mail.subject}\n${mail.text}\n\n`;
        fs.appendFileSync(outboxFile, line, { encoding: 'utf8', mode: 0o600 });
        console.log(`\nПисьмо для ${mail.to}: ${mail.subject}\n  ${mail.text}\n`);
      },
      close() {},
    };
  }

  const transporter: Transporter = nodemailer.createTransport({
    host: config.host,
    port: config.port ?? 587,
    secure: Boolean(config.secure),
    ...(config.user ? { auth: { user: config.user, pass: config.pass ?? '' } } : {}),
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 15_000,
    tls: { rejectUnauthorized: process.env.SMTP_IGNORE_TLS_ERRORS === '1' ? false : true },
  });

  return {
    mode: 'smtp',
    async send(mail: OutgoingMail): Promise<void> {
      await transporter.sendMail({
        from: config.from || 'Кабинет ВЕЗА <no-reply@veza.ru>',
        to: mail.to,
        subject: mail.subject,
        text: mail.text,
        html: mail.html,
      });
    },
    close() {
      transporter.close();
    },
  };
}
