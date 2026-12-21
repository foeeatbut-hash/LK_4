import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isInternalKey } from '@veza/core';
import { createMailTransport } from './mail/transport';
import { MailOutbox } from './mail/outbox';
import {
  loadMailSigningSecret,
  renderMailTemplate,
  signUnsubscribeToken,
  verifyUnsubscribeToken,
} from './mail/templates';
import { MessageDigestCollector } from './mail/digest';

interface CapturedSmtpMail {
  from: string;
  to: string[];
  raw: string;
}

// Проверочный SMTP-приёмник на node:net без внешних зависимостей (R03).
function createTestSmtpServer(): {
  messages: CapturedSmtpMail[];
  start(port?: number): Promise<number>;
  stop(): Promise<void>;
} {
  const messages: CapturedSmtpMail[] = [];
  let server: net.Server | null = null;

  return {
    messages,
    start(port = 0): Promise<number> {
      return new Promise((resolve, reject) => {
        server = net.createServer((socket) => {
          let inData = false;
          let currentFrom = '';
          let currentTo: string[] = [];
          let dataBuf = '';
          let lineBuf = '';

          socket.write('220 veza-test-smtp ESMTP\r\n');
          socket.on('data', (chunk) => {
            const text = chunk.toString('utf8');
            if (inData) {
              dataBuf += text;
              const endIdx = dataBuf.indexOf('\r\n.\r\n');
              if (endIdx !== -1) {
                messages.push({ from: currentFrom, to: [...currentTo], raw: dataBuf.slice(0, endIdx) });
                inData = false;
                dataBuf = '';
                currentFrom = '';
                currentTo = [];
                socket.write('250 OK queued\r\n');
              }
              return;
            }
            lineBuf += text;
            let nl: number;
            while ((nl = lineBuf.indexOf('\r\n')) !== -1) {
              const line = lineBuf.slice(0, nl);
              lineBuf = lineBuf.slice(nl + 2);
              const upper = line.toUpperCase();
              if (upper.startsWith('EHLO') || upper.startsWith('HELO')) {
                socket.write('250-veza-test-smtp\r\n250 OK\r\n');
              } else if (upper.startsWith('MAIL FROM:')) {
                currentFrom = line.slice(10).trim();
                socket.write('250 OK\r\n');
              } else if (upper.startsWith('RCPT TO:')) {
                currentTo.push(line.slice(8).trim());
                socket.write('250 OK\r\n');
              } else if (upper === 'DATA') {
                inData = true;
                socket.write('354 Start mail input\r\n');
                if (lineBuf.length > 0) {
                  dataBuf += lineBuf;
                  lineBuf = '';
                }
                break;
              } else if (upper === 'QUIT') {
                socket.write('221 Bye\r\n');
                socket.end();
              } else {
                socket.write('250 OK\r\n');
              }
            }
          });
        });
        server.once('error', reject);
        server.listen(port, '127.0.0.1', () => {
          const addr = server!.address();
          if (!addr || typeof addr === 'string') return reject(new Error('Нет порта'));
          resolve(addr.port);
        });
      });
    },
    stop(): Promise<void> {
      return new Promise((resolve) => {
        if (!server) return resolve();
        const s = server;
        server = null;
        s.close(() => resolve());
      });
    },
  };
}

test('R03: без SMTP письма пишутся в файл; с SMTP — уходят и переживают обрыв', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lk-mail-'));
  const smtp = createTestSmtpServer();
  try {
    // 1. Без SMTP_HOST -> файл почта.txt
    const fileTransport = createMailTransport(dir, { host: '' });
    assert.equal(fileTransport.mode, 'file');
    const fileOutbox = new MailOutbox({ dataDir: dir, transport: fileTransport });
    fileOutbox.enqueue({
      kind: 'code',
      mail: { to: 'designer@test.ru', subject: 'Код подтверждения', text: 'Ваш код: 123456' },
    });
    const rFile = await fileOutbox.flush();
    assert.equal(rFile.sent, 1);
    const mailFileText = fs.readFileSync(path.join(dir, 'почта.txt'), 'utf8');
    assert.match(mailFileText, /123456/);

    // 2. С SMTP-приёмником -> реальная доставка + восстановление после обрыва
    const port = await smtp.start(0);
    await smtp.stop(); // симулируем обрыв SMTP

    const smtpDir = path.join(dir, 'smtp');
    const smtpTransport = createMailTransport(smtpDir, {
      host: '127.0.0.1',
      port,
      secure: false,
      from: 'no-reply@veza.ru',
    });
    assert.equal(smtpTransport.mode, 'smtp');
    const smtpOutbox = new MailOutbox({
      dataDir: smtpDir,
      transport: smtpTransport,
      retryDelaysMs: [10, 10, 10, 10],
      log: () => {},
    });
    smtpOutbox.enqueue({
      kind: 'request',
      userId: 'u-1',
      mail: { to: 'user@test.ru', subject: 'Заявка принята', text: 'Заявка req_1 принята в работу.' },
      nowMs: 1_000,
    });
    const downRes = await smtpOutbox.flush(1_000);
    assert.equal(downRes.sent, 0);
    assert.equal(smtpOutbox.pendingCount(), 1);

    // Восстанавливаем SMTP-приёмник на том же порту
    await smtp.start(port);
    const upRes = await smtpOutbox.flush(1_050);
    assert.equal(upRes.sent, 1);
    assert.equal(smtpOutbox.pendingCount(), 0);
    assert.equal(smtp.messages.length, 1);
    assert.match(smtp.messages[0].to.join(','), /user@test\.ru/);
    smtpTransport.close();
  } finally {
    await smtp.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('R03: отписка по токену без входа, обязательные письма не отключаются, сводка 5 сообщений за 10 мин и stripInternal', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lk-mail-rules-'));
  try {
    const secret = loadMailSigningSecret(dir);
    const sent: Array<{ subject: string; text: string; html?: string }> = [];
    const outbox = new MailOutbox({
      dataDir: dir,
      transport: {
        mode: 'file',
        async send(m) {
          sent.push(m);
        },
        close() {},
      },
    });

    // Подписанный токен отписки
    const tok = signUnsubscribeToken('u-42', 'request', secret);
    const verified = verifyUnsubscribeToken(tok, secret);
    assert.deepEqual(verified, { userId: 'u-42', kind: 'request' });
    assert.equal(verifyUnsubscribeToken(`${tok}tamper`, secret), null);

    // Отписываемся от request -> необязательное письмо request не ставится в очередь, а обязательное code — ставится
    outbox.setPreference('u-42', 'request', false);
    assert.equal(
      outbox.enqueue({ kind: 'request', userId: 'u-42', mail: { to: 'a@b.ru', subject: 'x', text: 'y' } }),
      null,
    );
    assert.notEqual(
      outbox.enqueue({ kind: 'code', userId: 'u-42', mail: { to: 'a@b.ru', subject: 'Код', text: '111222' } }),
      null,
    );

    // Сводка 5 сообщений за 10 минут -> 1 письмо с обрезкой до 200 знаков
    const digest = new MessageDigestCollector({
      outbox,
      publicUrl: 'http://localhost:3000',
      signingSecret: secret,
      windowMs: 10 * 60 * 1000,
    });
    const longBody = 'А'.repeat(260);
    for (let i = 1; i <= 5; i++) {
      digest.add(
        {
          userId: 'u-42',
          to: 'a@b.ru',
          projectId: 'prj_1',
          projectName: 'Школа №5',
          topic: 'Заявка REQ-1',
          authorName: 'Инженер ВЕЗА',
          body: i === 5 ? longBody : `Сообщение ${i}`,
          linkUrl: 'http://localhost:3000/?project=prj_1',
        },
        10_000 + i * 1_000,
      );
    }
    // До истечения 10 минут сводка не уходит
    assert.equal(digest.flushDue(10_000 + 5 * 60 * 1000), 0);
    // Через 10 минут после первого сообщения (t=11_000) уходит ровно 1 письмо-сводка
    assert.equal(digest.flushDue(11_000 + 10 * 60 * 1000 + 1), 1);
    await outbox.flush(11_000 + 10 * 60 * 1000 + 2);
    const digestMail = sent.find((m) => m.subject.includes('Школа №5'));
    assert.ok(digestMail);
    assert.match(digestMail.text, /Новых сообщений: 5/);
    assert.equal(digestMail.text.includes('А'.repeat(210)), false);
    assert.match(digestMail.text, /Не присылать такие письма/);

    // Проверка: в письмах о позиции нет внутренних полей (isInternalKey)
    const rawDetails: Record<string, unknown> = {
      model: 'ОСА 300-063',
      status: 'Проверено',
      price: 150000,
      cost: 90000,
      margin: 0.4,
      internalNote: 'Секретная заметка ВЕЗА',
      workload: 85432,
      score: 987654,
      confidence: 0.918273,
    };
    const posMail = renderMailTemplate({
      kind: 'position',
      subject: 'Позиция проверена',
      heading: 'Результат проверки позиции',
      lines: ['Позиция проверена инженером ВЕЗА.'],
      details: rawDetails,
      unsubscribeUrl: 'http://localhost:3000/api/mail/unsubscribe?token=test',
    });
    assert.match(posMail.text, /ОСА 300-063/);
    for (const [k, v] of Object.entries(rawDetails)) {
      if (isInternalKey(k)) {
        assert.equal(posMail.text.includes(String(v)), false, `Утекло внутреннее поле ${k} в text`);
        assert.equal(posMail.html.includes(String(v)), false, `Утекло внутреннее поле ${k} в html`);
      }
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
