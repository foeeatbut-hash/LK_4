// Выдать проектировщику личную ссылку в кабинет.
// Пример: npm run invite -- --email anna@bureau.ru --name "Анна Иванова" --org "Бюро Север" --city Новосибирск
// Сервер кабинета должен быть запущен на этом компьютере.
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const DATA_DIR = path.resolve(process.env.LK_DATA_DIR ?? path.join(ROOT, 'data'));
const PORT = Number(process.env.LKOUT_INTERNAL_PORT || process.env.LKOUT_PORT || process.env.PORT || 3000);
const BASE_URL = (process.env.LKOUT_INTERNAL_URL || `http://127.0.0.1:${PORT}`).replace(/\/+$/, '');

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const email = arg('email');
const org = arg('org');
if (!email || !org) {
  console.error('Нужны --email и --org. Пример:\n  npm run invite -- --email anna@bureau.ru --name "Анна Иванова" --org "Бюро Север" --city Новосибирск');
  process.exit(1);
}

const keyFile = path.join(DATA_DIR, 'staff.key');
if (!fs.existsSync(keyFile)) {
  console.error('Не найден data/staff.key — сначала запустите сервер кабинета.');
  process.exit(1);
}
const key = fs.readFileSync(keyFile, 'utf8').trim();

try {
  const res = await fetch(`${BASE_URL}/api/staff/invite`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Staff-Key': key },
    body: JSON.stringify({
      email,
      org,
      name: arg('name'),
      city: arg('city'),
      role: arg('role'),
      days: arg('days') ? Number(arg('days')) : undefined,
    }),
  });
  const body = (await res.json()) as { link?: string; orgName?: string; expiresAt?: string; message?: string };
  if (!res.ok) {
    console.error(`Не получилось: ${body.message ?? res.status}`);
    process.exit(1);
  }
  console.log(`\nЛичная ссылка для ${email} (${body.orgName}), действует до ${new Date(body.expiresAt!).toLocaleDateString('ru-RU')}:\n\n  ${body.link}\n`);
} catch {
  console.error(`Сервер кабинета не отвечает по адресу ${BASE_URL}. Запустите ЗАПУСК.cmd и повторите.`);
  process.exit(1);
}
