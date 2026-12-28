/**
 * Настройки выгрузки JSON за проектом: одна запись на проект, общая для всех, кто выгружает.
 *
 * Правка приходит частями (`JsonPatch`): два сотрудника выбирают решения разным узлам, и ни один
 * не стирает работу другого. Проверка чужого ввода — здесь же, её зовёт сервер.
 */
import { UNITR_DEFAULTS, UNITR_TEMPLATES } from './unitrJson';

export interface JsonSettings {
  /** Шаблон листа, каким он называется в E3.series */
  template: string;
  createSheet: boolean;
  /** Номер листа: по порядку установок в проекте или один и тот же */
  sheets: 'order' | 'same';
  sheetFrom: number;
  /** Описание установки; {код} — её обозначение */
  description: string;
  startX: number;
  startY: number;
  stepX: number;
  /** Насколько вторая линия ниже первой: отрицательное число */
  line2OffsetY: number;
  /** Дописывать теги проекта в Description блока */
  tagsInDescription: boolean;
}
/** Отметка о последней выгрузке установки; mark — отпечаток файла: по нему видно, что установка с тех пор изменилась */
export interface JsonDone { at: string; by: string; mark: string }
export interface JsonDoc {
  version: number;
  settings: JsonSettings;
  /** Решение, выбранное человеком: id позиции → id решения. Сильнее подбора */
  pick: Record<string, string>;
  /** Позиция в файл не идёт */
  off: Record<string, true>;
  done: Record<string, JsonDone>;
}
export interface JsonPatch {
  settings?: Partial<JsonSettings>;
  /** null — вернуть подбор */
  pick?: Record<string, string | null>;
  off?: Record<string, boolean>;
  /** Установка → отпечаток выгруженного файла. Кто и когда, проставляет сервер */
  done?: Record<string, string>;
}

export const JSON_DEFAULTS: JsonSettings = {
  template: UNITR_TEMPLATES[0], createSheet: true, sheets: 'order', sheetFrom: 1, description: 'Установка - {код}',
  startX: UNITR_DEFAULTS.startX, startY: UNITR_DEFAULTS.startY, stepX: UNITR_DEFAULTS.stepX, line2OffsetY: UNITR_DEFAULTS.line2OffsetY, tagsInDescription: true,
};
export const emptyJsonDoc = (): JsonDoc => ({ version: 0, settings: { ...JSON_DEFAULTS }, pick: {}, off: {}, done: {} });
/** Запись из базы: чего в старой нет, берётся из начальных настроек */
export const readJsonDoc = (raw: any): JsonDoc => ({ ...emptyJsonDoc(), ...(raw || {}), settings: { ...JSON_DEFAULTS, ...(raw?.settings || {}) } });

const LIMITS: Record<'sheetFrom' | 'startX' | 'startY' | 'stepX' | 'line2OffsetY', [string, number, number]> = {
  sheetFrom: ['Первый номер листа', 1, 9999], startX: ['Начало по X', 0, 5000], startY: ['Начало по Y', 0, 5000], stepX: ['Шаг между блоками', 1, 1000], line2OffsetY: ['Смещение второй линии', -5000, 5000],
};
const MAX = 20_000;
const isDict = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

export function checkSettings(raw: unknown): { settings: Partial<JsonSettings> } | { error: string } {
  if (!isDict(raw)) return { error: 'Настройки выгрузки не распознаны' };
  const out: any = {};
  for (const [k, v] of Object.entries(raw)) {
    if (k in LIMITS) {
      const [title, min, max] = LIMITS[k as keyof typeof LIMITS];
      if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max || (k === 'sheetFrom' && !Number.isInteger(v))) return { error: `${title}: число от ${min} до ${max}` };
      out[k] = v;
    } else if (k === 'createSheet' || k === 'tagsInDescription') {
      if (typeof v !== 'boolean') return { error: 'Настройки выгрузки не распознаны' };
      out[k] = v;
    } else if (k === 'sheets') {
      if (v !== 'order' && v !== 'same') return { error: 'Номер листа: по порядку или один на всех' };
      out[k] = v;
    } else if (k === 'template' || k === 'description') {
      if (typeof v !== 'string' || !v.trim() || v.length > 200) return { error: `${k === 'template' ? 'Шаблон листа' : 'Описание установки'}: впишите до 200 знаков` };
      out[k] = v.trim();
    } else return { error: `Настройки «${k.slice(0, 40)}» нет` };
  }
  return { settings: out };
}

/** Проверенная правка поверх записи. Ошибка — словами для человека */
export function applyJsonPatch(doc: JsonDoc, raw: unknown, who: { by: string; at: string }): { doc: JsonDoc } | { error: string } {
  if (!isDict(raw)) return { error: 'Не указано, что менять' };
  const next: JsonDoc = { ...doc, settings: { ...doc.settings }, pick: { ...doc.pick }, off: { ...doc.off }, done: { ...doc.done } };
  const known = ['settings', 'pick', 'off', 'done'];
  if (!Object.keys(raw).length || Object.keys(raw).some((k) => !known.includes(k))) return { error: 'Не указано, что менять' };
  if (raw.settings !== undefined) {
    const s = checkSettings(raw.settings);
    if ('error' in s) return s;
    Object.assign(next.settings, s.settings);
  }
  for (const part of ['pick', 'off', 'done'] as const) {
    if (raw[part] === undefined) continue;
    const list = raw[part];
    if (!isDict(list) || Object.keys(list).some((id) => !id || id.length > 120)) return { error: 'Правка не распознана' };
    for (const [id, v] of Object.entries(list)) {
      const fits = part === 'off' ? typeof v === 'boolean' : (part === 'pick' && v === null) || (typeof v === 'string' && v.length > 0 && v.length <= 200);
      if (!fits) return { error: 'Правка не распознана' };
      if (part === 'done') next.done[id] = { ...who, mark: v as string };
      else if (v === null || v === false) delete next[part][id];
      else (next[part] as Record<string, unknown>)[id] = v;
    }
    if (Object.keys(next[part]).length > MAX) return { error: 'Слишком много отметок в одном проекте' };
  }
  return { doc: { ...next, version: doc.version + 1 } };
}
