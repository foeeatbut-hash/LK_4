/**
 * Вход в запись сбоев на сервере: один записыватель на программу.
 *
 * Импорт ничего не запускает: наборы проверок берут отсюда модули и не должны писать в
 * рабочую папку. Запускает запись server.ts вызовом `startErrorLog`.
 */
import path from 'node:path';
import type { ErrorSettings } from '../../shared/errorLog/model';
import { scrubText } from '../../shared/errorLog/scrub';
import { Recorder, type NewEntry, type RecorderOptions } from './recorder';
import { currentTrail } from './trail';

let recorder: Recorder | null = null;

export function startErrorLog(options: Omit<RecorderOptions, 'dir'> & { dataDir: string }): Recorder {
  recorder = new Recorder({ ...options, dir: path.join(options.dataDir, 'logs', 'errors-queue') });
  recorder.start();
  return recorder;
}
export const errorLog = (): Recorder | null => recorder;
export const applySettings = (settings: ErrorSettings): void => { if (recorder) recorder.settings = settings; };

export function recordLog(entry: NewEntry): void {
  const trail = currentTrail();
  recorder?.record({ ...(trail ? { trace: trail.trace, route: trail.route } : {}), ...entry });
}

/** Сбой вне запроса: таймер, событие сокета, последняя секунда перед падением программы */
export function recordFailure(section: string, title: string, error: any, urgent = false): void {
  recordLog({
    kind: 'bug', level: 'error', section, title: `${title}: ${String(error?.message || error).split('\n')[0]}`, code: String(error?.code || error?.name || ''),
    details: { message: scrubText(error?.message || error, 4000), stack: scrubText(error?.stack || '', 8000) },
  });
  if (urgent) recorder?.flush();
}
