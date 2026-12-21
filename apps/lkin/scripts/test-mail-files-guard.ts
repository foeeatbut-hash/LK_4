/**
 * Почта: файлы пользователей, адрес сервера, уведомления — без поднятого сервера.
 *
 *  1. Картинка подписи: тип — по сигнатуре, а не по словам браузера (C1).
 *  2. Любой присланный файл отдаётся с nosniff и в песочнице, кроме PDF
 *     (раньше — только svg/html/xml, а .shtml/.xht/.xsl проходили).
 *  3. Адрес почтового сервера проверяется перед каждым соединением, и
 *     соединение идёт по проверенному IP (C11).
 *  4. О новом письме в личном ящике узнаёт только владелец (C14).
 *  5. Текст письма читается с пределом (C15).
 *  6. Очистка письма убирает теги, на которых держится mXSS (C-new2).
 *  7. Цитата исходного письма экранируется целиком (R2C-2).
 *  8. Письма удаляются вместе с вложениями и их файлами (C16).
 *
 * Запуск: npx tsx scripts/test-mail-files-guard.ts
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { sniffImageType, quoteText } from '../server/routes/mailCompose';
import { staticUploadOptions, hardenFileResponse } from '../server/security';
import { pinMailHost, validateMailHost } from '../server/mail/hostGuard';
import { announceNew } from '../server/mail/idle';
import { streamToString } from '../server/mail/imap';
import { DROP_TAGS } from '../src/lib/mailHtml';
import { dropMessages } from '../server/mail/attachFile';

let failed = 0;
const check = (name: string, cond: boolean, got?: unknown) => {
  if (cond) { console.log(`  ✓ ${name}`); return; }
  failed++;
  console.error(`  ✗ ${name}${got === undefined ? '' : ` — получили ${JSON.stringify(got)}`}`);
};

/** Ответ, который только запоминает заголовки */
const fakeRes = () => {
  const h: Record<string, string> = {};
  return { h, setHeader: (k: string, v: string) => { h[k.toLowerCase()] = v; }, getHeader: (k: string) => h[k.toLowerCase()] } as any;
};

async function main() {
  console.log('C1: картинка подписи по сигнатуре');
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
  check('PNG узнаётся по первым байтам', sniffImageType(png) === 'image/png');
  check('JPEG, GIF, WebP узнаются', sniffImageType(Buffer.from([0xff, 0xd8, 0xff, 0xe0])) === 'image/jpeg'
    && sniffImageType(Buffer.from('GIF89a....')) === 'image/gif'
    && sniffImageType(Buffer.from('RIFF\0\0\0\0WEBPVP8 ')) === 'image/webp');
  check('HTML со скриптом картинкой не считается', sniffImageType(Buffer.from('<html><script>alert(1)</script></html>')) === '');
  check('SVG картинкой подписи не считается', sniffImageType(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>')) === '');

  console.log('Песочница на файлах пользователей');
  for (const name of ['x.shtml', 'x.xht', 'x.xsl', 'x.svg', 'logo.png', 'x.html', 'x']) {
    const res = fakeRes();
    staticUploadOptions.setHeaders(res, `/data/mail_sig/id/${name}`);
    check(`раздача ${name}: nosniff и песочница`, res.h['x-content-type-options'] === 'nosniff' && /^sandbox/.test(res.h['content-security-policy'] || ''), res.h);
  }
  {
    const res = fakeRes();
    staticUploadOptions.setHeaders(res, '/data/chat_files/id/смета.pdf');
    check('PDF — nosniff без песочницы (иначе Chromium его не покажет)', res.h['x-content-type-options'] === 'nosniff' && !res.h['content-security-policy'], res.h);
  }
  for (const type of ['text/html', 'image/png', 'application/xml', 'text/plain', 'application/octet-stream']) {
    const res = fakeRes();
    hardenFileResponse(res, type);
    check(`отдача ${type}: в песочнице`, /^sandbox/.test(res.h['content-security-policy'] || '') && res.h['x-content-type-options'] === 'nosniff');
  }
  { const res = fakeRes(); hardenFileResponse(res, 'application/pdf'); check('отдача PDF — без песочницы', !res.h['content-security-policy']); }

  console.log('C11: адрес почтового сервера');
  const lookup = (map: Record<string, string[]>) => async (host: string) => (map[host] || []).map((address) => ({ address }));
  const dnsMap = lookup({ 'imap.good.ru': ['93.184.216.34'], 'imap.evil.ru': ['93.184.216.34', '10.0.0.7'], 'smtp.rebind.ru': ['192.168.1.10'] });
  const good = await pinMailHost('imap.good.ru', 'IMAP', dnsMap);
  check('внешний адрес: соединение по IP, имя — для TLS', good.host === '93.184.216.34' && good.servername === 'imap.good.ru' && !good.error, good);
  check('хоть один внутренний адрес среди записей — отказ', /внутреннюю/.test((await pinMailHost('imap.evil.ru', 'IMAP', dnsMap)).error || ''));
  check('имя, которое теперь указывает в локальную сеть, — отказ', /внутреннюю/.test((await validateMailHost('smtp.rebind.ru', 'SMTP', dnsMap)) || ''));
  check('localhost и внутренние IP — отказ без DNS', /внутреннюю/.test((await pinMailHost('localhost', 'IMAP', dnsMap)).error || '')
    && /внутреннюю/.test((await pinMailHost('127.0.0.1', 'SMTP', dnsMap)).error || ''));
  check('имя не разрешилось — понятный отказ', /не найден/.test((await pinMailHost('imap.none.ru', 'IMAP', dnsMap)).error || ''));
  process.env.LKIN_MAIL_ALLOW_HOSTS = 'mail.local';
  check('имя из списка исключений передаётся как есть', (await pinMailHost('mail.local', 'IMAP', dnsMap)).host === 'mail.local');
  delete process.env.LKIN_MAIL_ALLOW_HOSTS;

  console.log('C14: о новом письме');
  const sent: string[] = [];
  const send = { all: (e: string) => { sent.push(`all:${e}`); }, one: (u: string, e: string) => { sent.push(`${u}:${e}`); } };
  announceNew({ ownerId: 'u-owner', scope: 'PERSONAL' }, { accountId: 'a', folderId: 'f', added: 2 }, send);
  check('личный ящик — только владельцу', sent.length === 1 && sent[0] === 'u-owner:mail:new', sent);
  sent.length = 0;
  announceNew({ ownerId: '', scope: 'SHARED' }, { accountId: 'a', folderId: 'f', added: 1 }, send);
  check('общий ящик — всем', sent.length === 1 && sent[0] === 'all:mail:new', sent);

  console.log('C15: текст письма с пределом');
  async function* big() { for (let i = 0; i < 100; i++) yield Buffer.alloc(1024, 0x61); }
  const text = await streamToString(big(), 10_000);
  check('чтение обрывается на пределе', text.length === 10_000, text.length);

  console.log('C-new2: очистка письма');
  for (const tag of ['noscript', 'noembed', 'noframes', 'xmp', 'template', 'plaintext']) check(`тег ${tag} убирается целиком`, DROP_TAGS.includes(tag));

  console.log('R2C-2: цитата исходного письма');
  const q = quoteText('Добрый день!\n<img src=x onerror=alert(1)>\n"Смета" & сроки');
  check('чужие теги в цитате — только текстом', !q.includes('<img') && q.includes('&lt;img') && q.includes('&quot;Смета&quot; &amp;'), q);
  check('переводы строк сохранены', (q.match(/<br>/g) || []).length === 2, q);
  check('пустое письмо — пустая цитата', quoteText('   ') === '');

  console.log('C16: письма уходят вместе с вложениями');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'comms-mail-'));
  const fileA = path.join(dir, 'acc', 'm1', 'a1_смета.pdf');
  fs.mkdirSync(path.dirname(fileA), { recursive: true });
  fs.writeFileSync(fileA, 'pdf');
  let messages = [{ id: 'm1', folderId: 'f1' }, { id: 'm2', folderId: 'f1' }, { id: 'm3', folderId: 'f2' }];
  let atts = [{ messageId: 'm1', filePath: fileA }, { messageId: 'm2', filePath: '' }, { messageId: 'm3', filePath: '' }];
  const inIds = (w: any, id: string) => (w.id?.in ? w.id.in.includes(id) : w.folderId ? false : true);
  const fakePrisma: any = {
    mailMessage: {
      findMany: async ({ where, take }: any) => messages.filter((m) => (where.folderId ? m.folderId === where.folderId : inIds(where, m.id))).slice(0, take),
      deleteMany: async ({ where }: any) => { messages = messages.filter((m) => !where.id.in.includes(m.id)); },
    },
    mailAttachment: {
      findMany: async ({ where }: any) => atts.filter((a) => where.messageId.in.includes(a.messageId)),
      deleteMany: async ({ where }: any) => { atts = atts.filter((a) => !where.messageId.in.includes(a.messageId)); },
    },
  };
  const n = await dropMessages(fakePrisma, { folderId: 'f1' });
  check('удалены письма папки', n === 2 && messages.length === 1 && messages[0].id === 'm3', messages);
  check('строки вложений удалены вместе с письмами', atts.length === 1 && atts[0].messageId === 'm3', atts);
  check('файл вложения и пустая папка письма удалены с диска', !fs.existsSync(fileA) && !fs.existsSync(path.dirname(fileA)));
  fs.rmSync(dir, { recursive: true, force: true });

  if (failed) { console.error(`\nПроверки почты: ${failed} не прошли`); process.exit(1); }
  console.log('\nПроверки защиты почты прошли');
}

main().catch((e) => { console.error(e); process.exit(1); });
