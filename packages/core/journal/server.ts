/**
 * Журнал проверки: что человек нажимал, что менялось на экране и в данных.
 *
 * Включается файлом `journal.on` в корне проекта и только на время проверки; без файла
 * страница получает пустой скрипт и ничего не записывает. Пишется на этом же компьютере
 * в папку журналов (рядом с рабочей копией, рядом с журналами серверов). Принимаются
 * записи только с этого же компьютера и только со своей страницы.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';

const MAX_BATCH = 4 * 1024 * 1024;
const MAX_FILE = 300 * 1024 * 1024;
/** Имена полей, значения которых не записываются никогда. */
const SECRET = /pass(word|phrase|wd)?|парол|token|secret|cookie|authorization|api.?key|service.?key|private.?key|signature|database.?url|^(dsn|host)$/i;

export function projectRoot(from = process.cwd()): string {
  let dir = path.resolve(from);
  for (let i = 0; i < 6; i++) {
    if (fs.existsSync(path.join(dir, 'packages', 'core', 'journal', 'recorder.js'))) return dir;
    dir = path.dirname(dir);
  }
  return '';
}

export function hideSecrets(value: unknown, depth = 0): unknown {
  if (typeof value === 'string') {
    const clean = value.replace(/\b([a-z][a-z0-9+.-]*:\/\/)[^\s/@"']+@[^\s/"']+/gi, '$1***');
    return clean.length > 600 ? `${clean.slice(0, 600)}… (${clean.length})` : clean;
  }
  if (typeof value === 'bigint') return String(value);
  if (value === null || typeof value !== 'object') return value;
  if (value instanceof Date) return value.toISOString();
  if (ArrayBuffer.isView(value)) return `[данные, ${value.byteLength} байт]`;
  if (depth > 6) return '…';
  if (Array.isArray(value)) {
    const head = value.slice(0, 20).map((v) => hideSecrets(v, depth + 1));
    return value.length > 20 ? [...head, `… всего ${value.length}`] : head;
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) out[k] = SECRET.test(k) ? '***' : hideSecrets(v, depth + 1);
  return out;
}

export interface Journal {
  /** true — запрос относится к журналу и уже обработан. */
  handle(req: IncomingMessage, res: ServerResponse): boolean;
  /** Запись данных со стороны сервера. */
  data(entry: Record<string, unknown>): void;
  readonly on: boolean;
}

export function createJournal(app: string, options: { root?: string; dir?: string } = {}): Journal {
  const root = options.root ?? projectRoot();
  const on = !!root && fs.existsSync(path.join(root, 'journal.on'));
  const beside = path.join(root, '..', 'logs');
  const dir = options.dir ?? process.env.LK_JOURNAL_DIR ?? (fs.existsSync(beside) ? beside : path.join(root, 'logs'));

  const write = (lines: string[]) => {
    if (!on || !lines.length) return;
    try {
      fs.mkdirSync(dir, { recursive: true });
      const file = path.join(dir, `journal-${app}-${new Date().toISOString().slice(0, 10)}.jsonl`);
      if (fs.existsSync(file) && fs.statSync(file).size > MAX_FILE) return;
      fs.appendFile(file, `${lines.join('\n')}\n`, () => { /* журнал не мешает работе */ });
    } catch { /* журнал не мешает работе */ }
  };

  const local = (req: IncomingMessage) => {
    const ip = (req.socket.remoteAddress ?? '').replace(/^::ffff:/, '');
    if (ip !== '127.0.0.1' && ip !== '::1') return false;
    const origin = req.headers.origin;
    if (!origin) return true;
    try { return new URL(origin).host === req.headers.host; } catch { return false; }
  };

  return {
    on,
    data(entry) {
      if (!on) return;
      try { write([JSON.stringify({ t: Date.now(), k: 'db', ...(hideSecrets(entry) as object) })]); } catch { /* то же */ }
    },
    handle(req, res) {
      const route = (req.url ?? '').split('?')[0];
      if (route === '/api/journal/recorder.js' && req.method === 'GET') {
        let code = '';
        if (on && local(req)) {
          try { code = fs.readFileSync(path.join(root, 'packages', 'core', 'journal', 'recorder.js'), 'utf8'); } catch { /* пусто */ }
        }
        res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(code);
        return true;
      }
      if (route !== '/api/journal' || req.method !== 'POST') return false;
      if (!on || !local(req)) { res.writeHead(404); res.end(); return true; }
      const chunks: Buffer[] = [];
      let size = 0;
      req.on('data', (c: Buffer) => { size += c.length; if (size <= MAX_BATCH) chunks.push(c); });
      req.on('error', () => { /* страницу закрыли */ });
      req.on('end', () => {
        try {
          const list = size <= MAX_BATCH ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : [];
          if (Array.isArray(list)) write(list.map((e) => JSON.stringify(hideSecrets(e))));
        } catch { /* испорченная пачка */ }
        res.writeHead(204);
        res.end();
      });
      return true;
    },
  };
}
