import type { WindowsFileEntry } from '../../lib/windowsFiles';

/**
 * Слова и числа строки файла, как их пишет Проводник Windows 11: «Документ
 * Microsoft Word», размер в таблице всегда в килобайтах с округлением вверх,
 * дата без запятой.
 */
export function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 && dot < name.length - 1 ? name.slice(dot + 1).toLocaleLowerCase('ru') : '';
}

const TYPES: Record<string, string> = {
  txt: 'Текстовый документ', log: 'Текстовый документ', rtf: 'Формат RTF', md: 'Файл Markdown',
  doc: 'Документ Microsoft Word 97-2003', docx: 'Документ Microsoft Word', docm: 'Документ Word с макросами', dotx: 'Шаблон Microsoft Word',
  xls: 'Лист Microsoft Excel 97-2003', xlsx: 'Лист Microsoft Excel', xlsm: 'Лист Excel с макросами', xltx: 'Шаблон Microsoft Excel', csv: 'Файл значений Microsoft Excel с разделителями-запятыми',
  ppt: 'Презентация Microsoft PowerPoint 97-2003', pptx: 'Презентация Microsoft PowerPoint', pdf: 'Документ PDF', xps: 'Документ XPS',
  zip: 'Сжатая ZIP-папка', rar: 'Архив RAR', '7z': 'Архив 7Z', dwg: 'Чертёж AutoCAD', dxf: 'Файл AutoCAD DXF', dwt: 'Шаблон AutoCAD', rvt: 'Проект Revit', rfa: 'Семейство Revit', ifc: 'Модель IFC', e3s: 'Проект E3.series',
  exe: 'Приложение', msi: 'Пакет установщика Windows', bat: 'Пакетный файл Windows', cmd: 'Сценарий Windows', ps1: 'Сценарий Windows PowerShell', dll: 'Расширение приложения', ini: 'Параметры конфигурации', lnk: 'Ярлык', url: 'Ярлык Интернета',
  xml: 'Документ XML', json: 'Исходный файл JSON', html: 'Документ HTML', htm: 'Документ HTML', eml: 'Сообщение электронной почты', msg: 'Элемент Outlook',
};
/** «Файл "PNG"» — так Windows называет и картинки, и всё, чему не нашла названия */
export function typeName(entry: WindowsFileEntry): string {
  if (entry.kind === 'directory') return 'Папка с файлами';
  if (entry.kind === 'link') return 'Ярлык';
  if (entry.kind === 'other') return 'Другой объект';
  const ext = extensionOf(entry.name);
  return TYPES[ext] ?? (ext ? `Файл "${ext.toLocaleUpperCase('ru')}"` : 'Файл');
}

const whole = new Intl.NumberFormat('ru-RU'), short = new Intl.NumberFormat('ru-RU', { maximumSignificantDigits: 3 });
/** Столбец «Размер»: килобайты, хотя бы один, если файл не пустой */
export const columnSize = (size: number) => `${whole.format(Math.ceil(size / 1024))} КБ`;
/** Размер словами: плитки, подсказка, строка состояния */
export function humanSize(size: number): string {
  if (size < 1024) return `${size} байт`;
  const units = ['КБ', 'МБ', 'ГБ', 'ТБ']; let value = size / 1024, at = 0;
  while (value >= 1000 && at < units.length - 1) { value /= 1024; at++; }
  return `${short.format(value)} ${units[at]}`;
}

const dates = new Intl.DateTimeFormat('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric' }), times = new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit' });
export function formatDate(value: string | undefined): string {
  const date = new Date(value || '');
  return Number.isNaN(date.getTime()) ? '' : `${dates.format(date)} ${times.format(date)}`;
}

export function displayName(entry: WindowsFileEntry, extensions: boolean): string {
  if (extensions || entry.kind !== 'file') return entry.name;
  const dot = entry.name.lastIndexOf('.');
  return dot > 0 ? entry.name.slice(0, dot) : entry.name;
}

/** Подсказка при наведении — те же строки, что у Windows */
export const entryTip = (entry: WindowsFileEntry): string => [
  entry.name, entry.kind === 'directory' ? '' : `Тип: ${typeName(entry)}`,
  entry.kind === 'directory' || entry.detailsPending ? '' : `Размер: ${humanSize(entry.size)}`, entry.modifiedAt ? `Дата изменения: ${formatDate(entry.modifiedAt)}` : '',
].filter(Boolean).join('\n');
