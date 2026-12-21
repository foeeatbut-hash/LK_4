/**
 * Архив zip потоком, без сжатия («store») и без новых зависимостей.
 *
 * Зачем свой писатель, если есть feedback/zip.ts: тот собирает архив целиком в
 * памяти, а папка проекта — это сотни мегабайт. Здесь файл идёт кусками прямо
 * в ответ, а размер и контрольная сумма пишутся ПОСЛЕ данных (дескриптор
 * данных, бит 3 флагов) — так не нужно знать их заранее. Сжатия нет намеренно:
 * чертежи и PDF уже сжаты, а процессор сервера дороже лишнего места.
 * Имена — UTF-8 (бит 11), иначе кириллица в проводнике Windows превращалась бы
 * в кракозябры. Без zip64: предел — 4 ГБ и 65 535 записей, дальше честный отказ
 * до начала отдачи.
 */
import { crc32 } from '../feedback/zip.js';

export interface ZipItem {
  /** Путь внутри архива с «/»; для папки — с косой чертой на конце */
  name: string;
  modified: Date;
  /** Нет `read` — это папка */
  read?: () => AsyncIterable<Buffer>;
  /** Размер по записи в базе — только для предварительной проверки предела */
  size?: number;
}

export const ZIP_MAX_BYTES = 0xFFFF0000;
export const ZIP_MAX_ENTRIES = 65_000;

/** Предел проверяется до первой отданной байты, а не обрывом посреди архива */
export function zipLimitProblem(items: ZipItem[]): string {
  if (items.length > ZIP_MAX_ENTRIES) return `В архиве больше ${ZIP_MAX_ENTRIES} записей: скачайте папку частями.`;
  let total = 0;
  for (const it of items) total += (it.size || 0) + 120 + Buffer.byteLength(it.name) * 2;
  return total >= ZIP_MAX_BYTES ? 'Архив больше 4 ГБ: скачайте папку частями.' : '';
}

function dosStamp(d: Date): { time: number; date: number } {
  const year = Math.max(1980, d.getUTCFullYear());
  return {
    time: (d.getUTCHours() << 11) | (d.getUTCMinutes() << 5) | (d.getUTCSeconds() >> 1),
    date: ((year - 1980) << 9) | ((d.getUTCMonth() + 1) << 5) | d.getUTCDate(),
  };
}

const u16 = (n: number) => { const b = Buffer.alloc(2); b.writeUInt16LE(n & 0xffff); return b; };
const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; };

/**
 * Пишет архив через `write` (с ожиданием буфера сокета). `alive` сообщает, что
 * получатель ещё здесь: ушёл — прекращаем читать файлы из базы.
 */
export async function writeZip(items: ZipItem[], write: (part: Buffer) => Promise<void>, alive: () => boolean = () => true): Promise<void> {
  const central: Buffer[] = [];
  let offset = 0;
  const out = async (part: Buffer) => { offset += part.length; await write(part); };
  for (const item of items) {
    if (!alive()) return;
    const name = Buffer.from(item.name, 'utf8');
    const { time, date } = dosStamp(item.modified);
    const isDir = !item.read;
    const flags = isDir ? 0x0800 : 0x0808;
    const headerAt = offset;
    await out(Buffer.concat([u32(0x04034b50), u16(20), u16(flags), u16(0), u16(time), u16(date), u32(0), u32(0), u32(0), u16(name.length), u16(0), name]));
    let crc = 0; let size = 0;
    if (item.read) {
      for await (const part of item.read()) {
        if (!alive()) return;
        crc = crc32(part, crc); size += part.length;
        await out(part);
      }
      if (offset >= ZIP_MAX_BYTES) throw new Error('Архив больше 4 ГБ');
      await out(Buffer.concat([u32(0x08074b50), u32(crc), u32(size), u32(size)]));
    }
    central.push(Buffer.concat([
      u32(0x02014b50), u16(20), u16(20), u16(flags), u16(0), u16(time), u16(date), u32(crc), u32(size), u32(size),
      u16(name.length), u16(0), u16(0), u16(0), u16(0), u32(isDir ? 0x10 : 0), u32(headerAt), name,
    ]));
  }
  const directoryAt = offset;
  let directorySize = 0;
  for (const rec of central) { directorySize += rec.length; await out(rec); }
  await out(Buffer.concat([u32(0x06054b50), u16(0), u16(0), u16(central.length), u16(central.length), u32(directorySize), u32(directoryAt), u16(0)]));
}
