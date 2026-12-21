/**
 * Куда попадает сбой.
 *
 * В браузере файлов на компьютере человека нет: сбой пишется в журнал
 * программы (раздел «Журнал») и уходит с обращением, когда человек нажимает
 * «Сообщить об ошибке». Остальные функции оставлены пустыми, чтобы вызывающим
 * не приходилось различать окружения.
 */
import { useLogStore } from '../store/logStore';

/**
 * Записать сбой. Не бросает: программа, падающая из-за записи о падении, —
 * худшее, что можно придумать.
 */
export function writeCrash(where: string, message: string, details = ''): void {
  try {
    useLogStore.getState().addLog('ERROR', where, message, details);
  } catch (_) { /* журнал недоступен */ }
}

/** Обычная запись в файл: запуск, вход, смена базы */
export function writeNote(_where: string, _message: string): void { /* файлового журнала в браузере нет */ }

/** Сегодняшний журнал целиком — его прикладывают к сообщению об ошибке */
export async function todayLog(): Promise<string> {
  return '';
}

export async function logsFolder(): Promise<string> {
  return '';
}

export async function openLogsFolder(): Promise<void> { /* папки журналов в браузере нет */ }

export const hasLogFiles = (): boolean => false;
