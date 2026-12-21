import path from 'path';

/**
 * Папка данных сервера: база SQLite, файлы Проводника, вложения, ключи и журналы.
 *
 * Задаётся переменной LKIN_DATA_DIR. Без неё — папка `data` в корне приложения
 * (apps/lkin/data, исключена из git). Корень считается от этого файла: при
 * запуске из исходников он лежит в server/, в сборке — в dist/server.cjs.
 */
function appRoot(): string {
  const here = __dirname;
  return ['server', 'dist'].includes(path.basename(here)) ? path.dirname(here) : here;
}

export const DEFAULT_DATA_DIR = path.join(appRoot(), 'data');

export function appDataDir(): string {
  const configured = String(process.env.LKIN_DATA_DIR || '').trim();
  return path.resolve(configured || DEFAULT_DATA_DIR);
}
