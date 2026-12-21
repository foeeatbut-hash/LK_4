import type { InputField, ProgramInput, SourceRef, Warning } from './types';

export const round = (v: number, digits = 0): number => {
  const k = 10 ** digits;
  return Math.round(v * k) / k;
};

export function num(input: ProgramInput, key: string): number | undefined {
  const v = input[key];
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v.replace(',', '.'));
    return Number.isFinite(n) ? n : undefined;
  }
  return undefined;
}

export function str(input: ProgramInput, key: string): string | undefined {
  const v = input[key];
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  return typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined;
}

/**
 * Проверка входа по описанию полей. Ввод вне пределов — не «ничего не подошло»,
 * а ошибка ввода: пользователю нужно сказать об этом отдельно.
 */
export function validateInput(fields: InputField[], input: ProgramInput): Warning[] {
  const out: Warning[] = [];
  for (const f of fields) {
    if (f.type === 'number') {
      const v = num(input, f.key);
      if (v === undefined) {
        if (f.required) out.push({ code: 'input_missing', text: `Не указано поле «${f.label}».` });
        continue;
      }
      if (f.min !== undefined && v < f.min) {
        out.push({ code: 'input_range', text: `«${f.label}» не меньше ${f.min} ${f.unit ?? ''}`.trim() + '.' });
      } else if (f.max !== undefined && v > f.max) {
        out.push({ code: 'input_range', text: `«${f.label}» не больше ${f.max} ${f.unit ?? ''}`.trim() + '.' });
      }
    } else if (f.options) {
      const v = str(input, f.key);
      if (v !== undefined && !f.options.some((o) => o.value === v)) {
        out.push({ code: 'input_option', text: `«${f.label}»: значение «${v}» не из списка.` });
      }
    }
  }
  return out;
}

export function pageRef(file: string, edition: string, page: number): SourceRef {
  // Печатный номер в каталогах ВЕЗА на единицу меньше физического (обложка не нумеруется).
  const printed = page - 1;
  return { file, edition, page, label: `стр. ${page} PDF (печатная ${printed}), ${edition}` };
}

export const AIR_DENSITY = 1.2;
