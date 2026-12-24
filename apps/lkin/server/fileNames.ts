/**
 * Имена файлов и папок: одно правило для всех путей записи.
 *
 * Файл из базы рано или поздно скачают в Windows или положат в сетевую папку,
 * поэтому имя обязано быть годным там: без запрещённых знаков, служебных имён
 * и точки в конце (Windows её молча съедает, и файл «теряется»). Длина — по
 * колонке базы: MySQL хранит в имени 191 знак, а более длинное раньше
 * отвечало ошибкой сервера вместо объяснения. Берём с запасом на «(2)».
 *
 * Регистр при сравнении не важен, как в Windows. «е» и «ё» — разные буквы:
 * «Счет.docx» и «Счёт.docx» в папке Windows живут рядом, и принимать один за
 * другой нельзя — действие досталось бы чужому файлу.
 */
export const MAX_NAME = 180;

const FORBIDDEN = /[\\/:*?"<>|]/u;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e]/u;
const RESERVED = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(\.|$)/iu;

/** Чем имя не годится — словами для человека; '' — годится */
export function nameProblem(raw: unknown): string {
  const name = String(raw ?? '').trim();
  if (!name || name === '.' || name === '..') return 'Укажите имя.';
  if (FORBIDDEN.test(name)) return 'Укажите имя без символов \\ / : * ? " < > |';
  if (CONTROL.test(name)) return 'В имени есть невидимые знаки. Наберите его заново.';
  if (name.endsWith('.')) return 'Имя не может заканчиваться точкой: Windows такой файл не откроет.';
  if (RESERVED.test(name)) return `Имя «${name}» занято самой Windows. Выберите другое.`;
  if (name.length > MAX_NAME) return `Имя слишком длинное: ${name.length} знаков, можно до ${MAX_NAME}.`;
  return '';
}

/** Имя в том виде, в каком оно ложится в базу: «й» одной буквой, без пробелов по краям */
export const tidyName = (raw: unknown): string => String(raw ?? '').normalize('NFC').trim();

/** Ключ сравнения: одинаковый у имён, которые Windows считает одним */
export const nameKey = (name: string): string => String(name ?? '').normalize('NFC').toLocaleLowerCase('ru');
export const sameName = (a: string, b: string): boolean => nameKey(a) === nameKey(b);

/** «Отчёт.docx» → ['Отчёт', '.docx']; у «.gitignore» и «папка» расширения нет */
export function splitName(name: string): [stem: string, ext: string] {
  const dot = name.lastIndexOf('.');
  // Хвост длиннее 12 знаков или с пробелом — часть имени («1.2 Исходные данные»), а не расширение
  return dot > 0 && name.length - dot <= 13 && !/\s/u.test(name.slice(dot)) ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
}

/**
 * Свободное имя: «Отчёт.docx», «Отчёт (2).docx», … `taken` — ключи nameKey.
 * Длинное имя укорачивается перед «(2)», расширение не страдает.
 */
export function freeNameIn(name: string, taken: ReadonlySet<string>): string {
  if (!taken.has(nameKey(name))) return name;
  const [stem, ext] = splitName(name);
  for (let i = 2; ; i++) {
    const tail = ` (${i})${ext}`;
    const next = `${stem.slice(0, MAX_NAME - tail.length).trimEnd()}${tail}`;
    if (!taken.has(nameKey(next))) return next;
  }
}

/** Привести чужое имя (выгрузка, вложение) к годному, не спрашивая человека */
export function repairName(raw: string, fallback: string): string {
  let name = tidyName(String(raw || '').split(/[\\/]/).pop())
    .replace(/[<>:"|?*]/gu, '').replace(new RegExp(CONTROL.source, 'gu'), '').replace(/[. ]+$/u, '').trim();
  if (RESERVED.test(name)) name = `_${name}`;
  if (name.length > MAX_NAME) { const [stem, ext] = splitName(name); name = `${stem.slice(0, MAX_NAME - ext.length).trimEnd()}${ext}`; }
  return name || fallback;
}
