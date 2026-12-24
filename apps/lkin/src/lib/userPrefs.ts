/**
 * Личные настройки сотрудника: едут за ним на любой компьютер.
 *
 *   getPref('explorer.view', 'list')      — прочитать
 *   setPref('explorer.view', 'tiles')     — записать; null убирает настройку
 *   onPref('explorer.view', (v) => …)     — узнать об изменении, в том числе
 *                                           сделанном на другом компьютере
 *
 * Имя — «раздел.что»: у каждой программы свои, чужие не трогает. Значение —
 * любое, что переживает JSON. Настройка мелкая и личная: данным проекта и
 * паролям здесь не место. Хранение и связь — src/lib/shellSync.ts.
 */
import { legacyValue, shell } from './shell';
import { same } from './shellMerge';

let prefs: Record<string, any> = {};
type Listener = (value: any) => void;
const listeners = new Map<string, Set<Listener>>();

export function getPref<T>(key: string, fallback: T): T {
  const value = prefs[key];
  return value === undefined || value === null ? fallback : (value as T);
}

export function setPref(key: string, value: unknown): void {
  const empty = value === undefined || value === null;
  if (empty ? !(key in prefs) : same(prefs[key], value)) return;
  const next = { ...prefs };
  if (empty) delete next[key]; else next[key] = value;
  prefs = next;
  shell.save('prefs', next);
  tell(key);
}

/** Возвращает отписку. `undefined` — настройки нет, действует начальное значение */
export function onPref(key: string, listener: Listener): () => void {
  const set = listeners.get(key) || new Set<Listener>();
  set.add(listener);
  listeners.set(key, set);
  return () => { set.delete(listener); };
}

const tell = (key: string) => { for (const l of [...(listeners.get(key) || [])]) l(prefs[key]); };

/** Где настройка лежала до общей базы: перенесётся один раз, если своей в базе ещё нет */
const legacy = new Map<string, string>();
export function legacyPref(key: string, oldKey: string): void { legacy.set(key, oldKey); }

shell.register('prefs', {
  conflict: 'merge',
  apply: (value, from) => {
    if (!value && from === 'server') {
      for (const [key, oldKey] of legacy) {
        const old = legacyValue<any>(shell.user, oldKey);
        if (old !== null && !(key in prefs)) setPref(key, old);
      }
      return;
    }
    const before = prefs;
    prefs = value && typeof value === 'object' ? { ...value } : {};
    // Сменился человек или пришла правка с другого компьютера: сообщаем только о том, что изменилось
    for (const key of listeners.keys()) if (!same(before[key], prefs[key])) tell(key);
  },
});

/** Вышли: настройки прежнего человека следующему не достаются */
export function forgetPrefs(): void {
  const before = prefs;
  prefs = {};
  for (const key of listeners.keys()) if (before[key] !== undefined) tell(key);
}
