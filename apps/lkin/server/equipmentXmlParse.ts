/**
 * Разбор XML оборудования один раз и не в главном потоке (E16).
 *
 * Выгрузка до 16 МБ разбиралась синхронно, и не по одному разу: проверка
 * валидатором, разбор ВЕРОСА, а при неудаче — общий разбор и регулярки. Всё это
 * время сервер не отвечал никому: чату, тегам, сокетам. Теперь большой файл
 * проверяется и разбирается в отдельном потоке (worker_threads) за один проход,
 * а маршрут получает готовый итог. Одновременно идёт не больше двух таких
 * разборов, остальные ждут очереди: каждый держит свою копию файла в памяти.
 *
 * Маленький файл разбирается на месте: поток стоит дороже самого разбора.
 * Поток не запустился (нет собранного файла потока, нет tsx) — разбор идёт на
 * месте, как раньше, но тоже один раз: лучше медленно, чем отказ.
 */
import fs from 'node:fs';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { XMLValidator } from 'fast-xml-parser';
import { parseEquipmentXML, VezaParseError, type EquipParseResult } from './equipmentParser.js';
import type { VezaOptions } from './vezaXml.js';

/** Меньше этого — разбор на месте */
export const INLINE_PARSE_BYTES = 512 * 1024;
const MAX_PARALLEL = 2;
const TIMEOUT_MS = 120_000;

export const INVALID_XML_TEXT = 'XML повреждён или не завершён; текущие характеристики не изменены.';

let running = 0;
const waiting: Array<() => void> = [];
const acquire = () => new Promise<void>((resolve) => {
  if (running < MAX_PARALLEL) { running++; resolve(); } else waiting.push(() => { running++; resolve(); });
});
const release = () => { running--; const next = waiting.shift(); if (next) next(); };

/**
 * Файл потока: в сборке — dist/.equipment-xml-worker.cjs (с точкой: express.static
 * такие файлы не раздаёт), из исходников — server/equipmentXmlWorker.ts через tsx,
 * чьи ключи поток наследует от главного.
 */
function workerFile(): string | null {
  const here = __dirname;
  const built = path.join(here, '.equipment-xml-worker.cjs');
  if (fs.existsSync(built)) return built;
  const source = path.join(here, 'equipmentXmlWorker.ts');
  if (fs.existsSync(source) && process.execArgv.some((a) => /tsx/.test(a))) return source;
  return null;
}

let warned = false;
function inline(text: string, opts: VezaOptions, validate: boolean): EquipParseResult {
  if (validate && XMLValidator.validate(text) !== true) throw Object.assign(new Error(INVALID_XML_TEXT), { status: 400 });
  return parseEquipmentXML(text, opts);
}

/** Для проверок: принудительно разбирать на месте или в потоке */
let forced: 'inline' | 'worker' | null = null;
export function forceEquipmentXmlParseMode(mode: 'inline' | 'worker' | null): void { forced = mode; }

/**
 * Проверить (если `validate`) и разобрать XML. Отказы: битый XML — 400 с
 * INVALID_XML_TEXT; выгрузка ВЕРОСА, которая не разобралась, — VezaParseError.
 */
export async function parseEquipmentXmlOnce(text: string, opts: VezaOptions = {}, { validate = false } = {}): Promise<EquipParseResult> {
  const file = workerFile();
  const small = Buffer.byteLength(text, 'utf8') < INLINE_PARSE_BYTES;
  if (forced === 'inline' || (!forced && small) || !file) {
    if (!file && !small && !warned) { warned = true; console.warn('[equipmentXmlParse] поток разбора недоступен — большой XML разбирается в главном потоке'); }
    return inline(text, opts, validate);
  }
  await acquire();
  try {
    const answer: any = await new Promise((resolve, reject) => {
      // Настройки разбора — простые данные (правило тегов, виды узлов): копируются в поток как есть
      const worker = new Worker(file, { workerData: { text, opts: JSON.parse(JSON.stringify(opts || {})), validate } });
      const timer = setTimeout(() => { worker.terminate(); reject(Object.assign(new Error('Разбор XML занял больше двух минут и остановлен. Проверьте файл или разделите выгрузку.'), { status: 503 })); }, TIMEOUT_MS);
      worker.once('message', (m) => { clearTimeout(timer); resolve(m); worker.terminate(); });
      worker.once('error', (e) => { clearTimeout(timer); reject(e); });
      worker.once('exit', (code) => { clearTimeout(timer); if (code !== 0) reject(new Error(`поток разбора завершился с кодом ${code}`)); });
    }).catch((e: any) => {
      if (e?.status) throw e;
      // Поток упал сам (а не файл плохой) — разбираем на месте, но один раз
      console.warn('[equipmentXmlParse] поток разбора не справился, разбор на месте:', e?.message || e);
      return { ok: true, result: inline(text, opts, validate) };
    });
    if (answer.ok) return answer.result as EquipParseResult;
    if (answer.invalid) throw Object.assign(new Error(INVALID_XML_TEXT), { status: 400 });
    const err = answer.error || {};
    if (err.name === 'VezaParseError') { const v = new VezaParseError(''); v.message = err.message; throw v; }
    throw Object.assign(new Error(err.message || 'Не удалось разобрать XML'), err.status ? { status: err.status } : {});
  } finally {
    release();
  }
}
