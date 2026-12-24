/**
 * Готовые администраторы для папки LK-in: при первом запуске они появятся в базе.
 *
 *   npm run first-admins -- <папка LK-in> [сколько, по умолчанию 3]
 *
 * Пароли случайные и показываются только здесь, один раз. В папку уходят их хеши.
 */
import fs from 'node:fs';
import path from 'node:path';
import { randomInt, randomUUID } from 'node:crypto';
import { FIRST_ADMINS_FILE, type FirstAdmins } from '../server/firstAdmins.js';
import { hashPassword } from '../server/passwords.js';

// Без похожих знаков: 0 и o, 1, l и i
const LETTERS = 'abcdefghjkmnpqrstuvwxyz23456789';
const password = () => Array.from({ length: 4 }, () => Array.from({ length: 4 }, () => LETTERS[randomInt(LETTERS.length)]).join('')).join('-');

async function main() {
  const program = path.join(path.resolve(process.argv[2] || ''), 'program'), count = Number(process.argv[3] || 3);
  if (!process.argv[2] || !fs.existsSync(path.join(program, 'active.json'))) throw new Error('Укажите папку LK-in: npm run first-admins -- <папка LK-in> [сколько]');
  if (!Number.isInteger(count) || count < 1 || count > 20) throw new Error('Сколько профилей: от 1 до 20');
  const list: FirstAdmins = { id: randomUUID(), people: [] };
  for (let i = 1; i <= count; i++) {
    const plain = password();
    list.people.push({ symbol: `admin${i}`, name: `Администратор ${i}`, password: await hashPassword(plain) });
    console.log(`admin${i}  ${plain}`);
  }
  fs.writeFileSync(path.join(program, FIRST_ADMINS_FILE), JSON.stringify(list, null, 1));
}
main().catch((e) => { console.error(e?.message || e); process.exit(1); });
