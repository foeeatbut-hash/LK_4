/**
 * Поиск в списке сотрудников: слова в любом порядке, «ё» и «е» — одно и то же,
 * набранное не в той раскладке («bdfyjd» вместо «иванов») тоже находится.
 */
const LATIN = "qwertyuiop[]asdfghjkl;'zxcvbnm,.`";
const RUSSIAN = 'йцукенгшщзхъфывапролджэячсмитьбюё';

const fold = (text: string): string => text.toLowerCase().replace(/ё/g, 'е');

/** Тот же набор клавиш в другой раскладке */
export function otherLayout(text: string): string {
  return [...text.toLowerCase()].map((ch) => {
    const en = LATIN.indexOf(ch);
    if (en >= 0) return RUSSIAN[en];
    const ru = RUSSIAN.indexOf(ch);
    return ru >= 0 ? LATIN[ru] : ch;
  }).join('');
}

/** Подходит ли запись под запрос: каждое слово должно найтись, в любой из двух раскладок целиком */
export function employeeMatches(haystack: string, query: string): boolean {
  if (!query.trim()) return true;
  const text = fold(haystack);
  const all = (q: string) => fold(q).split(/\s+/).filter(Boolean).every((word) => text.includes(word));
  return all(query) || all(otherLayout(query));
}
