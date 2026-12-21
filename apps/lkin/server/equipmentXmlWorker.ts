/**
 * Поток разбора XML оборудования (E16). Запускает его server/equipmentXmlParse.ts:
 * получает текст и настройки разбора, один раз проверяет и разбирает файл и
 * отдаёт итог. Сам ничего не пишет и о базе не знает.
 */
import { parentPort, workerData } from 'node:worker_threads';
import { XMLValidator } from 'fast-xml-parser';
import { parseEquipmentXML } from './equipmentParser.js';

const { text, opts, validate } = (workerData || {}) as { text: string; opts: any; validate: boolean };
try {
  if (validate && XMLValidator.validate(text) !== true) parentPort?.postMessage({ ok: false, invalid: true });
  else parentPort?.postMessage({ ok: true, result: parseEquipmentXML(text, opts || {}) });
} catch (e: any) {
  parentPort?.postMessage({ ok: false, error: { message: String(e?.message || e), status: Number(e?.status) || 0, name: String(e?.name || '') } });
}
