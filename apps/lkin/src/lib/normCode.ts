/** Коды тегов, которые человек читает одинаково: ищем похожие, чтобы предупредить о двойнике. */

/** Кириллические буквы, неотличимые от латинских на глаз */
const HOMOGLYPH: Record<string, string> = {
  А: 'A', В: 'B', Е: 'E', К: 'K', М: 'M', Н: 'H', О: 'O', Р: 'P', С: 'C', Т: 'T',
  У: 'Y', Х: 'X', а: 'a', е: 'e', о: 'o', р: 'p', с: 'c', у: 'y', х: 'x', к: 'k', м: 'm', т: 't',
};

const SEP = '-_. /';
const isSep = (ch: string) => SEP.includes(ch);
const isDigit = (ch: string) => ch >= '0' && ch <= '9';

/**
 * Код к сравнимому виду.
 *
 * Разделитель между буквой и цифрой — оформление: «AHU-2», «AHU 2» и «AHU2»
 * это один код. А вот разделитель МЕЖДУ ЦИФРАМИ несёт смысл: «бл2.1» и «бл21»
 * — разные блоки, и склеивать их нельзя.
 */
export function normCode(s: string): string {
  const src = (s || '').trim();
  let out = '';
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (isSep(ch)) {
      // Смотрим, что стоит по краям разделителя
      let j = i;
      while (j < src.length && isSep(src[j])) j++;
      const prev = out[out.length - 1] || '';
      const next = src[j] || '';
      if (isDigit(prev) && isDigit(next)) out += '.';
      i = j - 1;
      continue;
    }
    const up = ch.toUpperCase();
    out += HOMOGLYPH[ch] ?? HOMOGLYPH[up] ?? up;
  }
  return out;
}
